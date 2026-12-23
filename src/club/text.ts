import type { ClubAdvisorsResult, ClubDetail, ClubMembersResult, ClubMineResult, ClubRecord } from "./client.js";
import type { ClubMutationPlan, ClubVerification } from "./writes.js";

export function maskSid(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length === 0) return "—";
  if (text.length <= 4) return "****";
  return `${text.slice(0, 2)}****${text.slice(-2)}`;
}

export function maskEmail(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return "—";
  const at = text.indexOf("@");
  if (at <= 0) return "***";
  return `${text.slice(0, Math.min(2, at))}***${text.slice(at)}`;
}

export function maskPhone(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return "—";
  if (text.length <= 7) return "***";
  return `${text.slice(0, 3)}****${text.slice(-4)}`;
}

function truncate(value: unknown, max = 140): string {
  const text = typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export interface ClubListResult {
  total: number;
  matched: number;
  clubs: ClubRecord[];
}

export function formatClubList(result: ClubListResult): string {
  const lines = [`Clubs · ${result.total} registered · matched ${result.matched} · showing ${result.clubs.length}`];
  if (result.clubs.length === 0) {
    lines.push("  (no club matched the filter)");
    return lines.join("\n");
  }
  for (const club of result.clubs) {
    const short = club.STJC ? ` (${club.STJC})` : "";
    const kind = [club.STXZ_DISPLAY, club.STLX_DISPLAY].filter(Boolean).join(" / ") || "—";
    const status = club.STDQZT_DISPLAY ? ` · ${club.STDQZT_DISPLAY}` : "";
    lines.push(`  - ${club.STMC ?? "(unnamed)"}${short} · ${kind}${status} · WID ${club.WID}`);
  }
  return lines.join("\n");
}

export function formatClubMembers(club: ClubRecord, result: ClubMembersResult): string {
  const title = `Members of ${club.STMC ?? club.STJC ?? club.WID} · ${result.totalSize} recorded`;
  if (result.rows.length === 0) {
    return [
      title,
      "  (no member record exists for this club)",
      "  Note: the founding form requires at least 10 recorded members, and the school policy asks for 20+ initiators.",
    ].join("\n");
  }
  const statusCounts = new Map<string, number>();
  for (const row of result.rows) {
    const key = typeof row.DQZT_DISPLAY === "string" && row.DQZT_DISPLAY ? row.DQZT_DISPLAY : "未标注";
    statusCounts.set(key, (statusCounts.get(key) ?? 0) + 1);
  }
  const summary = [...statusCounts.entries()].map(([key, count]) => `${key} ${count}`).join(" · ");
  const lines = [title, `  Status  ${summary}`, `  Showing ${result.rows.length} of ${result.totalSize}`];
  for (const row of result.rows) {
    const role = row.ZW_DISPLAY ?? "成员";
    const parts = [
      `${row.XM ?? "?"} (${maskSid(row.XH)})`,
      String(role),
      [row.CYLB_DISPLAY, row.YX_DISPLAY, row.SY_DISPLAY, row.BJ_DISPLAY, row.ZY_DISPLAY].filter(Boolean).join(" / ") || "—",
      typeof row.DQZT_DISPLAY === "string" && row.DQZT_DISPLAY ? String(row.DQZT_DISPLAY) : "—",
    ];
    if (typeof row.CREATE_DATE === "string" && row.CREATE_DATE) parts.push(`since ${row.CREATE_DATE.slice(0, 10)}`);
    lines.push(`  - ${parts.join(" · ")}`);
  }
  return lines.join("\n");
}

export function formatClubAdvisors(club: ClubRecord, result: ClubAdvisorsResult, reveal: boolean): string {
  const title = `Advisors of ${club.STMC ?? club.STJC ?? club.WID} · ${result.totalSize} record(s)`;
  if (result.rows.length === 0) {
    return [
      title,
      "  (no guidance-teacher record exists for this club; 社团成立要求至少 1 名在校指导教师)",
    ].join("\n");
  }
  const lines = [title];
  for (const row of result.rows) {
    const parts = [
      `工号 ${row.ZDLSGH ?? "—"}`,
      String(row.ZDLSDW_DISPLAY ?? "—"),
      String(row.DQZT_DISPLAY ?? "—"),
      `email ${reveal ? (row.ZDLSYX ?? "—") : maskEmail(row.ZDLSYX)}`,
      `phone ${reveal ? (row.ZDLSDH ?? "—") : maskPhone(row.ZDLSDH)}`,
    ];
    if (typeof row.MODIFY_DATE === "string" && row.MODIFY_DATE) parts.push(`updated ${row.MODIFY_DATE.slice(0, 10)}`);
    lines.push(`  - ${parts.join(" · ")}`);
  }
  if (!reveal) lines.push("  Note: contact details are masked; pass --reveal to print the raw values.");
  return lines.join("\n");
}

export function formatClubInfo(detail: ClubDetail): string {
  const { club, completeness, missing } = detail;
  const lines: string[] = [];
  const kind = [club.STXZ_DISPLAY, club.STLX_DISPLAY].filter(Boolean).join(" / ") || "—";
  lines.push(`${club.STMC ?? "(unnamed)"}${club.STJC ? ` (${club.STJC})` : ""} · ${kind}`);
  lines.push(`  WID          ${club.WID}`);
  lines.push(`  English      ${club.STYWM ?? "—"}`);
  lines.push(`  Leader       ${maskSid(club.FZRXH)}`);
  lines.push(`  Group        ${club.STQH ?? "—"}`);
  lines.push(`  Email        ${club.STEMAIL ?? "—"}`);
  lines.push(`  Founded      ${club.STCLRQ ?? "—"} · record created ${club.CREATE_DATE ?? "—"}`);
  lines.push(`  Club code    ${club.STBH ?? "—"}`);
  lines.push(`  Rating       ${club.STXJ_DISPLAY ?? (club.STXJ ? `${club.STXJ}★` : "—")}`);
  lines.push(`  Status       ${club.STDQZT_DISPLAY ?? "—"}`);
  lines.push(`  Members      ${detail.members.total}`);
  lines.push(`  Advisors     ${detail.advisors.length}`);
  lines.push(`  Annual rev.  ${detail.annualReviews.length}`);
  const flags = [
    ["leader", completeness.hasLeader],
    ["intro", completeness.hasIntro],
    ["englishName", completeness.hasEnglishName],
    ["group", completeness.hasGroup],
    ["email", completeness.hasEmail],
    ["logo", completeness.hasLogo],
    ["charter", completeness.hasCharter],
    ["members", completeness.hasMembers],
    ["advisor", completeness.hasAdvisors],
    ["annualReview", completeness.hasAnnualReview],
    ["clubCode", completeness.hasCode],
    ["rating", completeness.hasRating],
  ] as const;
  lines.push(`  Checklist    ${flags.map(([name, ok]) => `${ok ? "✓" : "✗"} ${name}`).join(" · ")}`);
  lines.push(`  Missing      ${missing.length > 0 ? missing.join(", ") : "nothing detected"}`);
  if (detail.advisors.length > 0) {
    lines.push(`  Advisor      工号 ${detail.advisors[0]?.ZDLSGH ?? "—"} · ${detail.advisors[0]?.ZDLSDW_DISPLAY ?? "—"} · ${detail.advisors[0]?.DQZT_DISPLAY ?? "—"}`);
  }
  if (typeof club.STJJ === "string" && club.STJJ.trim()) lines.push(`  Intro        ${truncate(club.STJJ)}`);
  return lines.join("\n");
}

export function formatClubMine(result: ClubMineResult): string {
  const lines = [
    `Club leadership · ${result.managed.length} active 社长 record(s) · ${result.pendingApplication.length} in-progress application(s)`,
  ];
  if (result.managed.length === 0) {
    lines.push("  (this account is not recorded as an active club leader; STMANAGE DQZT=0 is empty)");
  }
  for (const row of result.managed) {
    lines.push(`  - ${String(row.STMC ?? row.STID ?? "?")} · WID ${String(row.STID ?? row.WID ?? "—")}`);
  }
  for (const row of result.pendingApplication) {
    lines.push(`  - application · ${truncate(row.STMC ?? row.WID, 100)}`);
  }
  return lines.join("\n");
}


export function formatClubWritePreview(plan: ClubMutationPlan): string {
  const lines = [`${plan.command} · preview`, `  Summary  ${plan.summary}`];
  plan.steps.forEach((step, index) => {
    lines.push(`  Step ${index + 1}  ${step.label} → POST ${step.path}`);
    for (const [key, value] of Object.entries(step.data)) {
      const text = String(value).replace(/\s+/gu, " ");
      lines.push(`    ${key} = ${text.length > 120 ? `${text.slice(0, 119)}…` : text}`);
    }
  });
  lines.push("Nothing was submitted. Re-run the same command with apply and --confirm to execute this plan.");
  return lines.join("\n");
}

export function formatClubWriteOutcome(
  plan: ClubMutationPlan,
  acks: Record<string, unknown>[],
  verification: ClubVerification,
): string {
  const ackSummary = acks
    .map((ack) => (typeof ack.code === "string" ? `code ${ack.code}` : ack.success === true ? "success" : "ok"))
    .join(", ");
  const rest: Record<string, unknown> = { ...verification };
  delete rest.verified;
  const tail = JSON.stringify(rest);
  const lines = [
    `${plan.command} · applied`,
    `  Summary   ${plan.summary}`,
    `  Steps     ${plan.steps.length} posted (${ackSummary || "no ack fields"})`,
    `  Verified  ${verification.verified ? "yes — the read-back confirmed the change" : "no — read-back did not confirm the change; check ehall before retrying"}`,
  ];
  if (tail && tail !== "{}") lines.push(`  Evidence  ${tail.length > 300 ? `${tail.slice(0, 299)}…` : tail}`);
  return lines.join("\n");
}
