// The change gutter (src/lib/line-changes.ts): marks beside the lines that differ from HEAD.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lineChanges } from "../src/lib/line-changes.ts";

const marks = (head, now) => lineChanges(head, now).map((c) => `${c.line}${c.kind[0]}`).join(" ");

test("added, changed and removed lines are marked where they are", () => {
  assert.equal(marks("a\nb\nc\n", "a\nb\nc\n"), "");
  assert.equal(marks("a\nb\nc\n", "a\nx\nb\nc\n"), "2a");
  assert.equal(marks("a\nb\nc\n", "a\nX\nc\n"), "2c");
  assert.equal(marks("a\nb\nc\nd\n", "a\nd\n"), "2r", "one mark for two removed lines, on the line that follows");
  assert.equal(marks("a\nb\nc\n", "a\nb\n"), "2r", "removed at the end: on the last line left");
  assert.equal(marks("", "a\nb\n"), "1a 2a");
  assert.equal(marks("a\n", ""), "1r");
});

test("a moved paragraph is one addition and one removal", () => {
  assert.equal(marks("one\ntwo\nthree\nfour\n", "two\nthree\nfour\none\n"), "1r 4a");
});

test("a paper with thousands of changed lines is compared within a keystroke", () => {
  const head = Array.from({ length: 4000 }, (_, i) => `Sentence ${i} of the paper.\n`);
  const now = head.map((l, i) => (i % 2 ? l : `Rewritten ${i}.\n`));
  const t = performance.now();
  assert.equal(lineChanges(head.join(""), now.join("")).length, 2000);
  // About 5 ms here; the plain line diff took over 500 ms. The limit leaves room for a slow CI machine.
  assert.ok(performance.now() - t < 200);
});
