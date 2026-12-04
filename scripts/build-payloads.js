#!/usr/bin/env node
'use strict';

/**
 * Builds json/payloads_v2.json (format of itsplk.github.io/ps5-payloads-mirror)
 * from json/repos-database.json: one entry per .elf asset of each repo's latest release.
 *
 * Checksum = GitHub asset digest (sha256); assets without digest are downloaded once
 * and hashed, then reused from the previous payloads_v2.json (keyed by download URL).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DB_PATH = path.join(__dirname, '../json/repos-database.json');
const OUTPUT_PATH = path.join(__dirname, '../json/payloads_v2.json');

const slug = (s) => String(s).toLowerCase().replace(/\.elf$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function sha256Of(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return crypto.createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex');
}

async function main() {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  let previous = {};
  try {
    for (const p of JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8')).payloads) previous[p.source_direct] = p.checksum;
  } catch { previous = {}; }

  const categoryName = Object.fromEntries((db.categories || []).map((c) => [c.id, c.name]));
  const seen = new Set();
  const payloads = [];

  for (const repo of db.repos || []) {
    const rel = repo.latestRelease;
    if (!rel || seen.has(repo.fullName)) continue; // repo may be listed in several categories
    seen.add(repo.fullName);

    // ponytail: latest release only, direct .elf assets only (no .elf inside zips)
    const elfs = (rel.assets || []).filter((a) => /\.elf$/i.test(a.name));
    for (const asset of elfs) {
      let id = elfs.length > 1 ? `${slug(repo.name)}-${slug(asset.name)}` : slug(repo.name);
      if (payloads.some((p) => p.id === id)) id = `${slug(repo.owner)}-${id}`; // forks with same repo name
      let checksum = (asset.digest || '').replace(/^sha256:/, '') || previous[asset.downloadUrl] || null;
      if (!checksum) {
        try {
          checksum = await sha256Of(asset.downloadUrl);
        } catch (e) {
          console.warn(`checksum failed for ${asset.downloadUrl}: ${e.message}`);
        }
      }

      payloads.push({
        id,
        name: elfs.length > 1 ? `${repo.name} (${asset.name})` : repo.name,
        filename: asset.name,
        url: asset.downloadUrl,
        source: `${repo.htmlUrl}/releases`,
        source_direct: asset.downloadUrl,
        description: repo.description || '',
        last_update: (rel.publishedAt || asset.updatedAt || '').slice(0, 10),
        version: rel.tagName,
        category: categoryName[repo.categoryId] || repo.categoryId,
        checksum,
        stars: repo.stars,
        owner: repo.owner,
        icon: repo.ownerAvatar || null
      });
    }
  }

  payloads.sort((a, b) => b.last_update.localeCompare(a.last_update) || a.id.localeCompare(b.id));

  const tmp = `${OUTPUT_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ name: 'PS5 Payloads', payloads }, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, OUTPUT_PATH);
  console.log(`${payloads.length} payloads from ${seen.size} repos with releases -> ${OUTPUT_PATH}`);
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exit(1);
});
