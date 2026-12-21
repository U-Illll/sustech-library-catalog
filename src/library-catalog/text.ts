import type {
  LocalCatalogBookDetail,
  LocalCatalogCluster,
  LocalCatalogHit,
  LocalCatalogSearchResult,
  LocalCatalogStats,
} from "./local-catalog.js";

function hitLines(hit: LocalCatalogHit): string[] {
  const tags = [
    hit.callNumber || hit.cls || "no call number",
    hit.language && hit.language !== "chi" ? hit.language : "",
  ].filter(Boolean);
  const lines = [
    `${String(hit.rank).padStart(2, " ")}. ${hit.score.toFixed(3)}  ${hit.title}${tags.length ? `  [${tags.join("·")}]` : ""}`,
    `    ${[hit.creator.slice(0, 60), hit.year].filter(Boolean).join(" · ")}`,
  ];
  if (hit.location) lines.push(`    ${hit.location}`);
  if (hit.detailUrl) lines.push(`    ${hit.detailUrl}`);
  return lines;
}

export function formatLocalCatalogSearch(result: LocalCatalogSearchResult): string {
  if (result.items.length === 0) {
    return [
      "Library offline catalog search",
      `Query ${result.query} (${result.mode})`,
      "No matching catalog records.",
    ].join("\n");
  }
  return [
    `Library offline catalog search · ${result.items.length}/${result.total}`,
    `Query ${result.query} (${result.mode})`,
    ...result.items.flatMap(hitLines),
  ].join("\n");
}

export function formatLocalCatalogHits(heading: string, mms: string, hits: readonly LocalCatalogHit[]): string {
  if (hits.length === 0) return `${heading}\nNo related catalog records.`;
  return [
    `${heading} · ${hits.length}`,
    `Seed ${mms}`,
    ...hits.flatMap(hitLines),
  ].join("\n");
}

export function formatLocalCatalogBook(detail: LocalCatalogBookDetail): string {
  const lines = [
    "Library offline catalog detail",
    `${detail.mms} · ${detail.title}`,
    ...(detail.creator ? [`Creator ${detail.creator}`] : []),
    ...(detail.publisher ? [`Publisher ${detail.publisher}`] : []),
    ...(detail.year ? [`Year ${detail.year}`] : []),
    ...(detail.language ? [`Language ${detail.language}`] : []),
    ...(detail.type ? [`Type ${detail.type}`] : []),
    ...(detail.cls ? [`Class ${detail.cls}${detail.cn ? ` (${detail.cn})` : ""}`] : []),
    ...(detail.location ? [`Location ${detail.location}`] : []),
    ...(detail.callNumber ? [`Call number ${detail.callNumber}`] : []),
    ...(detail.labels.length > 0
      ? [`Labels ${detail.labels.map((entry) => `${entry.call || "(none)"} @ ${entry.lib}/${entry.sub}/${entry.shelf}`).join("; ")}`]
      : ["Labels none"]),
    ...(detail.cluster
      ? [`Cluster #${detail.cluster.id} (${detail.cluster.size} cards) · ${detail.cluster.keywords.slice(0, 8).join(" / ")}`]
      : []),
    `DocId ${detail.docId}`,
    `Detail ${detail.detailUrl}`,
  ];
  return lines.join("\n");
}

export function formatLocalCatalogCluster(cluster: LocalCatalogCluster): string {
  return [
    `Library offline cluster #${cluster.id} · ${cluster.size} cards`,
    `Keywords ${cluster.keywords.join(" / ")}`,
    `Exemplars ${cluster.exemplars.join(", ")}`,
    `Top subjects ${JSON.stringify(cluster.top_subjects)}`,
  ].join("\n");
}

export function formatLocalCatalogStats(stats: LocalCatalogStats): string {
  return [
    "Library offline catalog stats",
    `Data ${stats.dataDir}`,
    ...(stats.name ? [`Name ${stats.name}`] : []),
    ...(stats.version ? [`Version ${stats.version}`] : []),
    ...(stats.generatedAt ? [`Generated ${stats.generatedAt}`] : []),
    ...(stats.source ? [`Source ${stats.source}`] : []),
    `Stats ${JSON.stringify(stats.stats)}`,
  ].join("\n");
}

export function formatLocalCatalogShelves(rows: readonly Record<string, unknown>[]): string {
  if (rows.length === 0) return "Library offline shelves\nNo matching shelves.";
  return [
    `Library offline shelves · ${rows.length}`,
    ...rows.map((row) => [
      `${String(row.library_name ?? row.library ?? "")} / ${String(row.sublocation ?? "")} / ${String(row.shelf ?? "")}`,
      `  ${String(row.books_count ?? 0)} books${Array.isArray(row.top_subjects) && row.top_subjects.length ? ` · ${JSON.stringify(row.top_subjects)}` : ""}`,
    ].join("\n")),
  ].join("\n");
}

export function formatLocalCatalogSubjects(subjects: Record<string, unknown>): string {
  const classes = Array.isArray(subjects.classes) ? subjects.classes as Array<Record<string, unknown>> : [];
  const lines = classes.map((entry) => `${String(entry.code ?? "")} ${String(entry.name ?? "")} (${String(entry.count ?? 0)})`);
  return [
    `Library offline subjects · ${lines.length} classes`,
    ...lines,
  ].join("\n");
}

export function formatLocalCatalogDocid(doc: { mms: string; docId: string; detailUrl: string }): string {
  return [
    "Library offline Primo identity",
    `mms ${doc.mms}`,
    `docId ${doc.docId}`,
    `detailUrl ${doc.detailUrl}`,
  ].join("\n");
}
