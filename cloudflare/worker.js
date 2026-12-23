const PAGE_TTL_SECONDS = 7 * 24 * 60 * 60;
const MAX_PAGES = 25;
const MAX_EMBEDS_PER_PAGE = 10;
const MAX_CONTENT_LENGTH = 2000;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function isValidPages(pages) {
  return (
    Array.isArray(pages) &&
    pages.length >= 1 &&
    pages.length <= MAX_PAGES &&
    pages.every(
      (page) =>
        Array.isArray(page) &&
        page.length >= 1 &&
        page.length <= MAX_EMBEDS_PER_PAGE &&
        page.every(
          (embed) =>
            embed &&
            typeof embed === "object" &&
            !Array.isArray(embed),
        ),
    )
  );
}

function hexToBytes(hex) {
  if (typeof hex !== "string" || !/^[0-9a-f]{128}$/i.test(hex)) {
    throw new Error("Expected a 64-byte hexadecimal signature.");
  }

  const bytes = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function verifyDiscordRequest(request, body, publicKeyHex) {
  const signatureHex = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");

  if (
    !signatureHex ||
    !timestamp ||
    !/^[0-9a-f]{128}$/i.test(signatureHex) ||
    !/^\d{1,12}$/.test(timestamp)
  ) {
    return false;
  }

  const timestampSeconds = Number(timestamp);
  if (
    !Number.isSafeInteger(timestampSeconds) ||
    Math.abs(Date.now() / 1000 - timestampSeconds) > 300
  ) {
    return false;
  }

  try {
    if (typeof publicKeyHex !== "string" || !/^[0-9a-f]{64}$/i.test(publicKeyHex)) {
      return false;
    }

    const publicKey = Uint8Array.from(
      publicKeyHex.match(/.{2}/g),
      (byte) => Number.parseInt(byte, 16),
    );
    const key = await crypto.subtle.importKey(
      "raw",
      publicKey,
      { name: "Ed25519" },
      false,
      ["verify"],
    );

    return await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      hexToBytes(signatureHex),
      new TextEncoder().encode(timestamp + body),
    );
  } catch {
    return false;
  }
}

function makeComponents(pageIndex, pageCount) {
  return [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 2,
          label: "Previous",
          custom_id: `briefing:previous:${pageIndex}`,
          disabled: pageIndex === 0,
        },
        {
          type: 2,
          style: 2,
          label: "Next",
          custom_id: `briefing:next:${pageIndex}`,
          disabled: pageIndex === pageCount - 1,
        },
      ],
    },
  ];
}

function withPageFooter(embed, pageIndex, pageCount) {
  const existing = embed.footer?.text;
  return {
    ...embed,
    footer: {
      ...(embed.footer ?? {}),
      text: [existing, `Page ${pageIndex + 1}/${pageCount}`]
        .filter(Boolean)
        .join(" • "),
    },
  };
}

async function deletePublishedMessage(messageId, env) {
  try {
    const response = await fetch(
      `https://discord.com/api/v10/channels/${env.DISCORD_CHANNEL_ID}/messages/${messageId}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
        },
      },
    );

    if (!response.ok) {
      console.error(
        `Could not roll back Discord message ${messageId}: HTTP ${response.status}`,
      );
    }
  } catch (error) {
    console.error(`Could not roll back Discord message ${messageId}:`, error);
  }
}

async function handlePublish(request, env) {
  if (!env.PUBLISH_SECRET) {
    return jsonResponse({ error: "Publish service is not configured." }, 500);
  }

  if (request.headers.get("Authorization") !== `Bearer ${env.PUBLISH_SECRET}`) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  if (!env.DISCORD_CHANNEL_ID || !env.DISCORD_BOT_TOKEN || !env.BRIEFINGS) {
    return jsonResponse({ error: "Publish service is not configured." }, 500);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "Request body must be valid JSON." }, 400);
  }

  if (
    !payload ||
    typeof payload.content !== "string" ||
    payload.content.length > MAX_CONTENT_LENGTH ||
    !isValidPages(payload.pages)
  ) {
    return jsonResponse(
      { error: "Expected content up to 2,000 characters and between 1 and 25 valid embed pages." },
      400,
    );
  }

  const firstEmbeds = payload.pages[0].map((embed) =>
    withPageFooter(embed, 0, payload.pages.length),
  );

  let discordResponse;
  try {
    discordResponse = await fetch(
      `https://discord.com/api/v10/channels/${env.DISCORD_CHANNEL_ID}/messages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
        },
        body: JSON.stringify({
          content: payload.content,
          embeds: firstEmbeds,
          components: makeComponents(0, payload.pages.length),
          allowed_mentions: { parse: [] },
        }),
      },
    );
  } catch (error) {
    console.error("Discord publish request failed:", error);
    return jsonResponse({ error: "Could not reach Discord to publish the briefing." }, 502);
  }

  if (!discordResponse.ok) {
    return jsonResponse(
      { error: "Discord rejected the briefing.", details: await discordResponse.text() },
      502,
    );
  }

  let message;
  try {
    message = await discordResponse.json();
  } catch {
    return jsonResponse({ error: "Discord returned an invalid publish response." }, 502);
  }

  if (!message || typeof message.id !== "string" || !message.id) {
    return jsonResponse({ error: "Discord publish response did not include a message ID." }, 502);
  }

  try {
    await env.BRIEFINGS.put(
      message.id,
      JSON.stringify({ pages: payload.pages }),
      { expirationTtl: PAGE_TTL_SECONDS },
    );
  } catch (error) {
    console.error("Could not store briefing pagination data:", error);
    await deletePublishedMessage(message.id, env);
    return jsonResponse(
      { error: "Could not save pagination data. The published message was rolled back." },
      502,
    );
  }

  return jsonResponse({
    ok: true,
    messageId: message.id,
    pageCount: payload.pages.length,
  });
}

