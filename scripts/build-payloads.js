#!/usr/bin/env node
'use strict';

/**
 * Builds payload catalogs for PS5 Payload Manager (see
 * https://github.com/itsPLK/ps5-payload-manager/blob/main/CUSTOM_REPOSITORIES.md)
 * from json/repos-database.json: one entry per .elf asset of each repo's latest release.
 *
 * Output (json/):
 *  - payload_all.json            all payloads
 *  - payload_<category>.json     one file per mirror category (e.g. payload_networking-servers.json)
 *  - payload_icons.json          icon catalog referenced via icons_url / icon_key
 *
 * Icons: the repo's own icon from assets/ when OWN_ICONS names one, else the original icon from
 * itsPLK/ps5-payloads-mirror when the repo is listed there, otherwise the GitHub avatar of the repo owner (as data URI).
 * Category: mirror category when listed there, otherwise mapped from repos-config category.
 * Checksum: GitHub asset digest (sha256); else downloaded + hashed, cached via previous payload_all.json.
 * Port: main port the payload listens on, from json/repo-ports.json (curated from the READMEs).
 * Stars: GitHub stars of the repository (from repos-database.json), for sorting.
 * Firmware: fw_min / fw_max as major*100+minor (10.40 -> 1040) from json/payload-firmware.json (per catalog id; only ranges the authors state).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const JSON_DIR = path.join(__dirname, '../json');
const DB_PATH = path.join(JSON_DIR, 'repos-database.json');
const ALL_PATH = path.join(JSON_DIR, 'payload_all.json');
const ICONS_FILE = 'payload_icons.json';
const PORTS_PATH = path.join(JSON_DIR, 'repo-ports.json'); // { "owner/repo": { port, protocol, ... } }
const FIRMWARE_PATH = path.join(JSON_DIR, 'payload-firmware.json'); // { "<id>": { fw_min: "4.03", fw_max: "10.40", evidence, url } }
const MIRROR = 'https://itsplk.github.io/ps5-payloads-mirror';
const MAX_ICON_CHARS = 12288; // Payload Manager limit per data URI

// repos-config category -> mirror category
const CATEGORY_MAP = {
  'cat-PS5_Cheat': 'Games',
  'cat-PS5_Overlay': 'Monitoring & Debugging',
  'cat-PS5_Remote': 'Networking & Servers',
  'cat-ps5-webkit-autoloader': 'Loaders',
  'cat-ps5_audio_utility': 'Utilities & Tools',
  'cat-ps5_dns': 'Networking & Servers',
  'cat-ps5_emulator': 'Games',
  'cat-ps5_fan': 'System & Jailbreak',
  'cat-ps5_file_explorer': 'Files & Saves',
  'cat-ps5_freeshop': 'Games',
  'cat-ps5_game_dump': 'Games',
  'cat-ps5_hen_loader': 'System & Jailbreak',
  'cat-ps5_kstuff': 'System & Jailbreak',
  'cat-ps5_linux': 'Loaders',
  'cat-ps5_pad_utility': 'Utilities & Tools',
  'cat-ps5_pkg_tool': 'Games',
  'cat-ps5_saves': 'Files & Saves',
  'cat-ps5_sdk_debug': 'Monitoring & Debugging',
  'cat-ps5_server': 'Networking & Servers',
  'cat-ps5_themes-avatars': 'Utilities & Tools',
  'cat-ps5_utility': 'Utilities & Tools',
  'cat-ps5_video_player': 'Utilities & Tools',
  'cat-ps5_cloud_gaming': 'Networking & Servers',
  'cat-pc-ps5-dev': 'Utilities & Tools',
  'cat-pc_apps': 'Utilities & Tools',
  'cat-PS5_NSW2_Tool': 'Utilities & Tools',
  'cat-Recomp': 'Games',
  'cat-ps5_ia': 'Utilities & Tools'
};
const DEFAULT_CATEGORY = 'Utilities & Tools';

const slug = (s) => String(s).toLowerCase().replace(/\.elf$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// Game lists (title ID categories such as PPSA38500) always win over the mirror's category.
const GAME_CATEGORIES = { 'cat-PPSA38500': 'PPSA38500' };
// Single repositories with a category of their own choosing, whatever their list or the mirror says
// (lower-case "owner/repo"). Payload Manager knows "AI" and "Dev & Debug" from 0.7.4.
const REPO_CATEGORIES = {
  'cobanov/ps5lm': 'AI',
  'abhi245y/ps5lm-plus': 'AI',
  'portablelle/codex-ps5': 'AI',
  'darkatek7/ps5sd': 'AI',
  'griches/ps5_devtools': 'Dev & Debug',
  'seregonwar/memdbg': 'Dev & Debug',
  'alfizari/ps5debug-studio': 'Dev & Debug',
};
const categoryFor = (repo, mirrorEntry) => GAME_CATEGORIES[repo.categoryId] ||
  REPO_CATEGORIES[String(repo.fullName || '').toLowerCase()] ||
  (mirrorEntry ? mirrorEntry.category : (CATEGORY_MAP[repo.categoryId] || DEFAULT_CATEGORY));
const SELF_REPO = 'corgan2222/ps5-payload-manager';
// Repositories that show their own icon (a PNG in assets/, at most 96x96) instead of the owner's avatar.
const OWN_ICONS = {
  'corgan2222/ps5-payload-manager': 'payload-manager-ng.png',
  'corgan2222/ps-export-bridge': 'ps-export-bridge.png'
};
const repoKey = (url) => String(url || '').toLowerCase().split('/').slice(3, 5).join('/');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return res;
}

async function loadMirror() {
  try {
    const [catalog, icons] = await Promise.all([
      get(`${MIRROR}/payloads_v2.json`).then((r) => r.json()),
      get(`${MIRROR}/icons.json`).then((r) => r.json())
    ]);
    const byRepo = new Map(catalog.payloads.map((p) => [repoKey(p.source), p]));
    return { byRepo, icons: icons.icons || {} };
  } catch (e) {
    console.warn(`mirror unavailable, using avatars only: ${e.message}`);
    return { byRepo: new Map(), icons: {} };
  }
}

/** Owner avatar as data URI (<= MAX_ICON_CHARS), or null. */
async function avatarDataUri(avatarUrl) {
  if (!avatarUrl) return null;
  for (const size of [128, 64, 40, 32]) { // photo PNGs can exceed the limit at larger sizes
    try {
      const url = `${avatarUrl}${avatarUrl.includes('?') ? '&' : '?'}s=${size}`;
      const res = await get(url);
      const type = (res.headers.get('content-type') || '').split(';')[0];
      if (!/^image\/(png|jpeg)$/.test(type)) return null;
      const uri = `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
      if (uri.length <= MAX_ICON_CHARS) return uri;
    } catch (e) {
      console.warn(`avatar failed: ${e.message}`);
      return null;
    }
  }
  return null;
}

function writeJson(file, data) {
  const full = path.join(JSON_DIR, file);
  fs.writeFileSync(`${full}.tmp`, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(`${full}.tmp`, full);
}

async function main() {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const previous = {};
  try {
    for (const p of JSON.parse(fs.readFileSync(ALL_PATH, 'utf8')).payloads) previous[p.url] = p.checksum;
  } catch { /* first run */ }

  const mirror = await loadMirror();
  const icons = {};
  const avatarKeys = new Map(); // avatar url -> Promise<icon key|null>
  const ownIcons = {};
  for (const [key, file] of Object.entries(OWN_ICONS)) {
    ownIcons[key] = `data:image/png;base64,${fs.readFileSync(path.join(__dirname, '../assets', file)).toString('base64')}`;
    if (ownIcons[key].length > MAX_ICON_CHARS) throw new Error(`assets/${file} is too large for an icon`);
  }
  const iconKeyFor = (repo, mirrorEntry) => {
    const own = ownIcons[repoKey(repo.htmlUrl)];
    if (own) {
      icons[sha256(own)] = own;
      return Promise.resolve(sha256(own));
    }
    if (mirrorEntry && mirror.icons[mirrorEntry.icon_key]) {
      icons[mirrorEntry.icon_key] = mirror.icons[mirrorEntry.icon_key];
      return Promise.resolve(mirrorEntry.icon_key);
    }
    if (!avatarKeys.has(repo.ownerAvatar)) {
      avatarKeys.set(repo.ownerAvatar, avatarDataUri(repo.ownerAvatar).then((uri) => {
        if (!uri) return null;
        const key = sha256(uri);
        icons[key] = uri;
        return key;
      }));
    }
    return avatarKeys.get(repo.ownerAvatar);
  };

  const seen = new Set();
  const payloads = [];
  const ports = fs.existsSync(PORTS_PATH) ? JSON.parse(fs.readFileSync(PORTS_PATH, 'utf8')) : {};

  const firmware = fs.existsSync(FIRMWARE_PATH) ? JSON.parse(fs.readFileSync(FIRMWARE_PATH, 'utf8')) : {};
  // "10.40" -> 1040; anything else (null, unknown) -> no field
  const fwNumber = (text) => {
    const m = /^(\d+)\.(\d+)$/.exec(text || '');
    return m ? Number(m[1]) * 100 + Number(m[2]) : 0;
  };

  for (const repo of db.repos || []) {
    const rel = repo.latestRelease;
    if (!rel || seen.has(repo.fullName)) continue; // repo may be listed in several categories
    seen.add(repo.fullName);

    // ponytail: latest release only, direct .elf assets only (no .elf inside zips)
    const elfs = (rel.assets || []).filter((a) => /\.elf$/i.test(a.name));
    if (elfs.length === 0) continue;
    const mirrorEntry = mirror.byRepo.get(repoKey(repo.htmlUrl));
    const iconKey = iconKeyFor(repo, mirrorEntry);

    for (const asset of elfs) {
      let id = elfs.length > 1 ? `${slug(repo.name)}-${slug(asset.name)}` : slug(repo.name);
      if (payloads.some((p) => p.id === id)) id = `${slug(repo.owner)}-${id}`; // forks with same repo name
      // Payload Manager NG updates itself from the entry with id "pldmgr" in this catalog.
      const isSelf = repoKey(repo.htmlUrl) === SELF_REPO && /^pldmgr/i.test(asset.name);
      if (isSelf) id = 'pldmgr';

      let checksum = (asset.digest || '').replace(/^sha256:/, '') || previous[asset.downloadUrl] || null;
      if (!checksum) {
        try {
          checksum = sha256(Buffer.from(await (await get(asset.downloadUrl)).arrayBuffer()));
        } catch (e) {
          console.warn(`checksum failed: ${e.message}`);
        }
      }

      payloads.push({
        id,
        name: isSelf ? 'Payload Manager NG' : elfs.length > 1 ? `${repo.name} (${asset.name})` : repo.name,
        filename: asset.name,
        url: asset.downloadUrl,
        source: `${repo.htmlUrl}/releases`,
        source_direct: asset.downloadUrl,
        description: repo.description || '',
        last_update: (rel.publishedAt || asset.updatedAt || '').slice(0, 10),
        version: rel.tagName,
        category: categoryFor(repo, mirrorEntry),
        checksum,
        author: repo.owner,
        ...(ports[repoKey(repo.htmlUrl)] ? { port: ports[repoKey(repo.htmlUrl)].port } : {}),
        ...(Number.isInteger(repo.stars) ? { stars: repo.stars } : {}),
        ...(fwNumber(firmware[id]?.fw_min) ? { fw_min: fwNumber(firmware[id].fw_min) } : {}),
        ...(fwNumber(firmware[id]?.fw_max) ? { fw_max: fwNumber(firmware[id].fw_max) } : {}),
        icon_key: iconKey
      });
    }
  }

  for (const p of payloads) {
    p.icon_key = await p.icon_key;
    if (!p.icon_key) delete p.icon_key;
  }
  payloads.sort((a, b) => b.last_update.localeCompare(a.last_update) || a.id.localeCompare(b.id));

  writeJson(ICONS_FILE, { icons });
  writeJson('payload_all.json', { name: 'PS5 Payloads', icons_url: ICONS_FILE, payloads });

  const categories = [...new Set(payloads.map((p) => p.category))].sort();
  for (const old of fs.readdirSync(JSON_DIR)) {
    if (/^payload_.+\.json$/.test(old) && !['payload_all.json', ICONS_FILE].includes(old)) fs.unlinkSync(path.join(JSON_DIR, old));
  }
  for (const cat of categories) {
    const list = payloads.filter((p) => p.category === cat);
    writeJson(`payload_${slug(cat)}.json`, { name: `PS5 Payloads - ${cat}`, icons_url: ICONS_FILE, payloads: list });
    console.log(`  payload_${slug(cat)}.json: ${list.length}`);
  }

  console.log(`${payloads.length} payloads, ${Object.keys(icons).length} icons, ${categories.length} categories`);
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exit(1);
});
