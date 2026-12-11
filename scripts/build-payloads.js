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
 *  - package_all.json            zip assets that hold a homebrew app (a title ID folder with eboot.bin and
 *                                sce_sys/param.json, for /data/homebrew) or .elf payloads; a catalog of its
 *                                own, so a Payload Manager that only knows .elf payloads is never handed a zip
 *  - package-cache.json          what each zip asset was found to be, so a zip is looked into only once
 *  - payload_icons.json          icon catalog referenced via icons_url / icon_key
 *
 * Icons: the repo's own icon from assets/ when OWN_ICONS names one, else the original icon from
 * itsPLK/ps5-payloads-mirror when the repo is listed there, otherwise the GitHub avatar of the repo owner (as data URI).
 * Category: mirror category when listed there, otherwise mapped from repos-config category.
 * Group: readable name of the repository's list category in repos-config.json (e.g. "Fan & cooling"), on payloads and packages.
 * Checksum: GitHub asset digest (sha256); else downloaded + hashed, cached via previous payload_all.json.
 * Port: main port the payload listens on, from json/repo-ports.json (curated from the READMEs).
 * Stars: GitHub stars of the repository (from repos-database.json), for sorting.
 * Firmware: fw_min / fw_max as major*100+minor (10.40 -> 1040) from json/payload-firmware.json (per catalog id; only ranges the authors state).
 */

const fs = require('fs');
const path = require('path');
const { classify, listZip, CLASSIFY_VERSION } = require('./zip-packages');
const crypto = require('crypto');

const JSON_DIR = path.join(__dirname, '../json');
const DB_PATH = path.join(JSON_DIR, 'repos-database.json');
const ALL_PATH = path.join(JSON_DIR, 'payload_all.json');
const ICONS_FILE = 'payload_icons.json';
const PORTS_PATH = path.join(JSON_DIR, 'repo-ports.json'); // { "owner/repo": { port, protocol, ... } }
const FIRMWARE_PATH = path.join(JSON_DIR, 'payload-firmware.json'); // { "<id>": { fw_min: "4.03", fw_max: "10.40", evidence, url } }
const PACKAGES_FILE = 'package_all.json';
const PACKAGE_ICONS_FILE = 'package_icons.json';
const PACKAGE_CACHE_PATH = path.join(JSON_DIR, 'package-cache.json'); // { "<asset url>": { kind, ... } | null }
const ZIP_CONCURRENCY = 8;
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
const categoryFor = (repo, mirrorEntry) => GAME_CATEGORIES[repo.categoryId] ||
  (mirrorEntry ? mirrorEntry.category : (CATEGORY_MAP[repo.categoryId] || DEFAULT_CATEGORY));
// Readable name of a repos-config list category, for the `group` field of every catalog entry.
const GROUPS = {
  'cat-PS5_Cheat': 'Cheats', 'cat-PS5_Overlay': 'Overlays', 'cat-PS5_Remote': 'Remote control',
  'cat-ps5-webkit-autoloader': 'WebKit autoloaders', 'cat-ps5_audio_utility': 'Audio', 'cat-ps5_dns': 'DNS',
  'cat-ps5_emulator': 'Emulators', 'cat-ps5_fan': 'Fan & cooling', 'cat-ps5_file_explorer': 'File managers',
  'cat-ps5_freeshop': 'Free shops', 'cat-ps5_game_dump': 'Game dumps', 'cat-ps5_hen_loader': 'HEN loaders',
  'cat-ps5_kstuff': 'kstuff', 'cat-ps5_linux': 'Linux', 'cat-ps5_pad_utility': 'Controllers',
  'cat-ps5_pkg_tool': 'PKG tools', 'cat-ps5_saves': 'Saves', 'cat-ps5_sdk_debug': 'SDK & debugging',
  'cat-ps5_server': 'Servers', 'cat-ps5_themes-avatars': 'Themes & avatars', 'cat-ps5_utility': 'Utilities',
  'cat-ps5_video_player': 'Video players', 'cat-ps5_cloud_gaming': 'Cloud gaming', 'cat-pc-ps5-dev': 'PC dev tools',
  'cat-pc_apps': 'PC apps', 'cat-PS5_NSW2_Tool': 'Switch 2 tools', 'cat-Recomp': 'Recomp ports', 'cat-ps5_ia': 'AI',
  'cat-PPSA38500': 'GTA VI'
};
const SELF_REPO = 'corgan2222/ps5-payload-manager';
// Repositories that show their own icon (a PNG in assets/, at most 96x96) instead of the owner's avatar.
const OWN_ICONS = {
  'corgan2222/ps5-payload-manager': 'payload-manager-ng.png',
  'corgan2222/ps-export-bridge': 'ps-export-bridge.png'
};
// Release assets with an id, a name and an icon of their own: [repository, file name pattern, what differs].
// The pattern leaves the version out, so the entry keeps its id when the file name carries a new one.
// port: false = the repository's port in repo-ports.json is not this file's.
const OWN_ASSETS = [
  ['corgan2222/ps5-free-radio-fm', /^gta6-free-radio-fm\.elf$/i, {
    id: 'gta6-free-radio-fm', name: 'PS5 GTA VI Free Radio FM', icon: 'free-radio-fm.png'
  }],
  ['corgan2222/ps5-free-radio-fm', /^auto-mvfg120_custom.*\.elf$/i, {
    id: 'ps5-mvfg-custom', name: 'ps5-mvfg custom (for Free Radio FM)', icon: 'ps5-mvfg-radio.png', port: false,
    // its version is in its file name, not in the release's tag: the same file in the next release is no update
    version: /_custom_(\d+(?:\.\d+)+)\.elf$/i,
    description: 'ps5-mvfg V0.10 with its auto-launcher, the build the in-game menu of Free Radio FM needs'
  }]
];
const ownAsset = (repo, assetName) =>
  (OWN_ASSETS.find(([key, pattern]) => key === repoKey(repo.htmlUrl) && pattern.test(assetName)) || [])[2] || null;
