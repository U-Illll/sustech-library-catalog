import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { CliError } from "../core/errors.js";

/**
 * Offline SUSTech library catalog (the `data/library-catalog` release v1
 * layout) — keyword search via TF-IDF, semantic neighbours via int8 vectors,
 * precomputed semantic links, clusters, shelves, subjects and book-label data.
 *
 * Data layout (all binary arrays little-endian, no headers):
 *   cards.jsonl.gz, tfidf/{vocab.json,idf.f32.bin,indptr.bin,indices.bin,data.f32.bin},
 *   embeddings_int8.bin + embeddings_scale.f32.bin,
 *   knn_{indptr,i32.bin,indices.i32.bin,sims.u8.bin},
 *   clusters.i32.bin + clusters.json, shelves.json, subjects.json,
 *   labels.db (SQLite label(mms,seq,lib,sub,shelf,call)), manifest.json.
 */

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(MODULE_DIR, "..", "..");
const CJK = /[\u4e00-\u9fff]/u;
const LATIN = /[a-z0-9][a-z0-9_.\-]*/g;
const SEARCH_LIMIT_DEFAULT = 10;

export interface LocalCatalogCard {
  mms: string;
  title?: string;
  creator?: string;
  publisher?: string;
  year?: string;
  language?: string;
  type?: string;
  hc?: number;
  loc?: string;
  src?: string;
  cn?: string;
  cls?: string;
  cls2?: string;
}

export interface LocalCatalogLabelEntry {
  seq: number;
  lib: string;
  sub: string;
  shelf: string;
  call: string;
}

export interface LocalCatalogLabelSummary {
  location: string;
  callNumber: string;
  entries: LocalCatalogLabelEntry[];
}

export interface LocalCatalogHit {
  rank: number;
  score: number;
  mms: string;
  title: string;
  creator: string;
  publisher: string;
  year: string;
  language: string;
  type: string;
  cls: string;
  cn: string;
  location: string;
  callNumber: string;
  docId: string;
  detailUrl: string;
}

export interface LocalCatalogSearchResult {
  query: string;
  mode: "keyword-tfidf";
  total: number;
  items: LocalCatalogHit[];
}

export interface LocalCatalogCluster {
  id: number;
  size: number;
  keywords: string[];
  exemplars: string[];
  top_subjects: unknown[];
}

export interface LocalCatalogBookDetail extends LocalCatalogHit {
  publisher: string;
  labels: LocalCatalogLabelEntry[];
  cluster: LocalCatalogCluster | undefined;
}

export interface LocalCatalogStats {
  dataDir: string;
  name?: string;
  version?: string;
  generatedAt?: string;
  source?: string;
  stats: Record<string, unknown>;
}

export function resolveLibraryCatalogDataDir(explicit?: string): string {
  const candidates = [
    explicit,
    process.env.SUSTECH_LIBRARY_CATALOG_DIR,
    process.env.LIB_CATALOG_DATA,
    join(PACKAGE_ROOT, "data", "library-catalog"),
    join(process.env.HOME ?? "", "go", "lib-catalog-release", "v1"),
    join(process.env.HOME ?? "", "go", "lib-catalog-data"),
  ].filter((value): value is string => Boolean(value && value.trim()));
  for (const candidate of candidates) {
    const dir = resolve(candidate);
    if (existsSync(join(dir, "manifest.json")) && existsSync(join(dir, "cards.jsonl.gz"))) return dir;
  }
  throw new CliError(
    "Offline library catalog data was not found. Pass --data DIR or set SUSTECH_LIBRARY_CATALOG_DIR.",
    "LIBRARY_CATALOG_DATA_NOT_FOUND",
    1,
    { candidates },
  );
}

export function tokenize(query: string): string[] {
  const out: string[] = [];
  const low = query.toLowerCase();
  let last = 0;
  let match: RegExpExecArray | null;
  LATIN.lastIndex = 0;
  while ((match = LATIN.exec(low)) !== null) {
    cjkBigrams(low.slice(last, match.index), out);
    out.push(match[0]);
    last = match.index + match[0].length;
  }
  cjkBigrams(low.slice(last), out);
  return out;
}

