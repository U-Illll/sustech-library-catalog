#!/usr/bin/env node
// Idempotently merge endpoint-notes inbox files into the canonical catalog and
// regenerate docs/ENDPOINT_NOTES.md.
//
// Dedupe rules:
//   1. `id` is the stable primary key. Re-merging the same seed is a no-op.
//   2. (service + method + origin + path) is the secondary endpoint key; a
//      candidate with the same endpoint key but a different id is skipped so
//      repeated discoveries of the same API do not create duplicates.
//   3. existingRefs are deduped by id as well.
import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NOTES_DIR = join(ROOT, "data", "endpoint-notes");
const CATALOG_FILE = join(NOTES_DIR, "endpoints.json");
const INBOX_DIR = join(NOTES_DIR, "inbox");
const DOC_FILE = join(ROOT, "docs", "ENDPOINT_NOTES.md");

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw error;
  }
}

function endpointKey(entry) {
  return [entry.service ?? "", entry.method ?? "", entry.origin ?? "", entry.path ?? ""].join("|");
}

function canonical(value) {
  return JSON.stringify(value);
}

async function loadSeedFiles() {
  const files = [];
  let names = [];
  try {
    names = (await readdir(INBOX_DIR)).filter((name) => name.endsWith(".json")).sort();
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  for (const name of names) files.push(join(INBOX_DIR, name));
  return files;
}

function renderMarkdown(catalog) {
  const lines = [];
  lines.push("# Endpoint notes (2026-12-21 session)");
  lines.push("");
  lines.push("This catalog records endpoints discovered or used while completing the");
  lines.push("2026 fall TIS teaching evaluation and the ehall 书院教育 (syjy) course");
  lines.push("registration / assignment upload flows. It is generated from");
  lines.push("`data/endpoint-notes/endpoints.json`; edit the inbox seed and re-run");
  lines.push("`node scripts/merge-endpoint-notes.mjs` (idempotent, deduped by id and");
  lines.push("service+method+origin+path).");
  lines.push("");
  const services = [...new Set(catalog.entries.map((entry) => entry.service))].sort();
  for (const service of services) {
    lines.push(`## ${service}`);
    lines.push("");
    for (const entry of catalog.entries.filter((item) => item.service === service)) {
      lines.push(`### \`${entry.id}\` — ${entry.title}`);
      lines.push("");
      lines.push(`- Endpoint: \`${entry.method} ${entry.origin}${entry.path}\``);
      lines.push(`- Auth: ${entry.auth}`);
      lines.push(`- Purpose: ${entry.purpose}`);
      if (entry.request) lines.push(`- Request: \`${entry.request}\``);
      if (entry.response) lines.push(`- Response: \`${entry.response}\``);
      const fieldNames = Object.keys(entry.fields ?? {});
      if (fieldNames.length > 0) {
        lines.push("- Fields:");
        for (const name of fieldNames) lines.push(`  - \`${name}\`: ${entry.fields[name]}`);
      }
      if (Array.isArray(entry.notes) && entry.notes.length > 0) {
        lines.push("- Notes:");
        for (const note of entry.notes) lines.push(`  - ${note}`);
      }
      lines.push("");
    }
  }
  if (Array.isArray(catalog.existingRefs) && catalog.existingRefs.length > 0) {
    lines.push("## Existing endpoints — referenced, not re-added");
    lines.push("");
    lines.push("These endpoints were already implemented in the repository before");
    lines.push("this session. They are intentionally not duplicated in the catalog.");
    lines.push("");
    lines.push("| id | existing owner | note |");
    lines.push("| --- | --- | --- |");
    for (const ref of catalog.existingRefs) {
      lines.push(`| \`${ref.id}\` | \`${ref.owner}\` | ${ref.note} |`);
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

async function main() {
  const catalog = await readJson(CATALOG_FILE, { schemaVersion: 1, entries: [], existingRefs: [] });
  const entries = Array.isArray(catalog.entries) ? catalog.entries : [];
  const existingRefs = Array.isArray(catalog.existingRefs) ? catalog.existingRefs : [];

  const byId = new Map();
  const byEndpoint = new Map();
  let duplicatesSkipped = 0;
  for (const entry of entries) {
    if (!entry.id) throw new Error("catalog entry is missing id");
    if (byId.has(entry.id)) { duplicatesSkipped += 1; continue; }
    const key = endpointKey(entry);
    if (byEndpoint.has(key)) { duplicatesSkipped += 1; continue; }
    byId.set(entry.id, entry);
    byEndpoint.set(key, entry.id);
  }

  let added = 0;
  let updated = 0;
  const seeds = [];
  for (const file of await loadSeedFiles()) {
    const seed = await readJson(file, { entries: [], existingRefs: [] });
    seeds.push(seed);
    for (const entry of Array.isArray(seed.entries) ? seed.entries : []) {
      if (!entry.id) throw new Error(`seed entry is missing id in ${file}`);
      const key = endpointKey(entry);
      const existingForEndpoint = byEndpoint.get(key);
      if (existingForEndpoint && existingForEndpoint !== entry.id) {
        duplicatesSkipped += 1;
        continue;
      }
      const previous = byId.get(entry.id);
      if (previous && canonical(previous) === canonical(entry)) continue;
      if (previous) updated += 1; else added += 1;
      byId.set(entry.id, entry);
      byEndpoint.set(key, entry.id);
    }
  }

  const refById = new Map();
  for (const ref of [...existingRefs, ...seeds.flatMap((seed) => seed.existingRefs ?? [])]) {
    if (ref?.id && !refById.has(ref.id)) refById.set(ref.id, ref);
  }

  const merged = {
    schemaVersion: 1,
    entries: [...byId.values()].sort((a, b) => `${a.service}|${a.id}`.localeCompare(`${b.service}|${b.id}`)),
    existingRefs: [...refById.values()].sort((a, b) => a.id.localeCompare(b.id)),
  };
  const before = canonical(catalog);
  const after = canonical(merged);
  const changed = before !== after || duplicatesSkipped > 0;
  if (before !== after) {
    await mkdir(NOTES_DIR, { recursive: true });
    await writeFile(CATALOG_FILE, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
  }
  const doc = renderMarkdown(merged);
  let docChanged = true;
  try { docChanged = (await readFile(DOC_FILE, "utf8")) !== doc; } catch {}
  if (docChanged) {
    await mkdir(dirname(DOC_FILE), { recursive: true });
    await writeFile(DOC_FILE, doc, "utf8");
  }
  console.log(JSON.stringify({
    entries: merged.entries.length,
    existingRefs: merged.existingRefs.length,
    added,
    updated,
    duplicatesSkipped,
    changed: before !== after,
    docChanged,
  }));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
