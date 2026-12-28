import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { reviewPrompt } from "../dist/packages/harness/review.js";

const git = promisify(execFile);

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), "dots-review-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const repo = join(base, "repo");
  const app = join(repo, "app");
  const docs = join(base, "docs");
  await mkdir(app, { recursive: true });
  await mkdir(docs);
  await git("git", ["init", "-q", repo]);
  return { app, repo, docs };
}

test("review includes both diffs and status only under authorized directories", async t => {
  const { app, repo, docs } = await fixture(t);
  await mkdir(join(app, ".dots"));
  await writeFile(join(app, ".dots", "config.json"), "private-setting");
  await writeFile(join(app, ".env.local"), "private-value");
  await writeFile(join(repo, "sibling.txt"), "outside-root");
  await writeFile(join(app, "source.txt"), "staged-change\n");
  await git("git", ["-C", repo, "add", "-f", "."]);
  await writeFile(join(app, "source.txt"), "unstaged-change\n");
  await writeFile(join(app, "new.txt"), "untracked-content");
  await writeFile(join(app, ".ENV"), "private-value");
  const prompt = await reviewPrompt([app, docs]);
  assert.match(prompt, /Staged\n[\s\S]*\+staged-change/);
  assert.match(prompt, /Unstaged\n[\s\S]*\+unstaged-change/);
  assert.match(prompt, /\?\? new.txt/);
  assert.match(prompt, /Skipped/);
  assert.doesNotMatch(prompt, /sibling|outside-root|untracked-content|private-|\.env|\.dots/i);
  await assert.rejects(reviewPrompt([docs]), /No Git working tree/);
  await assert.rejects(reviewPrompt([join(app, ".dots")]), /Restricted review/);
});

test("large diffs leave room for other repositories and show truncation", async t => {
  const { app, repo, docs } = await fixture(t);
  await git("git", ["init", "-q", docs]);
  await writeFile(join(app, "large.txt"), "x".repeat(100_000));
  await git("git", ["-C", repo, "add", "-f", "."]);
  await writeFile(join(docs, "note.txt"), "other-repository\n");
  await git("git", ["-C", docs, "add", "-f", "."]);
  const prompt = await reviewPrompt([repo, docs]);
  assert.ok(Buffer.byteLength(prompt) <= 65536);
  assert.match(prompt, /\[truncated\]/);
  assert.match(prompt, /other-repository/);
});