const repoKey = (url) => String(url || '').toLowerCase().split('/').slice(3, 5).join('/');
// repos-config: "owner/repo" (lower case) -> group name; a repository missing there has no group.
const groupByRepo = new Map();
try {
  for (const r of JSON.parse(fs.readFileSync(path.join(JSON_DIR, 'repos-config.json'), 'utf8')).repos) {
    if (GROUPS[r.categoryId]) groupByRepo.set(repoKey(r.url), GROUPS[r.categoryId]);
  }
} catch { /* no config: no groups */ }
const groupField = (repo) => (groupByRepo.has(repoKey(repo.htmlUrl)) ? { group: groupByRepo.get(repoKey(repo.htmlUrl)) } : {});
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

/** Zip assets of every repository's latest release, classified (zip-packages.js); known ones from the cache. */
async function zipPackages(repos) {
  let cache = {};
  try {
    cache = JSON.parse(fs.readFileSync(PACKAGE_CACHE_PATH, 'utf8'));
  } catch { /* first run */ }
  const jobs = [];
  const seen = new Set();
  for (const repo of repos) {
    const rel = repo.latestRelease;
    if (!rel || seen.has(repo.fullName)) continue;
    seen.add(repo.fullName);
    for (const asset of rel.assets || []) if (/\.zip$/i.test(asset.name)) jobs.push({ repo, rel, asset });
  }
  const next = {};
  let looked = 0;
  const work = async (job) => {
    const url = job.asset.downloadUrl;
    const known = cache[url];
    // An app or "nothing" keeps its answer; "payloads" from an older classify() is read again.
    if (url in cache && (!known || known.kind === 'app' || known.v === CLASSIFY_VERSION)) {
      next[url] = known;
    } else {
      try {
        const entries = await listZip(url, job.asset.size);
        next[url] = entries ? classify(entries) : null;
        looked++;
      } catch (e) {
        console.warn(`zip not read (tried again next run): ${e.message}`);
        return;
      }
    }
    job.found = next[url];
  };
  for (let i = 0; i < jobs.length; i += ZIP_CONCURRENCY) await Promise.all(jobs.slice(i, i + ZIP_CONCURRENCY).map(work));
  fs.writeFileSync(PACKAGE_CACHE_PATH, JSON.stringify(Object.fromEntries(Object.entries(next).sort()), null, 1) + '\n', 'utf8');
  console.log(`${jobs.length} zip assets, ${looked} looked into, ${jobs.filter((j) => j.found).length} packages`);
  return jobs.filter((j) => j.found);
}

/* A package does not offer again what the payload catalog or another package already offers:
 *  - several ZIPs of one app (full build, update, test build): the largest is the full app;
 *  - ZIPs with payloads from a repository that releases its payloads directly, or that ships an app (then the
 *    ELFs are the app's helpers), and ZIPs of debug symbols, sources or data;
 *  - ELFs inside a ZIP that another repository releases itself (a bundled ftpsrv or klogsrv). */
