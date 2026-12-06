#!/usr/bin/env node
'use strict';

/**
 * Writes the commit message for the hourly update: which payloads are new, updated or gone,
 * comparing the staged json/payload_all.json with the one in HEAD. Repository statistics alone
 * (stars, README) give a short message.
 *
 *   node scripts/commit-message.js > .git/COMMIT_SUMMARY && git commit -F .git/COMMIT_SUMMARY
 */
const { execFileSync } = require('child_process');

function payloads(revision) {
  try {
    const text = execFileSync('git', ['show', `${revision}:json/payload_all.json`], { encoding: 'utf8', maxBuffer: 64 << 20 });
    return JSON.parse(text).payloads || [];
  } catch {
    return [];
  }
}

/* A payload is one .elf of one repository: the id names both. */
function byId(list) {
  return new Map(list.map((p) => [p.id, p]));
}

function summary(before, after) {
  const old = byId(before);
  const now = byId(after);
  const added = [];
  const updated = [];
  const removed = [];
  for (const [id, p] of now) {
    const q = old.get(id);
    if (!q) added.push(`${p.name} ${p.version || ''}`.trim());
    else if (q.version !== p.version || q.checksum !== p.checksum)
      updated.push(q.version !== p.version ? `${p.name} ${q.version} -> ${p.version}` : `${p.name} ${p.version} (new file)`);
  }
  for (const [id, q] of old) if (!now.has(id)) removed.push(q.name);
  return { added, updated, removed };
}

function message({ added, updated, removed }) {
  const parts = [];
  if (added.length) parts.push(`${added.length} new`);
  if (updated.length) parts.push(`${updated.length} updated`);
  if (removed.length) parts.push(`${removed.length} removed`);
  if (!parts.length) return 'Update repository statistics [skip ci]\n';
  const lines = [`Payloads: ${parts.join(', ')} [skip ci]`, ''];
  for (const n of added) lines.push(`New: ${n}`);
  for (const n of updated) lines.push(`Updated: ${n}`);
  for (const n of removed) lines.push(`Removed: ${n}`);
  return lines.join('\n') + '\n';
}

if (require.main === module) {
  // The staged catalog: ":" names the index in git show.
  process.stdout.write(message(summary(payloads('HEAD'), payloads(''))));
}

module.exports = { summary, message };
