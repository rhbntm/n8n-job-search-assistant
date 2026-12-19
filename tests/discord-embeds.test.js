const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MAX_DESCRIPTION_LENGTH,
  MAX_EMBEDS_PER_MESSAGE,
  MAX_EMBED_TEXT_PER_MESSAGE,
  splitText,
  buildDiscordMessages,
} = require("../src/discord-embeds");

test("keeps a short description in one chunk unchanged", () => {
  assert.deepEqual(splitText("one\ntwo"), ["one\ntwo"]);
});

test("splits long descriptions without dropping any characters", () => {
  const source = Array.from({ length: 1200 }, (_, i) => `line-${i}-${"x".repeat(12)}`).join("\n");
  const chunks = splitText(source);

  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= MAX_DESCRIPTION_LENGTH));
  assert.equal(chunks.join("\n"), source);
});

test("hard-splits a single line longer than the description limit", () => {
  const source = "x".repeat(MAX_DESCRIPTION_LENGTH + 250);
  const chunks = splitText(source);

  assert.deepEqual(chunks.map((chunk) => chunk.length), [MAX_DESCRIPTION_LENGTH, 250]);
  assert.equal(chunks.join(""), source);
});

test("keeps a normal briefing in one Discord message", () => {
  const messages = buildDiscordMessages([
    { title: "Pipeline", description: "12 applications" },
    { title: "Recommendations", description: "Follow up with Example" },
  ]);

  assert.equal(messages.length, 1);
  assert.equal(messages[0].length, 2);
});

test("splits a large recommendation list across messages without losing content", () => {
  const recommendationText = Array.from(
    { length: 45 },
    (_, i) => `• Company ${i + 1}\n  Recommendation: Follow up\n  Reason: ${"x".repeat(180)}`,
  ).join("\n\n");
  const messages = buildDiscordMessages([
    { title: "Pipeline", description: "12 applications" },
    { title: "FOLLOW-UP RECOMMENDATIONS", description: recommendationText },
  ]);
  const flattened = messages.flat();
  const reconstructed = flattened
    .filter((embed) => embed.title.startsWith("FOLLOW-UP RECOMMENDATIONS"))
    .map((embed) => embed.description)
    .join("\n");

  assert.ok(messages.length > 1);
  assert.equal(reconstructed, recommendationText);
  for (const message of messages) {
    assert.ok(message.length <= MAX_EMBEDS_PER_MESSAGE);
    assert.ok(message.reduce((sum, embed) => sum + embed.title.length + embed.description.length, 0) <= MAX_EMBED_TEXT_PER_MESSAGE);
    assert.ok(message.every((embed) => embed.description.length <= MAX_DESCRIPTION_LENGTH));
  }
});

test("splits an oversized individual summary into numbered parts", () => {
  const messages = buildDiscordMessages([
    { title: "Stale applications", description: "a".repeat(MAX_DESCRIPTION_LENGTH + 10) },
  ]);
  const parts = messages.flat();

  assert.equal(parts.length, 2);
  assert.match(parts[0].title, /part 1\/2/);
  assert.match(parts[1].title, /part 2\/2/);
  assert.equal(parts.map((part) => part.description).join(""), "a".repeat(MAX_DESCRIPTION_LENGTH + 10));
});