function cjkBigrams(text: string, out: string[]): void {
  let seg = "";
  for (const ch of text) {
    if (CJK.test(ch)) seg += ch;
    else {
      if (seg) pushBigrams(seg, out);
      seg = "";
    }
  }
  if (seg) pushBigrams(seg, out);
}

function pushBigrams(seg: string, out: string[]): void {
  if (seg.length >= 2) {
    for (let i = 0; i < seg.length - 1; i += 1) out.push(seg.slice(i, i + 2));
  } else if (seg.length === 1) {
    out.push(seg);
  }
}

export class LocalCatalog {
  private cards?: LocalCatalogCard[];
  private mmsIndex?: Map<string, number>;
  private vocab?: string[];
  private vocabMap?: Map<string, number>;
  private idf?: Float32Array;
  private tfIndptr?: Int32Array;
  private tfIndices?: Int32Array;
  private tfData?: Float32Array;
  private manifestCache?: Record<string, unknown>;

  public constructor(private readonly dir: string) {}

  public get dataDir(): string {
    return this.dir;
  }

  private path(...parts: string[]): string {
    return join(this.dir, ...parts);
  }

  private requireFile(name: string): string {
    const file = this.path(name);
    if (!existsSync(file)) {
      throw new CliError(`Offline library catalog is missing ${name}.`, "LIBRARY_CATALOG_INCOMPLETE", 1, {
        dataDir: this.dir,
        file: name,
      });
    }
    return file;
  }

  private readJson<T>(name: string): T {
    return JSON.parse(readFileSync(this.requireFile(name), "utf8")) as T;
  }

  private loadManifest(): Record<string, unknown> {
    if (!this.manifestCache) this.manifestCache = this.readJson<Record<string, unknown>>("manifest.json");
    return this.manifestCache;
  }

  private loadCards(): LocalCatalogCard[] {
    if (this.cards && this.mmsIndex) return this.cards;
    const gz = gunzipSync(readFileSync(this.requireFile("cards.jsonl.gz")));
    const cards: LocalCatalogCard[] = [];
    const index = new Map<string, number>();
    for (const line of gz.toString("utf8").split("\n")) {
      if (!line) continue;
      const card = JSON.parse(line) as LocalCatalogCard;
      index.set(String(card.mms), cards.length);
      cards.push(card);
    }
    this.cards = cards;
    this.mmsIndex = index;
    return cards;
  }

  private loadIndex(): void {
    if (this.vocab) return;
    const tf = (...name: string[]): string => this.requireFile(join("tfidf", ...name));
    this.vocab = JSON.parse(readFileSync(tf("vocab.json"), "utf8")) as string[];
    const vocabMap = new Map<string, number>();
    this.vocab.forEach((term, i) => vocabMap.set(term, i));
    this.vocabMap = vocabMap;
    this.idf = readFloat32(tf("idf.f32.bin"));
    this.tfIndptr = readInt32(tf("indptr.bin"));
    this.tfIndices = readInt32(tf("indices.bin"));
    this.tfData = readFloat32(tf("data.f32.bin"));
  }

  public async search(query: string, limit = SEARCH_LIMIT_DEFAULT): Promise<LocalCatalogSearchResult> {
    const trimmed = query.trim();
    if (!trimmed) throw new CliError("A library catalog search query is required.", "INVALID_ARGUMENT", 2);
    this.loadIndex();
    const vocabMap = this.vocabMap!;
    const idf = this.idf!;
    const counts = new Map<number, number>();
    for (const term of tokenize(trimmed)) {
      const index = vocabMap.get(term);
      if (index === undefined) continue;
      counts.set(index, (counts.get(index) ?? 0) + 1);
    }
    if (counts.size === 0) return { query: trimmed, mode: "keyword-tfidf", total: 0, items: [] };

    const q = new Float32Array(this.vocab!.length);
    for (const [index, count] of counts) q[index] = idf[index] * count;
    let norm = 0;
    for (let i = 0; i < q.length; i += 1) norm += q[i]! * q[i]!;
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < q.length; i += 1) q[i]! /= norm;

