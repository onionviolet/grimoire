#!/usr/bin/env node
// This repository is public. Planning notes and links to Discord messages were
// published here once, so this gate fails when either one is about to be again.
// It reads the tracked files and every commit not yet on origin/main, because a
// file added in one commit and deleted in the next is still published.
import { execFileSync } from 'node:child_process';

const MESSAGE_LINK = 'discord(app)?\\.com/channels/[0-9]+/[0-9]+/[0-9]+';
const NOTE_NAME =
  /^docs\/(?:.*\/)?[^/]*(?:\d{4}-\d{2}-\d{2}|reconcile|scout|audit|prompt|handoff|backlog|retrospective|cross-machine)[^/]*\.(?:md|txt|json)$/i;
// Owned by the upstream project, so a merge may bring it back.
const ALLOWED = new Set(['docs/foundry-handoff.md']);

const git = (...args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
const lines = (text) => text.split('\n').filter(Boolean);
const refExists = (ref) => {
  try {
    git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
    return true;
  } catch {
    return false;
  }
};
const filesWithLinks = (...where) => {
  try {
    return lines(git('grep', '-lIE', MESSAGE_LINK, ...where));
  } catch (error) {
    // git grep exits 1 when nothing matches, which is the passing case.
    if (error.status === 1) return [];
    throw error;
  }
};
const isNote = (file) =>
  file.startsWith('.planning/') || (NOTE_NAME.test(file) && !ALLOWED.has(file));

const problems = new Set();
for (const file of lines(git('ls-files'))) {
  if (isNote(file)) problems.add(`${file}: looks like a working note`);
}
for (const file of filesWithLinks()) problems.add(`${file}: links to a Discord message`);

if (refExists('origin/main')) {
  const range = ['HEAD', '^origin/main'];
  if (refExists('upstream/main')) range.push('^upstream/main');
  for (const commit of lines(git('rev-list', ...range))) {
    const short = commit.slice(0, 8);
    const added = git('show', '--format=', '--name-only', '--diff-filter=AMR', commit);
    for (const file of lines(added)) {
      if (isNote(file)) problems.add(`${short} ${file}: looks like a working note`);
    }
    for (const hit of filesWithLinks(commit)) {
      problems.add(`${short} ${hit.slice(commit.length + 1)}: links to a Discord message`);
    }
  }
}

if (problems.size > 0) {
  console.error(`private notes check failed:\n  ${[...problems].join('\n  ')}`);
  console.error('Move notes to the private ../grimoire-notes repository, then drop them from the commit.');
  process.exit(1);
}
console.log('private notes: clean');
