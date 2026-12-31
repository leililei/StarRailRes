#!/usr/bin/env node
// Builds the three-level resource manifest described by anime-archive's
// Manifest spec v1 (metadata -> shard -> item):
//   _anime_archive.manifest.json                              metadata
//   _anime_archive/<category>/_index.json                     shard summaries
//   _anime_archive/<category>/<encodeURIComponent(id)>.json   item details
//
// Usage:
//   node _anime_archive.build.mjs          write/update all generated files
//   node _anime_archive.build.mjs --check  exit 1 if any generated file is stale, without writing
//
// Data sources (all inside this repository):
//   index_min/<language>/characters.json    character basic info, one file per language
//   index_min/<language>/light_cones.json   light cone basic info, one file per language
//   icon/character/<id>.png                 character thumbnail
//   image/character_portrait/<id>.png       character main image
//   icon/light_cone/<id>.png                light cone thumbnail
//   image/light_cone_portrait/<id>.png      light cone main image
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.dirname(fileURLToPath(import.meta.url));

const INDEX_DIR = 'index_min';
const SHARD_DIR = '_anime_archive';
const MANIFEST_REL = '_anime_archive.manifest.json';
const BASE_URI = './';
const ITEM_ID_RE = /^[A-Za-z0-9_.@~-]+$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const GAME_NAME_I18N = {
  'zh-CN': '崩坏：星穹铁道',
  'en-US': 'Honkai: Star Rail',
};

// index_min/<directory> -> BCP 47 locale. New directories are picked up
// automatically; an unknown directory must itself be a valid locale tag.
// The tags follow the text shipped in each directory rather than the directory
// name: pt is Brazilian Portuguese and es is Latin American Spanish.
const LOCALE_BY_DIR = {
  cn: 'zh-CN',
  cht: 'zh-TW',
  de: 'de-DE',
  en: 'en-US',
  es: 'es-419',
  fr: 'fr-FR',
  id: 'id-ID',
  jp: 'ja-JP',
  kr: 'ko-KR',
  pt: 'pt-BR',
  ru: 'ru-RU',
  th: 'th-TH',
  vi: 'vi-VN',
};

// One shard per resource category. Each index file carries both a main image
// and a smaller thumbnail for every entry.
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

const shardRel = (category) => `${SHARD_DIR}/${category}/_index.json`;
const itemRel = (category, id) => `${SHARD_DIR}/${category}/${encodeURIComponent(id)}.json`;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRepoJson(relativePath) {
  const absolutePath = path.join(repoRoot, relativePath);
  let text;
  try {
    text = fs.readFileSync(absolutePath, 'utf8');
  } catch (error) {
    throw new Error(`Cannot read ${relativePath}: ${error.message}`);
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`Invalid JSON in ${relativePath}: ${error.message}`);
  }
}

function canonicalLocale(tag, directoryName) {
  try {
    const [canonical] = Intl.getCanonicalLocales(tag);
    if (canonical) return canonical;
  } catch {
    // Fall through to the error below.
  }
  throw new Error(`Invalid BCP 47 locale "${tag}" for ${INDEX_DIR}/${directoryName}/`);
}

function readLanguages() {
  const dir = path.join(repoRoot, INDEX_DIR);
  const directories = fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  if (directories.length === 0) throw new Error(`No language directories in ${INDEX_DIR}/`);

  const seen = new Set();
  return directories.map((name) => {
    const locale = canonicalLocale(LOCALE_BY_DIR[name] ?? name, name);
    if (seen.has(locale)) throw new Error(`Duplicate locale "${locale}" from ${INDEX_DIR}/ language directories`);
    seen.add(locale);
    return { name, locale };
  });
}

// Read the PNG header to make sure every referenced image exists, is a PNG,
// and declares a usable size.
function validatePng(relativePath) {
  let buffer;
  try {
    buffer = fs.readFileSync(path.join(repoRoot, relativePath));
  } catch (error) {
    throw new Error(`Cannot read image ${relativePath}: ${error.message}`);
  }
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`Not a PNG: ${relativePath}`);
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!width || !height) throw new Error(`Invalid PNG size: ${relativePath}`);
}

