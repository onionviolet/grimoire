#!/usr/bin/env node
// This repository is public. Planning notes and links to Discord messages were
// published here once, so this gate fails when either one is tracked again.
import { execFileSync } from 'node:child_process';

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const problems = git('ls-files', '--', '.planning')
  .split('\n')
  .filter(Boolean)
  .map((file) => `${file}: planning notes belong in the private grimoire-notes repository`);

try {
  // A message link carries a server, a channel and a message id.
  const pattern = 'discord(app)?\\.com/channels/[0-9]+/[0-9]+/[0-9]+';
  for (const file of git('grep', '-lIE', pattern).split('\n').filter(Boolean)) {
    problems.push(`${file}: links to a Discord message`);
  }
} catch (error) {
  // git grep exits 1 when nothing matches, which is the passing case.
  if (error.status !== 1) throw error;
}

if (problems.length > 0) {
  console.error(`private notes check failed:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('private notes: clean');