async function handleInteraction(request, body, env) {
  if (!env.DISCORD_PUBLIC_KEY || !env.BRIEFINGS) {
    return jsonResponse({ error: "Interaction service is not configured." }, 500);
  }

  if (!(await verifyDiscordRequest(request, body, env.DISCORD_PUBLIC_KEY))) {
    return jsonResponse({ error: "Invalid request signature." }, 401);
  }

  let interaction;
  try {
    interaction = JSON.parse(body);
  } catch {
    return jsonResponse({ error: "Invalid JSON." }, 400);
  }

  if (interaction.type === 1) {
    return jsonResponse({ type: 1 });
  }

  if (interaction.type !== 3) {
    return jsonResponse({ error: "Unsupported interaction type." }, 400);
  }

  const customId = interaction.data?.custom_id;
  const match =
    typeof customId === "string" &&
    customId.match(/^briefing:(previous|next):(0|[1-9]\d*)$/);

  if (!match) {
    return jsonResponse({ error: "Unknown button." }, 400);
  }

  const direction = match[1];
  const buttonPage = Number(match[2]);
  if (!Number.isSafeInteger(buttonPage)) {
    return jsonResponse({ error: "Invalid page index." }, 400);
  }

  const messageId = interaction.message?.id;
  if (typeof messageId !== "string" || !messageId) {
    return jsonResponse({ error: "Missing message ID." }, 400);
  }

  let stored;
  try {
    stored = await env.BRIEFINGS.get(messageId);
  } catch (error) {
    console.error("Could not read briefing pagination data:", error);
    return jsonResponse({ error: "Could not load briefing pagination data." }, 503);
  }

  if (!stored) {
    return jsonResponse({
      type: 4,
      data: {
        content: "This briefing has expired. Run the daily briefing workflow again.",
        flags: 64,
      },
    });
  }

  let state;
  try {
    state = JSON.parse(stored);
  } catch {
    return jsonResponse({ error: "Stored briefing data is invalid." }, 500);
  }

  const pages = state?.pages;
  if (!isValidPages(pages)) {
    return jsonResponse({ error: "Stored briefing data is invalid." }, 500);
  }

  const nextPage = Math.max(
    0,
    Math.min(pages.length - 1, buttonPage + (direction === "next" ? 1 : -1)),
  );

  return jsonResponse({
    type: 7,
    data: {
      embeds: pages[nextPage].map((embed) =>
        withPageFooter(embed, nextPage, pages.length),
      ),
      components: makeComponents(nextPage, pages.length),
      allowed_mentions: { parse: [] },
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    try {
      if (url.pathname === "/publish") {
        return await handlePublish(request, env);
      }

      if (url.pathname === "/interactions") {
        const body = await request.text();
        return await handleInteraction(request, body, env);
      }

      return new Response("Not Found", { status: 404 });
    } catch (error) {
      console.error("Unhandled Worker request error:", error);
      return jsonResponse({ error: "Internal Worker error." }, 500);
    }
  },
};