    const cards = this.loadCards();
    const indptr = this.tfIndptr!;
    const indices = this.tfIndices!;
    const data = this.tfData!;
    const scores = new Float32Array(cards.length);
    for (let d = 0; d < cards.length; d += 1) {
      let score = 0;
      for (let k = indptr[d]!; k < indptr[d + 1]!; k += 1) {
        const qv = q[indices[k]!]!;
        if (qv !== 0) score += data[k]! * qv;
      }
      if (score > 0) scores[d] = score;
    }
    const hits = topK(scores, limit);
    const labels = await this.queryLabels(hits.map((hit) => cards[hit.index]!.mms));
    return {
      query: trimmed,
      mode: "keyword-tfidf",
      total: cards.length,
      items: hits.map((hit, rank) => this.hitFromCard(cards[hit.index]!, hit.score, rank + 1, labels.get(cards[hit.index]!.mms))),
    };
  }

  public async get(mmsInput: string): Promise<LocalCatalogBookDetail> {
    const mms = normaliseMms(mmsInput);
    const cards = this.loadCards();
    const index = this.mmsIndex!.get(mms);
    if (index === undefined) {
      throw new CliError(`Library catalog record ${mms} was not found.`, "LIBRARY_LOCAL_RECORD_NOT_FOUND", 2, { mms });
    }
    const card = cards[index]!;
    const labels = await this.queryLabels([mms]);
    const cluster = this.clusterOfIndex(index);
    const hit = this.hitFromCard(card, 1, 1, labels.get(mms));
    return { ...hit, labels: labels.get(mms) ?? [], cluster };
  }

  public async similar(mmsInput: string, limit = SEARCH_LIMIT_DEFAULT): Promise<LocalCatalogHit[]> {
    const mms = normaliseMms(mmsInput);
    const cards = this.loadCards();
    const index = this.mmsIndex!.get(mms);
    if (index === undefined) {
      throw new CliError(`Library catalog record ${mms} was not found.`, "LIBRARY_LOCAL_RECORD_NOT_FOUND", 2, { mms });
    }
    const embQ = readInt8(this.requireFile("embeddings_int8.bin"));
    const scales = readFloat32(this.requireFile("embeddings_scale.f32.bin"));
    const dim = Math.floor(embQ.length / cards.length);
    const base = index * dim;
    const selfScale = scales[index]! / 127;
    const scores = new Float32Array(cards.length);
    for (let row = 0; row < cards.length; row += 1) {
      if (row === index) { scores[row] = -1; continue; }
      let dot = 0;
      const rowBase = row * dim;
      for (let j = 0; j < dim; j += 1) dot += embQ[rowBase + j]! * embQ[base + j]!;
      scores[row] = dot * scales[row]! / 127 * selfScale;
    }
    const hits = topK(scores, limit + 1, true).filter((hit) => hit.index !== index).slice(0, limit);
    const labels = await this.queryLabels(hits.map((hit) => cards[hit.index]!.mms));
    return hits.map((hit, rank) => this.hitFromCard(cards[hit.index]!, hit.score, rank + 1, labels.get(cards[hit.index]!.mms)));
  }

  public async links(mmsInput: string, limit = 12): Promise<LocalCatalogHit[]> {
    const mms = normaliseMms(mmsInput);
    const cards = this.loadCards();
    const index = this.mmsIndex!.get(mms);
    if (index === undefined) {
      throw new CliError(`Library catalog record ${mms} was not found.`, "LIBRARY_LOCAL_RECORD_NOT_FOUND", 2, { mms });
    }
    const indptr = readInt32(this.requireFile("knn_indptr.i32.bin"));
    const neighbors = readInt32(this.requireFile("knn_indices.i32.bin"));
    const sims = readUint8(this.requireFile("knn_sims.u8.bin"));
    const rows: Array<{ index: number; score: number }> = [];
    const start = indptr[index]!;
    const end = Math.min(indptr[index + 1]!, start + limit);
    for (let k = start; k < end; k += 1) {
      const neighbor = neighbors[k]!;
      if (neighbor >= 0 && neighbor < cards.length) rows.push({ index: neighbor, score: sims[k]! / 255 });
    }
    const labels = await this.queryLabels(rows.map((row) => cards[row.index]!.mms));
    return rows.map((row, rank) => this.hitFromCard(cards[row.index]!, row.score, rank + 1, labels.get(cards[row.index]!.mms)));
  }

  public async cluster(arg: string): Promise<LocalCatalogCluster> {
    let clusterId: number;
    if (arg.startsWith("#")) {
      clusterId = Number(arg.slice(1));
      if (!Number.isInteger(clusterId) || clusterId < 0) {
        throw new CliError("Cluster ids must be non-negative integers, e.g. #12.", "INVALID_ARGUMENT", 2, { arg });
      }
    } else {
      const mms = normaliseMms(arg);
      const cards = this.loadCards();
      const index = this.mmsIndex!.get(mms);
      if (index === undefined) {
        throw new CliError(`Library catalog record ${mms} was not found.`, "LIBRARY_LOCAL_RECORD_NOT_FOUND", 2, { mms });
      }
      const labels = readInt32(this.requireFile("clusters.i32.bin"));
      clusterId = labels[index]!;
    }
    const doc = this.clusterDocs().find((entry) => Number(entry.id) === clusterId);
    if (!doc) throw new CliError(`Cluster #${clusterId} was not found.`, "LIBRARY_LOCAL_CLUSTER_NOT_FOUND", 2, { clusterId });
    return normaliseCluster(doc);
  }

  public stats(): LocalCatalogStats {
    const manifest = this.loadManifest();
    return {
      dataDir: this.dir,
      name: typeof manifest.name === "string" ? manifest.name : undefined,
      version: typeof manifest.version === "string" ? manifest.version : undefined,
      generatedAt: typeof manifest.generated_at === "string" ? manifest.generated_at : undefined,
      source: typeof manifest.source === "string" ? manifest.source : undefined,
      stats: (manifest.stats as Record<string, unknown> | undefined) ?? {},
    };
  }

  public subjects(): Record<string, unknown> {
    return this.readJson<Record<string, unknown>>("subjects.json");
  }

  public shelves(query?: string, limit = 20): Array<Record<string, unknown>> {
    const doc = this.readJson<{ shelves?: Array<Record<string, unknown>> }>("shelves.json");
    const keyword = query?.trim().toLowerCase() ?? "";
    const rows = (doc.shelves ?? []).filter((row) => !keyword || JSON.stringify(row).toLowerCase().includes(keyword));
    return rows.slice(0, limit);
  }

  public docid(mmsInput: string): { mms: string; docId: string; detailUrl: string } {
    const mms = normaliseMms(mmsInput);
    const rule = (this.loadManifest().docid_rule ?? {}) as { docid?: string; detail_url_template?: string };
    const docId = (rule.docid ?? "L:alma{mms}").replace("{mms}", mms).replace("<mms>", mms);
    const detailUrl = (rule.detail_url_template
      ?? "https://sustc.primo.exlibrisgroup.com.cn/discovery/fulldisplay?docid=alma{mms}&context=L&vid=86SUSTC_INST:86SUSTC_INST&lang=zh_CN")
      .replace("{mms}", mms)
      .replace("<mms>", mms);
    return { mms, docId, detailUrl };
  }

  private clusterDocs(): Array<Record<string, unknown>> {
    const doc = this.readJson<{ clusters?: Array<Record<string, unknown>> }>("clusters.json");
    return doc.clusters ?? [];
  }

  private clusterOfIndex(index: number): LocalCatalogCluster | undefined {
    const labels = readInt32(this.requireFile("clusters.i32.bin"));
    const clusterId = labels[index]!;
    const doc = this.clusterDocs().find((entry) => Number(entry.id) === clusterId);
    return doc ? normaliseCluster(doc) : undefined;
  }

  private async queryLabels(mmsList: readonly string[]): Promise<Map<string, LocalCatalogLabelEntry[]>> {
    const out = new Map<string, LocalCatalogLabelEntry[]>();
    const unique = [...new Set(mmsList.filter(Boolean))];
    if (unique.length === 0 || !existsSync(this.path("labels.db"))) return out;
    const dbPath = this.path("labels.db");
    const rows = queryLabelsSqlite(dbPath, unique);
    for (const row of rows) {
      const mms = String(row.mms ?? "");
      if (!mms) continue;
      const entries = out.get(mms) ?? [];
      entries.push({
        seq: Number(row.seq ?? 0),
        lib: String(row.lib ?? ""),
        sub: String(row.sub ?? ""),
        shelf: String(row.shelf ?? ""),
        call: String(row.call ?? ""),
      });
      out.set(mms, entries);
    }
    for (const entries of out.values()) entries.sort((a, b) => a.seq - b.seq);
    return out;
  }

  private hitFromCard(
    card: LocalCatalogCard,
    score: number,
    rank: number,
    labelEntries?: LocalCatalogLabelEntry[],
  ): LocalCatalogHit {
    const summary = summariseLabels(labelEntries ?? []);
    const { docId, detailUrl } = this.docid(card.mms);
    return {
      rank,
      score: Number(score.toFixed(4)),
      mms: card.mms,
      title: card.title ?? "",
      creator: (card.creator ?? "").split("$$Q")[0]?.trim() ?? "",
      publisher: card.publisher ?? "",
      year: card.year ?? "",
      language: card.language ?? "",
      type: card.type ?? "",
      cls: card.cls ?? "",
      cn: card.cn ?? "",
      location: summary.location,
      callNumber: summary.callNumber,
      docId,
      detailUrl,
    };
  }
}

