const MAX_DESCRIPTION_LENGTH = 3900;
const MAX_EMBEDS_PER_MESSAGE = 10;
const MAX_EMBED_TEXT_PER_MESSAGE = 5800;

function splitText(text, limit = MAX_DESCRIPTION_LENGTH) {
  if (text.length <= limit) return [text];

  const chunks = [];
  let current = "";

  for (const line of text.split("\n")) {
    let remaining = line;

    while (remaining.length > limit) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      chunks.push(remaining.slice(0, limit));
      remaining = remaining.slice(limit);
    }

    const candidate = current ? `${current}\n${remaining}` : remaining;
    if (candidate.length > limit) {
      if (current) chunks.push(current);
      current = remaining;
    } else {
      current = candidate;
    }
  }

  if (current || chunks.length === 0) chunks.push(current);
  return chunks;
}

function expandEmbed(embed) {
  const description = String(embed.description ?? "");
  const chunks = splitText(description);
  return chunks.map((chunk, index) => ({
    ...embed,
    ...(chunks.length > 1
      ? { title: `${String(embed.title ?? "Briefing").slice(0, 220)} (part ${index + 1}/${chunks.length})` }
      : {}),
    description: chunk,
  }));
}

function embedTextLength(embed) {
  return String(embed.title ?? "").length + String(embed.description ?? "").length;
}

function buildDiscordMessages(embeds) {
  const expanded = embeds.flatMap(expandEmbed);
  const messages = [];
  let current = [];
  let currentLength = 0;

  for (const embed of expanded) {
    const length = embedTextLength(embed);
    if (current.length > 0 &&
        (current.length >= MAX_EMBEDS_PER_MESSAGE ||
         currentLength + length > MAX_EMBED_TEXT_PER_MESSAGE)) {
      messages.push(current);
      current = [];
      currentLength = 0;
    }

    current.push(embed);
    currentLength += length;
  }

  if (current.length > 0) messages.push(current);
  return messages;
}

module.exports = {
  MAX_DESCRIPTION_LENGTH,
  MAX_EMBEDS_PER_MESSAGE,
  MAX_EMBED_TEXT_PER_MESSAGE,
  splitText,
  buildDiscordMessages,
};
