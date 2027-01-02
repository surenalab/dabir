// What speech listens for and how a near miss is put back (src/lib/heard.ts), on a made-up paper.
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

// heard.ts and the files it reads import each other without an extension, which Node alone does not resolve.
const { outputFiles } = await build({ entryPoints: ["src/lib/heard.ts"], bundle: true, write: false, format: "esm", platform: "node", logLevel: "error" });
const { paperWords, listenFor, repair } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);

const PAPER = String.raw`\author{Ada Quillfeather\thanks{Supported by nobody} \and Bo Tarnwick}
\maketitle
The bilevel problem is solved by ZAdam. Each hypergradient is inexact, and ZAdam and MO-ZAB agree: the hypergradient converges.`;
const ENGLISH = new Set("the problem is solved by each inexact and agree converges a use with of in adam supported nobody gradient hyper i to level".split(" "));
const known = (w) => ENGLISH.has(w.toLowerCase());
const words = paperWords(PAPER);

test("the paper's own words are found, authors first and hyphens whole", () => {
  assert.deepEqual(words.slice(0, 2), ["Ada", "Quillfeather"]);
  for (const w of ["Tarnwick", "ZAdam", "MO-ZAB", "hypergradient"]) assert.ok(words.includes(w), w);
});

test("the author's dictionary is listened for first, and 64 phrases at most", () => {
  const list = listenFor(words, ["nonconvexity"], known);
  assert.equal(list[0], "nonconvexity");
  assert.ok(list.includes("ZAdam") && !list.includes("problem"));
  assert.equal(listenFor(words, Array.from({ length: 90 }, (_, i) => `term${i}`), known).length, 64);
});

test("a near miss becomes the paper's word; ordinary words stay", () => {
  for (const [heard, want] of [
    ["Hypergadient is inexact.", "Hypergradient is inexact."],
    ["Use the hyper gradient, and agree.", "Use the hypergradient, and agree."],
    ["use Z Adam with Tarnwik.", "use ZAdam with Tarnwick."],
    ["The problem is solved.", "The problem is solved."],
    ["", ""],
  ]) assert.equal(repair(heard, words, known), want);
});
