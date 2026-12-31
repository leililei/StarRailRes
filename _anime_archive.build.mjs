#!/usr/bin/env node
// Builds the three-level resource manifest for GitHub Pages:
//   _anime_archive.manifest.json                    metadata
//   _anime_archive/<category>/_index.json           shard summaries
//   <category>/<encodeURIComponent(id)>.json        item details
//
// Usage:
//   node _anime_archive.build.mjs          # write/update metadata, shards and item files
//   node _anime_archive.build.mjs --check  # exit 1 if generated files are stale; write nothing
//
// Data sources (all inside this repository):
//   index_min/<language>/characters.json   character basic info, one file per language
//   index_min/<language>/light_cones.json  light cone basic info, one file per language
//   icon/character/<id>.png                character icon (thumbnail)
//   image/character_portrait/<id>.png      character portrait (main image)
//   icon/light_cone/<id>.png               light cone icon (thumbnail)
//   image/light_cone_portrait/<id>.png     light cone portrait (main image)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.dirname(fileURLToPath(import.meta.url));
const checkOnly = process.argv.includes('--check');

const SCHEMA_VERSION = 1;
const GAME_ID = 'honkai-star-rail';
const GAME_NAME_I18N = { 'zh-CN': '崩坏：星穹铁道', 'en-US': 'Honkai: Star Rail' };
// index_min is the published index folder declared by info.json; index_new holds
// the same content pretty-printed.
const INDEX_DIR = 'index_min';
const SHARD_DIR = '_anime_archive';
const MANIFEST_REL = '_anime_archive.manifest.json';
const shardRel = (category) => `${SHARD_DIR}/${category}/_index.json`;
const itemRel = (category, id) => `${SHARD_DIR}/${category}/${id}.json`;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// <language directory> -> BCP 47 locale tag. New directories are picked up
// automatically; an unknown directory is used as its own key.
// The tags follow the text actually shipped in index_min/<dir>/, not the
// directory name: the pt folder is Brazilian Portuguese (tela, usuário, você;
// no ecrã/utilizador) and the es folder is Latin American Spanish (no vosotros
// or coger; frijol, computadora, celular), so both are tagged accordingly.
const LOCALE_BY_DIR = {
  cn: 'zh-CN', cht: 'zh-TW', de: 'de-DE', en: 'en-US', es: 'es-419', fr: 'fr-FR',
  id: 'id-ID', jp: 'ja-JP', kr: 'ko-KR', pt: 'pt-BR', ru: 'ru-RU', th: 'th-TH',
  vi: 'vi-VN',
};

// Each shard is one resource category backed by an index file that carries both a
// main image and a smaller thumbnail for every entry.
const SHARDS = [
  {
    category: 'character',
    category_name_i18n: { 'zh-CN': '角色', 'en-US': 'Character' },
    index_file: 'characters.json',
    main_field: 'portrait',
    thumbnail_field: 'icon',
  },
  {
    category: 'light_cone',
    category_name_i18n: { 'zh-CN': '光锥', 'en-US': 'Light Cone' },
    index_file: 'light_cones.json',
    main_field: 'portrait',
    thumbnail_field: 'icon',
  },
];

function readRepoJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));
}
function readLanguages() {
  const dir = path.join(repoRoot, INDEX_DIR);
  const dirs = fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));
  if (dirs.length === 0) throw new Error(`No language directories in ${INDEX_DIR}/`);
  const seen = new Set();
  return dirs.map((name) => {
    const locale = LOCALE_BY_DIR[name] || name;
    if (seen.has(locale)) throw new Error('Duplicate locale from index directories: ' + locale);
    seen.add(locale);
    return { name, locale };
  });
}
function readPngSize(relativePath) {
  const buffer = fs.readFileSync(path.join(repoRoot, relativePath));
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE))
    throw new Error('Not a PNG: ' + relativePath);
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!width || !height) throw new Error('Invalid PNG size: ' + relativePath);
  return { width, height };
}
// Ids are numeric strings; order them numerically when both sides are numeric so
// that 1002 sorts before 10010, and fall back to a stable text order otherwise.
function compareIds(a, b) {
  const an = /^\d+$/.test(a);
  const bn = /^\d+$/.test(b);
  if (an && bn) return Number(BigInt(a) - BigInt(b));
  if (an !== bn) return an ? -1 : 1;
  return a.localeCompare(b, 'en');
}