// Numeric ids sort numerically (so 1002 precedes 10010); other ids sort by code
// point, after the numeric ids, so output never depends on source key order.
function compareIds(a, b) {
  const aNumeric = /^\d+$/.test(a);
  const bNumeric = /^\d+$/.test(b);
  if (aNumeric && bNumeric) {
    const difference = BigInt(a) - BigInt(b);
    if (difference !== 0n) return difference < 0n ? -1 : 1;
  } else if (aNumeric !== bNumeric) {
    return aNumeric ? -1 : 1;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function buildShard(def, languages) {
  const primary = readRepoJson(`${INDEX_DIR}/${languages[0].name}/${def.index_file}`);
  if (!isPlainObject(primary)) {
    throw new Error(`${def.category}: ${languages[0].name}/${def.index_file} must be a JSON object`);
  }
  const ids = Object.keys(primary).sort(compareIds);
  if (ids.length === 0) throw new Error(`${def.category}: no entries in ${def.index_file}`);

  const localized = languages.map(({ name, locale }) => {
    const data = readRepoJson(`${INDEX_DIR}/${name}/${def.index_file}`);
    if (!isPlainObject(data)) {
      throw new Error(`${def.category}: ${name}/${def.index_file} must be a JSON object`);
    }
    const missing = ids.filter((id) => !Object.hasOwn(data, id));
    if (missing.length > 0) {
      throw new Error(
        `${def.category}: ${name}/${def.index_file} is missing ${missing.length} ids, e.g. ${missing.slice(0, 3).join(', ')}`,
      );
    }
    return { locale, data };
  });

  const details = ids.map((id) => {
    if (!ITEM_ID_RE.test(id)) {
      throw new Error(`${def.category}: unsupported item id ${JSON.stringify(id)}`);
    }
    const entry = primary[id];
    if (!isPlainObject(entry)) throw new Error(`${def.category}: entry ${id} must be a JSON object`);
    if (entry.id !== undefined && String(entry.id) !== id) {
      throw new Error(`${def.category}: ${def.index_file} key ${id} does not match its id ${entry.id}`);
    }

    const nameI18n = {};
    for (const { locale, data } of localized) {
      const name = data[id]?.name;
      if (typeof name !== 'string' || name.trim() === '') {
        throw new Error(`${def.category}: ${id} has no name in ${locale}`);
      }
      nameI18n[locale] = name;
    }

    const uri = entry[def.main_field];
    const thumbnailUri = entry[def.thumbnail_field];
    if (typeof uri !== 'string' || uri.trim() === '') {
      throw new Error(`${def.category}: ${id} has no ${def.main_field} image`);
    }
    if (typeof thumbnailUri !== 'string' || thumbnailUri.trim() === '') {
      throw new Error(`${def.category}: ${id} has no ${def.thumbnail_field} image`);
    }
    validatePng(uri);
    validatePng(thumbnailUri);

    return {
      id,
      links: [],
      name_i18n: nameI18n,
      asset: [{ type: 'image', uri, thumbnail_uri: thumbnailUri }],
      attributes: {},
    };
  });

  const items = details.map(({ id, name_i18n, asset, attributes }) => ({
    id,
    category: def.category,
    name_i18n,
    thumbnail_uri: asset[0].thumbnail_uri,
    attributes,
  }));
  const shard = {
    category: def.category,
    category_name_i18n: def.category_name_i18n,
    items,
  };
  return { def, shard, details };
}

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function listJsonFiles(relativeDir) {
  const dir = path.join(repoRoot, relativeDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json') && entry.name !== '_index.json')
    .map((entry) => `${relativeDir}/${entry.name}`)
    .sort();
}

function formatSummary(shards, languages) {
  const counts = shards.map(({ def, shard }) => `${def.category} ${shard.items.length}`).join(', ');
  return `${counts}; ${languages.length} locales`;
}

function main() {
  const args = process.argv.slice(2);
  for (const arg of args) {
    if (arg !== '--check' && arg !== '--help' && arg !== '-h') {
      throw new Error(`Unknown option: ${arg}\nUsage: node _anime_archive.build.mjs [--check]`);
    }
  }
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage: node _anime_archive.build.mjs [--check]\n\n--check  report stale generated files without writing anything.');
    return;
  }
  const checkOnly = args.includes('--check');

  const languages = readLanguages();
  const locales = languages.map(({ locale }) => locale);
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

  const manifest = {
    game_name_i18n: GAME_NAME_I18N,
    locales,
    base_uri: BASE_URI,
    shards: shards.map(({ def }) => ({
      category: def.category,
      category_name_i18n: def.category_name_i18n,
    })),
  };
  const targets = [
    ...contentTargets,
    { rel: MANIFEST_REL, text: stableJson(manifest) },
  ];

  const staleItemFiles = [];
  for (const { def } of shards) {
    for (const rel of listJsonFiles(`${SHARD_DIR}/${def.category}`)) {
      if (!expectedItemFiles.has(rel)) staleItemFiles.push(rel);
    }
  }
  staleItemFiles.sort();

  if (checkOnly) {
    const staleTargets = targets.filter(({ rel, text }) => {
      const absolutePath = path.join(repoRoot, rel);
      return !fs.existsSync(absolutePath) || fs.readFileSync(absolutePath, 'utf8') !== text;
    });
    const staleReasons = staleTargets.map(({ rel }) => rel)
      .concat(staleItemFiles.map((rel) => `${rel} (stale item)`));
    if (staleReasons.length > 0) {
      const shown = staleReasons.slice(0, 20).join(', ');
      const rest = staleReasons.length > 20 ? `, ... ${staleReasons.length} total` : '';
      console.error(`Stale generated files: ${shown}${rest}`);
      process.exitCode = 1;
      return;
    }
    console.log(
      `OK: ${MANIFEST_REL}, ${shards.length} shards and ${expectedItemFiles.size} item files are up to date (${formatSummary(shards, languages)}).`,
    );
    return;
  }

  let wrote = 0;
  for (const { rel, text } of targets) {
    const absolutePath = path.join(repoRoot, rel);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    if (!fs.existsSync(absolutePath) || fs.readFileSync(absolutePath, 'utf8') !== text) {
      fs.writeFileSync(absolutePath, text, 'utf8');
      wrote += 1;
    }
  }
  for (const rel of staleItemFiles) {
    fs.unlinkSync(path.join(repoRoot, rel));
  }

  const itemCount = expectedItemFiles.size;
  console.log(
    `wrote ${wrote} files (${itemCount} items, ${shards.length} shards, 1 metadata); `
    + `${formatSummary(shards, languages)}; removed ${staleItemFiles.length} stale item files`,
  );
}

main();
