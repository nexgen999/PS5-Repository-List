#!/usr/bin/env node
'use strict';

/**
 * Writes the commit message for a sync with the upstream repository: what changed there between two
 * commits, in English, whatever language upstream's own commit messages are in.
 *
 *   node scripts/upstream-summary.js <last synced commit> <upstream commit> > message.txt
 *
 * Exits with 3 and writes nothing when upstream only regenerated its statistics
 * (json/repos-database.json): this fork regenerates them itself, so there is nothing to take.
 */
const { execFileSync } = require('child_process');

const GENERATED = new Set(['json/repos-database.json']);
const CONFIG = 'json/repos-config.json';

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
}

function config(revision) {
  try {
    return JSON.parse(git('show', `${revision}:${CONFIG}`));
  } catch {
    return { categories: [], repos: [] };
  }
}

/* "https://github.com/owner/name" -> "owner/name" */
function short(url) {
  return String(url || '').replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '');
}

function listed(names, limit = 12) {
  return names.length > limit ? `${names.slice(0, limit).join(', ')} and ${names.length - limit} more` : names.join(', ');
}

/* The lines about json/repos-config.json: repositories and categories that came or went. */
function configLines(before, after) {
  const lines = [];
  const urls = (c) => new Set((c.repos || []).map((r) => short(r.url)));
  const cats = (c) => new Set((c.categories || []).map((k) => k.name));
  const diff = (a, b) => [...b].filter((x) => !a.has(x));
  const addedRepos = diff(urls(before), urls(after));
  const removedRepos = diff(urls(after), urls(before));
  const addedCats = diff(cats(before), cats(after));
  const removedCats = diff(cats(after), cats(before));
  if (addedRepos.length) lines.push(`Repositories added (${addedRepos.length}): ${listed(addedRepos)}`);
  if (removedRepos.length) lines.push(`Repositories removed (${removedRepos.length}): ${listed(removedRepos)}`);
  if (addedCats.length) lines.push(`Categories added: ${listed(addedCats)}`);
  if (removedCats.length) lines.push(`Categories removed: ${listed(removedCats)}`);
  const moved = (after.repos || []).filter((r) => (before.repos || []).some((q) => q.url === r.url && q.categoryId !== r.categoryId));
  if (moved.length) lines.push(`Repositories moved to another category: ${listed([...new Set(moved.map((r) => short(r.url)))])}`);
  if (!lines.length) lines.push(`${CONFIG} changed (order or colours only)`);
  return lines;
}

/* files: [{status: "A" | "M" | "D" | "R…", path}]. Null when nothing but generated files changed. */
function message(upstreamSha, commitCount, files, before, after) {
  const real = files.filter((f) => !GENERATED.has(f.path));
  if (!real.length) return null;
  const lines = [`Sync with upstream nexgen999/main ${upstreamSha.slice(0, 7)} [skip ci]`, '',
    `${commitCount} upstream commit${commitCount === 1 ? '' : 's'}; on conflicts this fork's version stays.`, ''];
  if (real.some((f) => f.path === CONFIG)) lines.push(...configLines(before, after));
  const word = { A: 'Added', D: 'Removed', M: 'Changed', R: 'Renamed' };
  const others = real.filter((f) => f.path !== CONFIG);
  for (const kind of ['A', 'M', 'R', 'D']) {
    const names = others.filter((f) => f.status[0] === kind).map((f) => f.path);
    if (names.length) lines.push(`${word[kind]}: ${listed(names)}`);
  }
  return lines.join('\n') + '\n';
}

module.exports = { message, configLines, short };

if (require.main === module) {
  const [prev, up] = process.argv.slice(2);
  if (!prev || !up) {
    console.error('usage: upstream-summary.js <last synced commit> <upstream commit>');
    process.exit(2);
  }
  const files = git('diff', '--name-status', prev, up).split('\n').filter(Boolean).map((line) => {
    const parts = line.split('\t');
    return { status: parts[0], path: parts[parts.length - 1] };
  });
  const count = Number(git('rev-list', '--count', `${prev}..${up}`).trim());
  const text = message(git('rev-parse', up).trim(), count, files, config(prev), config(up));
  if (text === null) process.exit(3);
  process.stdout.write(text);
}