function withoutDoubles(packages, payloads) {
  const repoOf = (p) => repoKey(p.source);
  const base = (file) => file.split('/').pop().toLowerCase();
  const payloadRepos = new Set(payloads.map(repoOf));
  const appRepos = new Set(packages.filter((p) => p.kind === 'app').map(repoOf));
  const elfOwners = new Map();
  for (const p of payloads) elfOwners.set(base(p.filename), (elfOwners.get(base(p.filename)) || new Set()).add(repoOf(p)));
  const biggest = new Map();
  for (const p of packages) {
    const key = `${repoOf(p)} ${p.title_id}`;
    if (p.kind === 'app' && (!biggest.has(key) || p.installed_size > biggest.get(key).installed_size)) biggest.set(key, p);
  }
  const kept = [];
  for (const p of packages) {
    if (p.kind === 'app') {
      if (biggest.get(`${repoOf(p)} ${p.title_id}`) === p) kept.push(p);
      continue;
    }
    if (payloadRepos.has(repoOf(p)) || appRepos.has(repoOf(p)) || /(symbols|source|debug|data)\.zip$/i.test(p.filename)) continue;
    const elfs = p.elfs.filter((e) => ![...(elfOwners.get(base(e)) || [])].some((r) => r !== repoOf(p)));
    if (elfs.length) kept.push({ ...p, elfs });
  }
  // The ZIP's name only tells apart packages of one repository; a single one left keeps the plain name.
  const perRepo = new Map();
  for (const p of kept) perRepo.set(repoOf(p), (perRepo.get(repoOf(p)) || 0) + 1);
  return kept.map((p) => (perRepo.get(repoOf(p)) === 1 ? { ...p, name: p.name.replace(/ \([^()]*\.zip\)$/i, '') } : p));
}

