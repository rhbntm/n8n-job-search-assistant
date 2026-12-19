const PAGE_TTL_SECONDS = 7 * 24 * 60 * 60;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function hexToBytes(hex) {
  if (!/^[0-9a-f]{128}$/i.test(hex)) {
    throw new Error("Discord public key must be a 32-byte hexadecimal value.");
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
  if (!signatureHex || !timestamp || !/^[0-9a-f]{128}$/i.test(signatureHex)) {
    return false;
  }

  const timestampSeconds = Number(timestamp);
  if (!Number.isFinite(timestampSeconds) || Math.abs(Date.now() / 1000 - timestampSeconds) > 300) {
    return false;
  }

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      Uint8Array.from(publicKeyHex.match(/.{2}/g), (byte) => Number.parseInt(byte, 16)),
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
          custom_id: "briefing:previous",
          disabled: pageIndex === 0,
        },
        {
          type: 2,
          style: 2,
          label: "Next",
          custom_id: "briefing:next",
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
      text: [existing, `Page ${pageIndex + 1}/${pageCount}`].filter(Boolean).join(" • "),
    },
  };
}

async function handlePublish(request, env) {
  if (request.headers.get("Authorization") !== `Bearer ${env.PUBLISH_SECRET}`) {
    return jsonResponse({ error: "Unauthorized" }, 401);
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
    !Array.isArray(payload.pages) ||
    payload.pages.length < 1 ||
    payload.pages.length > 25 ||
    payload.pages.some((page) => !Array.isArray(page) || page.length < 1 || page.length > 10 || page.some((embed) => !embed || typeof embed !== "object" || Array.isArray(embed)))
  ) {
    return jsonResponse({ error: "Expected content and between 1 and 25 embed pages." }, 400);
  }

  const firstEmbeds = payload.pages[0].map((embed) => withPageFooter(embed, 0, payload.pages.length));
  const webhookUrl = new URL(env.DISCORD_WEBHOOK_URL);
  webhookUrl.searchParams.set("wait", "true");
  webhookUrl.searchParams.set("with_components", "true");

  const discordResponse = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      content: payload.content,
      embeds: firstEmbeds,
      components: makeComponents(0, payload.pages.length),
      allowed_mentions: { parse: [] },
    }),
  });

  if (!discordResponse.ok) {
    return jsonResponse(
      { error: "Discord rejected the briefing.", details: await discordResponse.text() },
      502,
    );
  }

  const message = await discordResponse.json();
  await env.BRIEFINGS.put(
    message.id,
    JSON.stringify({ pages: payload.pages }),
    { expirationTtl: PAGE_TTL_SECONDS },
  );

  return jsonResponse({ ok: true, messageId: message.id, pageCount: payload.pages.length });
}

async function handleInteraction(request, body, env) {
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

  const direction = interaction.data?.custom_id;
  if (direction !== "briefing:previous" && direction !== "briefing:next") {
    return jsonResponse({ error: "Unknown button." }, 400);
  }

  const messageId = interaction.message?.id;
  if (!messageId) {
    return jsonResponse({ error: "Missing message ID." }, 400);
  }

  const stored = await env.BRIEFINGS.get(messageId);
  if (!stored) {
    return jsonResponse({
      type: 4,
      data: {
        content: "This briefing has expired. Run the daily briefing workflow again.",
        flags: 64,
      },
    });
  }

  const state = JSON.parse(stored);
  const pages = state.pages;
  if (!Array.isArray(pages) || pages.length === 0) {
    return jsonResponse({ error: "Stored briefing data is invalid." }, 500);
  }

  const currentPage = Number.isInteger(state.currentPage) ? state.currentPage : 0;
  const nextPage = Math.max(
    0,
    Math.min(pages.length - 1, currentPage + (direction === "briefing:next" ? 1 : -1)),
  );

  await env.BRIEFINGS.put(
    messageId,
    JSON.stringify({ pages, currentPage: nextPage }),
    { expirationTtl: PAGE_TTL_SECONDS },
  );

  return jsonResponse({
    type: 7,
    data: {
      embeds: pages[nextPage].map((embed) => withPageFooter(embed, nextPage, pages.length)),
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

    if (url.pathname === "/publish") {
      return handlePublish(request, env);
    }

    if (url.pathname === "/interactions") {
      const body = await request.text();
      return handleInteraction(request, body, env);
    }

    return new Response("Not Found", { status: 404 });
  },
};
