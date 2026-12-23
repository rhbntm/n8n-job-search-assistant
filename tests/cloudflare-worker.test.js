const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");
const { TextEncoder } = require("node:util");

const source = fs.readFileSync(
  path.join(__dirname, "../cloudflare/worker.js"),
  "utf8",
).replace("export default {", "module.exports = {");

function loadWorker(fetchMock = async () => new Response("{}", { status: 200 })) {
  const module = { exports: {} };
  const context = {
    module,
    fetch: fetchMock,
    Response,
    Request,
    URL,
    TextEncoder,
    crypto: webcrypto,
    console: { error() {} },
  };
  vm.runInNewContext(source, context, { filename: "cloudflare/worker.js" });
  return module.exports.default ?? module.exports;
}

function makeEnv(overrides = {}) {
  return {
    PUBLISH_SECRET: "publish-secret",
    DISCORD_CHANNEL_ID: "channel-123",
    DISCORD_BOT_TOKEN: "bot-token",
    DISCORD_PUBLIC_KEY: "0".repeat(64),
    BRIEFINGS: {
      async put() {},
      async get() { return null; },
    },
    ...overrides,
  };
}

function publishRequest(payload, authorization = "Bearer publish-secret") {
  return new Request("https://worker.test/publish", {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

const validPayload = {
  content: "Daily briefing",
  pages: [
    [{ title: "Page one", description: "First page" }],
    [{ title: "Page two", description: "Second page" }],
  ],
};

test("rejects non-POST requests and unknown paths", async () => {
  const worker = loadWorker();
  const get = await worker.fetch(new Request("https://worker.test/publish"), makeEnv());
  const missing = await worker.fetch(
    new Request("https://worker.test/unknown", { method: "POST" }),
    makeEnv(),
  );

  assert.equal(get.status, 405);
  assert.equal(missing.status, 404);
});

test("rejects unauthorized and malformed publish requests before calling Discord", async () => {
  let discordCalls = 0;
  const worker = loadWorker(async () => {
    discordCalls++;
    return new Response("{}", { status: 200 });
  });

  const unauthorized = await worker.fetch(
    publishRequest(validPayload, "Bearer wrong"),
    makeEnv(),
  );
  const malformed = await worker.fetch(
    new Request("https://worker.test/publish", {
      method: "POST",
      headers: { Authorization: "Bearer publish-secret" },
      body: "{",
    }),
    makeEnv(),
  );
  const invalidPages = await worker.fetch(
    publishRequest({ content: "Bad", pages: [[]] }),
    makeEnv(),
  );

  assert.equal(unauthorized.status, 401);
  assert.equal(malformed.status, 400);
  assert.equal(invalidPages.status, 400);
  assert.equal(discordCalls, 0);
});

test("publishes the first page and stores all pages for shared pagination", async () => {
  let discordBody;
  let stored;
  const worker = loadWorker(async (_url, options) => {
    discordBody = JSON.parse(options.body);
    return new Response(JSON.stringify({ id: "message-123" }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  const env = makeEnv({
    BRIEFINGS: {
      async put(key, value, options) {
        stored = { key, value: JSON.parse(value), options };
      },
    },
  });

  const response = await worker.fetch(publishRequest(validPayload), env);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.messageId, "message-123");
  assert.equal(body.pageCount, 2);
  assert.equal(discordBody.embeds[0].footer.text, "Page 1/2");
  assert.equal(discordBody.components[0].components[1].custom_id, "briefing:next:0");
  assert.equal(discordBody.allowed_mentions.parse.length, 0);
  assert.equal(stored.key, "message-123");
  assert.equal(stored.value.pages.length, 2);
  assert.equal(stored.options.expirationTtl, 7 * 24 * 60 * 60);
});

test("returns a gateway error when Discord rejects a publish", async () => {
  const worker = loadWorker(async () => new Response("Missing Access", { status: 403 }));
  const response = await worker.fetch(publishRequest(validPayload), makeEnv());

  assert.equal(response.status, 502);
  assert.match((await response.json()).details, /Missing Access/);
});

test("rolls back the Discord message if storing pagination data fails", async () => {
  const calls = [];
  const worker = loadWorker(async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    if (options.method === "POST") {
      return new Response(JSON.stringify({ id: "message-to-delete" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(null, { status: 204 });
  });
  const env = makeEnv({
    BRIEFINGS: {
      async put() {
        throw new Error("KV unavailable");
      },
    },
  });

  const response = await worker.fetch(publishRequest(validPayload), env);

  assert.equal(response.status, 502);
  assert.deepEqual(calls.map((call) => call.method), ["POST", "DELETE"]);
  assert.match(calls[1].url, /messages\/message-to-delete$/);
});

async function signedInteractionRequest(interaction, keyPair, publicKeyHex) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify(interaction);
  const signature = await webcrypto.subtle.sign(
    "Ed25519",
    keyPair.privateKey,
    new TextEncoder().encode(timestamp + body),
  );
  const signatureHex = Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  return new Request("https://worker.test/interactions", {
    method: "POST",
    headers: {
      "X-Signature-Ed25519": signatureHex,
      "X-Signature-Timestamp": timestamp,
    },
    body,
  });
}

test("rejects interaction requests with invalid signatures", async () => {
  const keyPair = await webcrypto.subtle.generateKey(
    { name: "Ed25519" },
    true,
    ["sign", "verify"],
  );
  const publicKey = new Uint8Array(
    await webcrypto.subtle.exportKey("raw", keyPair.publicKey),
  );
  const publicKeyHex = Array.from(publicKey)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  const validRequest = await signedInteractionRequest(
    { type: 1 },
    keyPair,
    publicKeyHex,
  );
  const headers = new Headers(validRequest.headers);
  const signature = headers.get("X-Signature-Ed25519");
  const corruptedSignature = `${signature[0] === "0" ? "1" : "0"}${signature.slice(1)}`;
  headers.set("X-Signature-Ed25519", corruptedSignature);

  const request = new Request(validRequest.url, {
    method: "POST",
    headers,
    body: await validRequest.text(),
  });
  const response = await loadWorker().fetch(
    request,
    makeEnv({ DISCORD_PUBLIC_KEY: publicKeyHex }),
  );

  assert.equal(response.status, 401);
});

test("acknowledges signed pings and updates the shared message for button interactions", async () => {
  const keyPair = await webcrypto.subtle.generateKey(
    { name: "Ed25519" },
    true,
    ["sign", "verify"],
  );
  const publicKey = new Uint8Array(
    await webcrypto.subtle.exportKey("raw", keyPair.publicKey),
  );
  const publicKeyHex = Array.from(publicKey)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const worker = loadWorker();
  const env = makeEnv({
    DISCORD_PUBLIC_KEY: publicKeyHex,
    BRIEFINGS: {
      async get(messageId) {
        assert.equal(messageId, "shared-message");
        return JSON.stringify({ pages: validPayload.pages });
      },
    },
  });

  const ping = await worker.fetch(
    await signedInteractionRequest({ type: 1 }, keyPair, publicKeyHex),
    env,
  );
  assert.deepEqual(await ping.json(), { type: 1 });

  const interaction = await worker.fetch(
    await signedInteractionRequest({
      type: 3,
      message: { id: "shared-message" },
      data: { custom_id: "briefing:next:0" },
    }, keyPair, publicKeyHex),
    env,
  );
  const result = await interaction.json();

  assert.equal(result.type, 7);
  assert.equal(result.data.embeds[0].title, "Page two");
  assert.equal(result.data.embeds[0].footer.text, "Page 2/2");
  assert.equal(result.data.components[0].components[0].disabled, false);
  assert.equal(result.data.components[0].components[1].disabled, true);
});
