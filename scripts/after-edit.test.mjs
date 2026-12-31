// The Claude Code plugin's hook, with a stand-in for dabir-check that prints a `findings` file from the paper's folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REF = (line, label = "eq:a") => `main.tex:${line}: warning: \`${label}\` is referenced but no \`\\label{${label}}\` exists`;

function paper(t) {
  const root = mkdtempSync(join(tmpdir(), "after edit "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const d of ["scripts", "skills/dabir/scripts", "paper/chapters", "tmp"]) mkdirSync(join(root, d), { recursive: true });
  copyFileSync(new URL("../plugins/dabir/scripts/after-edit", import.meta.url), join(root, "scripts/after-edit"));
  const check = join(root, "skills/dabir/scripts/dabir-check");
  writeFileSync(check, "#!/bin/sh\n[ -f findings ] || exit 2\ncat findings\n! grep -q ': error: ' findings\n");
  chmodSync(check, 0o755);
  const hook = (file, ...args) => spawnSync("sh", [join(root, "scripts/after-edit"), ...args], {
    input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: join(root, "paper", file), new_string: 'say \\ref{x} "file_path": "no.tex"' }, tool_use_id: "toolu_01" }),
    env: { ...process.env, TMPDIR: join(root, "tmp"), CLAUDE_PROJECT_DIR: join(root, "paper") }, encoding: "utf8",
  });
  const find = (...lines) => writeFileSync(join(root, "paper/findings"), [...lines, "dabir-check: done."].join("\n") + "\n");
  // one edit: what the check says before it and after it
  const edit = (before, after, file = "main.tex") => {
    if (before) find(...before);
    const pre = hook(file, "--before");
    assert.deepEqual([pre.status, pre.stdout + pre.stderr], [0, ""], "the hook before an edit never speaks or blocks");
    find(...after);
    const post = hook(file);
    assert.deepEqual(readdirSync(join(root, "tmp")), [], "nothing is left behind");
    return post;
  };
  return { edit, hook, find };
}

test("a reference left without its label reaches the agent", (t) => {
  const r = paper(t).edit([], [REF(29)]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /main\.tex:29: warning: `eq:a`/);
});

test("warnings the paper already had stay quiet, also when the edit moved them", (t) => {
  const p = paper(t);
  assert.deepEqual([p.edit([REF(29)], [REF(31)]).status, p.edit([], []).status], [0, 0]);
  const r = p.edit([REF(29)], [REF(31), REF(40, "eq:b")]);
  assert.equal(r.status, 2);
  assert.doesNotMatch(r.stderr, /eq:a/);
  assert.match(r.stderr, /eq:b/);
  assert.equal(p.edit([REF(29)], [REF(29), REF(33)]).status, 2, "a second reference to the same missing label is new");
});

test("errors always reach the agent, with only the new warnings", (t) => {
  const error = "main.tex:13: error: a `{` opened here is never closed (1 unclosed in this file)";
  const r = paper(t).edit([error, REF(29)], [error, REF(29)]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /13: error/);
  assert.doesNotMatch(r.stderr, /eq:a/);
});

test("a chapter in a new folder is checked from the paper above it; other files are ignored", (t) => {
  const p = paper(t);
  assert.equal(p.edit([], [REF(2)], "chapters/new/one.tex").status, 2);
  assert.equal(p.hook("notes.md").status, 0);
  p.find(REF(2));
  assert.equal(p.hook("main.tex").status, 0, "with no note from before the edit, warnings are not guessed at");
});

test("a paper made by the edit itself reports its warnings", (t) => {
  assert.equal(paper(t).edit(null, [REF(4)]).status, 2);
});
