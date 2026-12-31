import test from "node:test";
import assert from "node:assert/strict";
import { buildReplyMessages } from "../src/reply-generation.js";

test("reply prompt forbids parroting the lead and generic filler", () => {
  const messages = buildReplyMessages({
    text: "I want to commission a cute Inochi2D vtuber design with a tummy detail.",
    category: "Character art"
  }, ["Do you already have a reference sheet?"]);
  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, "system");
  assert.match(messages[0].content, /Do not summarize, paraphrase, or repeat the post/);
  assert.match(messages[0].content, /You're looking for/);
  assert.match(messages[0].content, /at most one specific, useful question/);
  assert.match(messages[0].content, /12-30 words/);
  assert.match(messages[1].content, /Inochi2D vtuber design/);
  assert.match(messages[1].content, /Do you already have a reference sheet/);
});

test("reply prompt handles missing training examples without inventing facts", () => {
  const messages = buildReplyMessages({ text: "Need a logo designer." });
  assert.match(messages[0].content, /Do not invent availability, prices, experience/);
  assert.match(messages[1].content, /No examples available/);
});
