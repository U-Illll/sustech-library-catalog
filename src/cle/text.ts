import type { CleQuota, CleReservation } from "./client.js";

export function formatCleQuota(quota: CleQuota): string {
  const window = [quota.windowStart, quota.windowEnd].filter(Boolean).join(" → ");
  return [
    "Language tutoring · 语言辅导",
    `  ${quota.semester || "current term"} · 每学期可约 ${quota.allowedPerSemester} 次 · 预约开放 ${quota.openForReservation || "—"}`,
    ...(window ? [`  窗口 ${window}`] : []),
  ].join("\n");
}

export function formatCleReservations(reservations: readonly CleReservation[], quota?: CleQuota): string {
  const head = `Language tutoring · 我的预约 · ${reservations.length}${quota ? ` / 可约 ${quota.allowedPerSemester}` : ""}`;
  const lines = [head];
  if (reservations.length === 0) {
    lines.push("  (no reservations)");
    return lines.join("\n");
  }
  for (const item of reservations) {
    const title = [item.serviceType, item.teacher].filter(Boolean).join(" · ") || item.id;
    const where = [item.date, item.time, item.room].filter(Boolean).join(" · ");
    const status = [item.status, item.topic].filter(Boolean).join(" · ");
    lines.push(`  [${item.id || "—"}] ${title}${where ? ` · ${where}` : ""}${status ? ` · ${status}` : ""}`);
  }
  return lines.join("\n");
}