function buildShard(def, languages) {
  const primary = readRepoJson(`${INDEX_DIR}/${languages[0].name}/${def.index_file}`);
  const ids = Object.keys(primary).sort(compareIds);
  if (ids.length === 0) throw new Error(`No entries in ${def.index_file}`);

  const perLanguage = languages.map(({ name, locale }) => {
    const data = readRepoJson(`${INDEX_DIR}/${name}/${def.index_file}`);
    const missing = ids.filter((id) => !(id in data));
    if (missing.length)
      throw new Error(`${def.category}: ${name}/${def.index_file} is missing ${missing.length} ids, e.g. ${missing.slice(0, 3).join(', ')}`);
    return { locale, data };
  });

  const details = ids.map((id) => {
    const entry = primary[id];
    if (entry.id !== undefined && String(entry.id) !== id)
      throw new Error(`${def.category}: ${def.index_file} key ${id} does not match its id ${entry.id}`);

    const nameI18n = {};
    for (const { locale, data } of perLanguage) {
      const value = data[id] && data[id].name;
      if (typeof value !== 'string' || value.trim() === '')
        throw new Error(`${def.category}: ${id} has no name in ${locale}`);
      nameI18n[locale] = value;
    }

    const uri = entry[def.main_field];
    const thumbnailUri = entry[def.thumbnail_field];
    if (typeof uri !== 'string' || typeof thumbnailUri !== 'string')
      throw new Error(`${def.category}: ${id} has no ${def.main_field}/${def.thumbnail_field} image`);
    readPngSize(uri);
    readPngSize(thumbnailUri);

    return {
      schema_version: SCHEMA_VERSION,
      game_id: GAME_ID,
      category: def.category,
      id,
      links: [],
      name_i18n: nameI18n,
      asset: { type: 'image', uri, thumbnail_uri: thumbnailUri },
      attributes: {},
    };
  });

  const seen = new Set();
  for (const item of details) {
    if (seen.has(item.id)) throw new Error(`${def.category}: duplicate id ${item.id}`);
    seen.add(item.id);
  }

  const items = details.map((item) => ({
    id: item.id,
    category: def.category,
    name_i18n: item.name_i18n,
    thumbnail_uri: item.asset.thumbnail_uri,
    attributes: item.attributes,
  }));
  const shard = {
    schema_version: SCHEMA_VERSION,
    game_id: GAME_ID,
    category: def.category,
    category_name_i18n: def.category_name_i18n,
    items,
  };
  return { def, shard, details };
}

function stableJson(value) {
  return JSON.stringify(value, null, 2) + '\n';
}

