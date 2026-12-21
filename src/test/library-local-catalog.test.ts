import assert from "node:assert/strict";
import test from "node:test";
import {
  LocalCatalog,
  resolveLibraryCatalogDataDir,
  tokenize,
} from "../library-catalog/local-catalog.js";
import { inferCommandName } from "../core/argv.js";

test("library local command names are recognized as three-word commands", () => {
  assert.equal(inferCommandName(["library", "local", "search", "三体", "--limit", "5"]), "library local search");
  assert.equal(inferCommandName(["library", "local", "get", "991001055219704181"]), "library local get");
  assert.equal(inferCommandName(["library", "search", "三体"]), "library search");
});

test("local library catalog tokenizer matches CJK bigrams and latin words", () => {
  assert.deepEqual(tokenize("机器学习 Machine-Learning"), [
    "机器", "器学", "学习", "machine-learning",
  ]);
});

test("local library catalog searches, expands links, reads labels and stats", async () => {
  const dir = resolveLibraryCatalogDataDir();
  const catalog = new LocalCatalog(dir);
  const result = await catalog.search("三体", 5);
  assert.equal(result.mode, "keyword-tfidf");
  assert.equal(result.total, 188512);
  assert.ok(result.items.length > 0);
  assert.match(result.items[0]?.title ?? "", /三体/u);
  assert.ok(result.items.some((item) => item.callNumber.length > 0));

  const mms = result.items[0]!.mms;
  const detail = await catalog.get(mms);
  assert.equal(detail.mms, mms);
  assert.ok(detail.labels.length > 0);
  assert.ok(detail.location.length > 0);
  assert.equal(detail.docId, `L:alma${mms}`);
  assert.match(detail.detailUrl, new RegExp(`alma${mms}`, "u"));

  const similar = await catalog.similar(mms, 2);
  assert.equal(similar.length, 2);
  assert.ok(similar.every((item) => item.mms !== mms));

  const links = await catalog.links(mms, 3);
  assert.equal(links.length, 3);
  assert.ok(links.every((link) => link.mms !== mms));

  const cluster = await catalog.cluster(mms);
  assert.ok(cluster.id >= 0);
  assert.ok(cluster.size > 0);

  const stats = catalog.stats();
  assert.equal(stats.stats.cards, 188512);
  assert.equal(catalog.subjects().total_cards, 188512);
  assert.ok(catalog.shelves("琳恩", 3).length > 0);
  assert.deepEqual(catalog.docid(mms), {
    mms,
    docId: `L:alma${mms}`,
    detailUrl: catalog.docid(mms).detailUrl,
  });
});