function normaliseMms(value: string): string {
  const trimmed = value.trim();
  const match = /alma(\d+)/u.exec(trimmed);
  const mms = match ? match[1]! : trimmed;
  if (!/^\d+$/u.test(mms)) throw new CliError("mms must be a numeric Primo record id.", "INVALID_ARGUMENT", 2, { mms: value });
  return mms;
}

function readInt32(file: string): Int32Array {
  const buf = readFileSync(file);
  if (buf.byteOffset % 4 === 0) return new Int32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
  const copy = Buffer.from(buf);
  const out = new Int32Array(Math.floor(copy.byteLength / 4));
  new Uint8Array(out.buffer).set(copy.subarray(0, out.byteLength));
  return out;
}

function readFloat32(file: string): Float32Array {
  const buf = readFileSync(file);
  if (buf.byteOffset % 4 === 0) return new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
  const copy = Buffer.from(buf);
  const out = new Float32Array(Math.floor(copy.byteLength / 4));
  new Uint8Array(out.buffer).set(copy.subarray(0, out.byteLength));
  return out;
}

function readInt8(file: string): Int8Array {
  const buf = readFileSync(file);
  return new Int8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function readUint8(file: string): Uint8Array {
  const buf = readFileSync(file);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function topK(scores: Float32Array, limit: number, includeNonPositive = false): Array<{ index: number; score: number }> {
  const rows: Array<{ index: number; score: number }> = [];
  for (let i = 0; i < scores.length; i += 1) {
    if (includeNonPositive || scores[i]! > 0 || scores[i] === -1) rows.push({ index: i, score: scores[i]! });
  }
  rows.sort((left, right) => right.score - left.score);
  return rows.slice(0, Math.max(0, limit));
}

function normaliseCluster(doc: Record<string, unknown>): LocalCatalogCluster {
  return {
    id: Number(doc.id ?? 0),
    size: Number(doc.size ?? 0),
    keywords: Array.isArray(doc.keywords) ? doc.keywords.map((word) => String(word)) : [],
    exemplars: Array.isArray(doc.exemplars) ? doc.exemplars.map((id) => String(id)) : [],
    top_subjects: Array.isArray(doc.top_subjects) ? doc.top_subjects : [],
  };
}

const SUB_MAP: Record<string, string> = {
  "1st Floor Compact Book Shelves": "1F·Compact",
  "2nd Floor Reading Space": "2F·阅读空间",
  "3rd Floor Reading Space": "3F·阅读空间",
  "4th Floor Reading Space": "4F·阅读空间",
  "1st Floor Foreign Language Fictions": "1F·外文小说区",
  "1st Floor Reference": "1F·参考区",
  "4th Floor Thematic Bookshelf_Yidan": "4F·主题书架",
  "2nd Floor Newspapers/Periodicals Area": "2F·报刊区",
  "1st Floor New Arrival": "1F·新书区",
  "1st Floor English Classics": "1F·英文经典",
  "1st Floor Graded Readers": "1F·分级读物",
  "1st Floor Scholar Recommend Shelf": "1F·学者推荐架",
};
const LIB_MAP: Record<string, string> = {
  "一丹图书馆": "一丹馆",
  "琳恩图书馆": "琳恩馆",
  "涵泳图书馆": "涵泳馆",
};

export function locBrief(lib: string, sub: string, shelf: string): string {
  const libShort = LIB_MAP[lib.trim()] ?? lib.trim();
  const subShort = SUB_MAP[sub.trim()] ?? sub.trim().replace(/(\d)(?:st|nd|rd|th) Floor\b/gu, "$1F");
  return [libShort, subShort, shelf.trim()].filter(Boolean).join(" ");
}

export function summariseLabels(entries: readonly LocalCatalogLabelEntry[]): LocalCatalogLabelSummary {
  if (entries.length === 0) return { location: "", callNumber: "", entries: [] };
  const calls = [...new Set(entries.map((entry) => entry.call.trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const locations: string[] = [];
  for (const entry of entries) {
    const key = `${entry.lib}|${entry.sub}|${entry.shelf}`;
    if (!locations.includes(key)) locations.push(key);
  }
  const anchor = entries.find((entry) => entry.call.trim()) ?? entries[0]!;
  let location = locBrief(anchor.lib, anchor.sub, anchor.shelf);
  if (location && locations.length > 1) location += ` 等${locations.length}处`;
  const callNumber = calls[0] ? calls[0] + (calls.length > 1 ? ` 等${calls.length}个` : "") : "";
  return { location, callNumber, entries: entries.map((entry) => ({ ...entry })) };
}

function queryLabelsSqlite(dbPath: string, mmsList: readonly string[]): Array<Record<string, unknown>> {
  const chunks: string[][] = [];
  for (let i = 0; i < mmsList.length; i += 500) chunks.push(mmsList.slice(i, i + 500));
  const rows: Array<Record<string, unknown>> = [];
  for (const chunk of chunks) {
    const placeholders = chunk.map(() => "?").join(",");
    const sql = "SELECT mms, seq, lib, sub, shelf, call FROM label WHERE mms IN (" + placeholders + ") ORDER BY mms, seq";
    const quoted = chunk.map((mms) => `'${mms.replace(/'/gu, "''")}'`).join(",");
    const cliSql = "SELECT mms, seq, lib, sub, shelf, call FROM label WHERE mms IN (" + quoted + ") ORDER BY mms, seq";
    const cliRows = queryLabelsViaSqliteCli(dbPath, cliSql);
    if (cliRows) {
      rows.push(...cliRows);
      continue;
    }
    rows.push(...queryLabelsViaNodeSqlite(dbPath, sql, chunk));
  }
  return rows;
}

function queryLabelsViaSqliteCli(dbPath: string, statement: string): Array<Record<string, unknown>> | undefined {
  try {
    const output = execFileSync("sqlite3", ["-json", dbPath, statement], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return output.trim() ? JSON.parse(output) as Array<Record<string, unknown>> : [];
  } catch {
    return undefined;
  }
}

function queryLabelsViaNodeSqlite(dbPath: string, sql: string, params: readonly string[]): Array<Record<string, unknown>> {
  // Node 22+ ships node:sqlite; keep the import optional so older Node versions
  // still support all search/get operations without label data.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const require = createRequire(import.meta.url);
    const sqlite = require("node:sqlite") as {
      DatabaseSync?: new (path: string) => { prepare(query: string): { all(...args: unknown[]): unknown[] }; close(): void };
    };
    if (!sqlite.DatabaseSync) return [];
    const db = new sqlite.DatabaseSync(dbPath);
    try {
      const statement = db.prepare(sql);
      return statement.all(...params) as Array<Record<string, unknown>>;
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}