async function main() {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const previous = {};
  try {
    for (const p of JSON.parse(fs.readFileSync(ALL_PATH, 'utf8')).payloads) previous[p.url] = p.checksum;
  } catch { /* first run */ }

  const mirror = await loadMirror();
  const payloadIcons = {};
  const avatarKeys = new Map(); // avatar url -> Promise<icon key|null>
  const packageIcons = {}; // the packages' icons, in a file of their own: the payloads' file stays as small as it was
  const ownIcons = {};
  for (const [key, file] of Object.entries(OWN_ICONS)) {
    ownIcons[key] = `data:image/png;base64,${fs.readFileSync(path.join(__dirname, '../assets', file)).toString('base64')}`;
    if (ownIcons[key].length > MAX_ICON_CHARS) throw new Error(`assets/${file} is too large for an icon`);
  }
  // an asset's own icon, by file name in assets/
  const assetIconKey = (file) => {
    const uri = `data:image/png;base64,${fs.readFileSync(path.join(__dirname, '../assets', file)).toString('base64')}`;
    if (uri.length > MAX_ICON_CHARS) throw new Error(`assets/${file} is too large for an icon`);
    payloadIcons[sha256(uri)] = uri;
    return sha256(uri);
  };
  const iconKeyFor = (repo, mirrorEntry, icons = payloadIcons) => {
    const own = ownIcons[repoKey(repo.htmlUrl)];
    if (own) {
      icons[sha256(own)] = own;
      return Promise.resolve(sha256(own));
    }
    if (mirrorEntry && mirror.icons[mirrorEntry.icon_key]) {
      icons[mirrorEntry.icon_key] = mirror.icons[mirrorEntry.icon_key];
      return Promise.resolve(mirrorEntry.icon_key);
    }
    const cacheKey = (icons === payloadIcons ? 'p:' : 'k:') + repo.ownerAvatar;
    if (!avatarKeys.has(cacheKey)) {
      avatarKeys.set(cacheKey, avatarDataUri(repo.ownerAvatar).then((uri) => {
        if (!uri) return null;
        const key = sha256(uri);
        icons[key] = uri;
        return key;
      }));
    }
    return avatarKeys.get(cacheKey);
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
      const own = ownAsset(repo, asset.name);
      if (own) id = own.id;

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
        name: isSelf ? 'Payload Manager NG' : own ? own.name : elfs.length > 1 ? `${repo.name} (${asset.name})` : repo.name,
        filename: asset.name,
        url: asset.downloadUrl,
        source: `${repo.htmlUrl}/releases`,
        source_direct: asset.downloadUrl,
        description: (own && own.description) || repo.description || '',
        last_update: (rel.publishedAt || asset.updatedAt || '').slice(0, 10),
        version: (own && own.version && (own.version.exec(asset.name) || [])[1] && `v${own.version.exec(asset.name)[1]}`) || rel.tagName,
        category: categoryFor(repo, mirrorEntry),
        ...groupField(repo),
        checksum,
        author: repo.owner,
        ...(ports[repoKey(repo.htmlUrl)] && !(own && own.port === false) ? { port: ports[repoKey(repo.htmlUrl)].port } : {}),
        ...(Number.isInteger(repo.stars) ? { stars: repo.stars } : {}),
        ...(fwNumber(firmware[id]?.fw_min) ? { fw_min: fwNumber(firmware[id].fw_min) } : {}),
        ...(fwNumber(firmware[id]?.fw_max) ? { fw_max: fwNumber(firmware[id].fw_max) } : {}),
        icon_key: own && own.icon ? assetIconKey(own.icon) : iconKey
      });
    }
  }

  // Zip packages, with the same category, icon and port rules as the payloads.
  const packages = [];
  const found = await zipPackages(db.repos || []);
  for (const { repo, rel, asset, found: what } of found) {
    // A build of a PC program by its name; its payloads are for sending, not for the PS5 catalog.
    if (what.kind === 'payloads' && /(windows|macos|[-_.]mac[-_.]|linux)/i.test(asset.name)) continue;
    const many = found.filter((j) => j.repo.fullName === repo.fullName).length > 1;
    let id = many ? `${slug(repo.name)}-${slug(asset.name.replace(/\.zip$/i, ''))}` : slug(repo.name);
    if (packages.some((p) => p.id === id)) id = `${slug(repo.owner)}-${id}`;
    const mirrorEntry = mirror.byRepo.get(repoKey(repo.htmlUrl));
    packages.push({
      id,
      name: many ? `${repo.name} (${asset.name})` : repo.name,
      kind: what.kind, // "app": copy the title ID folder to /data/homebrew; "payloads": .elf files inside
      ...(what.title_id ? { title_id: what.title_id } : {}),
      filename: asset.name,
      url: asset.downloadUrl,
      size: asset.size,
      installed_size: what.installed_size,
      ...(what.elfs.length ? { elfs: what.elfs } : {}),
      source: `${repo.htmlUrl}/releases`,
      description: repo.description || '',
      last_update: (rel.publishedAt || asset.updatedAt || '').slice(0, 10),
      version: rel.tagName,
      category: categoryFor(repo, mirrorEntry),
      ...groupField(repo),
      sha256: (asset.digest || '').replace(/^sha256:/, '') || null, // not hashed here: packages are large
      author: repo.owner,
      ...(ports[repoKey(repo.htmlUrl)] ? { port: ports[repoKey(repo.htmlUrl)].port } : {}),
      ...(Number.isInteger(repo.stars) ? { stars: repo.stars } : {}),
      icon_key: iconKeyFor(repo, mirrorEntry, packageIcons)
    });
  }

  for (const p of payloads.concat(packages)) {
    p.icon_key = await p.icon_key;
    if (!p.icon_key) delete p.icon_key;
  }
  packages.splice(0, packages.length, ...withoutDoubles(packages, payloads));
  packages.sort((a, b) => b.last_update.localeCompare(a.last_update) || a.id.localeCompare(b.id));
  payloads.sort((a, b) => b.last_update.localeCompare(a.last_update) || a.id.localeCompare(b.id));

  writeJson(ICONS_FILE, { icons: payloadIcons });
  writeJson(PACKAGE_ICONS_FILE, { icons: packageIcons });
  writeJson('payload_all.json', { name: 'PS5 Payloads', icons_url: ICONS_FILE, payloads });
  writeJson(PACKAGES_FILE, { name: 'PS5 Packages', icons_url: PACKAGE_ICONS_FILE, packages });

  const categories = [...new Set(payloads.map((p) => p.category))].sort();
  for (const old of fs.readdirSync(JSON_DIR)) {
    if (/^payload_.+\.json$/.test(old) && !['payload_all.json', ICONS_FILE].includes(old)) fs.unlinkSync(path.join(JSON_DIR, old));
  }
  for (const cat of categories) {
    const list = payloads.filter((p) => p.category === cat);
    writeJson(`payload_${slug(cat)}.json`, { name: `PS5 Payloads - ${cat}`, icons_url: ICONS_FILE, payloads: list });
    console.log(`  payload_${slug(cat)}.json: ${list.length}`);
  }

  console.log(`${payloads.length} payloads, ${packages.length} packages, ${Object.keys(payloadIcons).length} icons, ${categories.length} categories`);
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exit(1);
});