function listJsonFiles(relativeDir) {
  const dir = path.join(repoRoot, relativeDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json') && entry.name !== '_index.json')
    .map((entry) => `${relativeDir}/${entry.name}`);
}

const languages = readLanguages();
const locales = languages.map((entry) => entry.locale);
const shards = SHARDS.map((def) => buildShard(def, languages));

const contentTargets = [];
const expectedItemFiles = new Set();
for (const { def, shard, details } of shards) {
  contentTargets.push({ rel: shardRel(def.category), text: stableJson(shard) });
  for (const detail of details) {
    const rel = itemRel(def.category, detail.id);
    expectedItemFiles.add(rel);
    contentTargets.push({ rel, text: stableJson(detail) });
  }
}

// Keep updated_at from the previous run when nothing else changed, so that an
// unchanged repository produces a byte-identical metadata file.
const manifestAbs = path.join(repoRoot, MANIFEST_REL);
const oldManifestText = fs.existsSync(manifestAbs) ? fs.readFileSync(manifestAbs, 'utf8') : '';
let oldManifest = null;
try { oldManifest = oldManifestText ? JSON.parse(oldManifestText) : null; } catch { oldManifest = null; }

const shardEntries = shards.map(({ def, shard }) => ({
  category: def.category,
  category_name_i18n: def.category_name_i18n,
}));
const manifestWithoutTime = {
  schema_version: SCHEMA_VERSION,
  game_id: GAME_ID,
  game_name_i18n: GAME_NAME_I18N,
  locales,
  base_uri: './',
  shards: shardEntries,
};
const oldWithoutTime = oldManifest ? (({ updated_at, ...rest }) => rest)(oldManifest) : null;
const staleItemFiles = [];
for (const { def } of shards) {
  for (const rel of listJsonFiles(`${SHARD_DIR}/${def.category}`)) {
    if (!expectedItemFiles.has(rel)) staleItemFiles.push(rel);
  }
}
const contentUnchanged = staleItemFiles.length === 0 && contentTargets.every(({ rel, text }) =>
  fs.existsSync(path.join(repoRoot, rel)) &&
  fs.readFileSync(path.join(repoRoot, rel), 'utf8') === text);
const unchangedSinceLastRun = Boolean(oldManifest && oldManifest.updated_at) &&
  JSON.stringify(oldWithoutTime) === JSON.stringify(manifestWithoutTime) &&
  oldManifestText.trimEnd() === stableJson(oldManifest).trimEnd() &&
  contentUnchanged;
const updatedAt = unchangedSinceLastRun
  ? oldManifest.updated_at
  : (process.env.SOURCE_DATE_EPOCH
      ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000).toISOString()
      : new Date().toISOString());
const targets = [
  ...contentTargets,
  {
    rel: MANIFEST_REL,
    text: stableJson({
      schema_version: SCHEMA_VERSION,
      game_id: GAME_ID,
      game_name_i18n: GAME_NAME_I18N,
      locales,
      base_uri: './',
      updated_at: updatedAt,
      shards: shardEntries,
    }),
  },
];

if (checkOnly) {
  const stale = targets.filter(({ rel, text }) => {
    const abs = path.join(repoRoot, rel);
    return !fs.existsSync(abs) || fs.readFileSync(abs, 'utf8') !== text;
  });
  const staleReasons = stale.map(({ rel }) => rel).concat(staleItemFiles.map((rel) => `${rel}（旧条目）`));
  if (staleReasons.length) {
    console.error('Stale generated files: ' + staleReasons.slice(0, 20).join(', ') + (staleReasons.length > 20 ? `, … ${staleReasons.length} total` : ''));
    process.exit(1);
  }
  const summary = shards.map(({ def, shard }) => `${def.category} ${shard.items.length}`).join(', ');
  console.log(`OK: ${MANIFEST_REL}, ${shards.length} shards and ${expectedItemFiles.size} item files are up to date (${summary}; ${languages.length} locales).`);
  process.exit(0);
}

let wrote = 0;
for (const { rel, text } of targets) {
  const abs = path.join(repoRoot, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (!fs.existsSync(abs) || fs.readFileSync(abs, 'utf8') !== text) {
    fs.writeFileSync(abs, text, 'utf8');
    wrote += 1;
  }
}
for (const rel of staleItemFiles) {
  fs.unlinkSync(path.join(repoRoot, rel));
}
const summary = shards.map(({ def, shard }) => `${def.category} ${shard.items.length}`).join(', ');
console.log(`wrote ${wrote} files (${contentTargets.length - shards.length} items, ${shards.length} shards, 1 metadata); ${summary}; ${languages.length} locales; removed ${staleItemFiles.length} stale item files; metadata updated_at=${updatedAt}`);
