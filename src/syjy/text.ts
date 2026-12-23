import type {
  SyjyAssignmentRow,
  SyjyCourseRow,
  SyjyListResult,
  SyjyMaterialRow,
  SyjyRegistrationRow,
  SyjySubmissionRow,
} from "./client.js";
import type { SyjyRegisterPlan, SyjySubmitPlan } from "./plan.js";

function text(value: unknown, fallback = "—"): string {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return fallback;
}

function collapse(value: unknown, max = 120): string {
  const raw = typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
  if (!raw) return "—";
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw;
}

export function formatSyjyCourses(result: SyjyListResult<SyjyCourseRow>): string {
  const lines = [`Syjy · 课程报名（立项课程）· total ${result.totalSize} · showing ${result.rows.length}`];
  if (result.rows.length === 0) {
    lines.push("  (no course project is visible to this account)");
    return lines.join("\n");
  }
  for (const row of result.rows) {
    const term = [row.XN_DISPLAY, row.XQ_DISPLAY].filter(Boolean).join(" ").trim();
    const parts = [
      `[${text(row.WID)}] ${text(row.KCLXMC)}`,
      term ? term : undefined,
      row.ZDLS_DISPLAY ? `指导老师 ${row.ZDLS_DISPLAY}` : undefined,
      row.BJ_DISPLAY ? `班级 ${collapse(row.BJ_DISPLAY, 60)}` : undefined,
      `剩余 ${text(row.SYBMRS)} / ${text(row.ZDBMRS)}`,
      `报名 ${text(row.BMKSSJ)} → ${text(row.BMJSSJ)}`,
      row.SFXYBMCL_DISPLAY ? `需材料 ${row.SFXYBMCL_DISPLAY}` : undefined,
    ].filter((entry): entry is string => Boolean(entry));
    lines.push(`  ${parts.join(" · ")}`);
  }
  return lines.join("\n");
}

export function formatSyjyRegistrations(result: SyjyListResult<SyjyRegistrationRow>): string {
  const lines = [`Syjy · 报名记录 · total ${result.totalSize} · showing ${result.rows.length}`];
  if (result.rows.length === 0) {
    lines.push("  (no registration record matched)");
    return lines.join("\n");
  }
  for (const row of result.rows) {
    const parts = [
      `[${text(row.WID)}] KCLXID ${text(row.KCLXID)}`,
      text(row.BMZT_DISPLAY ?? row.BMZT),
      row.SJLX_DISPLAY ? `类型 ${row.SJLX_DISPLAY}` : undefined,
      row.SJTS ? `天数 ${row.SJTS}` : undefined,
      row.XNSJNR_DISPLAY ? `内容 ${row.XNSJNR_DISPLAY}` : undefined,
      `报名 ${text(row.BMSJ)}`,
      row.BMSHSJ ? `审核 ${row.BMSHSJ}` : undefined,
    ].filter((entry): entry is string => Boolean(entry));
    lines.push(`  ${parts.join(" · ")}`);
    if (row.SJNRMS) lines.push(`      内容 ${collapse(row.SJNRMS, 160)}`);
  }
  return lines.join("\n");
}

export function formatSyjyAssignments(result: SyjyListResult<SyjyAssignmentRow>): string {
  const lines = [`Syjy · 作业提交列表 · total ${result.totalSize} · showing ${result.rows.length}`];
  if (result.rows.length === 0) {
    lines.push("  (no assignment row — registration may still be pending approval)");
    return lines.join("\n");
  }
  for (const row of result.rows) {
    const parts = [
      `[${text(row.WID)}] ${text(row.KCLXMC)}`,
      `KCID ${text(row.KCID)}`,
      `XSID ${text(row.XSID)}`,
      row.ZYFJ ? `已提交 ${collapse(row.ZYFJ, 70)}` : "未提交",
      row.TJSJ ? `TJSJ ${row.TJSJ}` : undefined,
      row.BMSJ ? `BMSJ ${row.BMSJ}` : undefined,
    ].filter((entry): entry is string => Boolean(entry));
    lines.push(`  ${parts.join(" · ")}`);
  }
  return lines.join("\n");
}

export function formatSyjySubmissions(result: SyjyListResult<SyjySubmissionRow>): string {
  const lines = [`Syjy · 作业提交记录 · total ${result.totalSize} · showing ${result.rows.length}`];
  if (result.rows.length === 0) {
    lines.push("  (no submission record matched)");
    return lines.join("\n");
  }
  for (const row of result.rows) {
    const parts = [
      `[${text(row.WID)}] KCID ${text(row.KCID)}`,
      `XSID ${text(row.XSID)}`,
      row.ZYFJ ? `附件 ${collapse(row.ZYFJ, 80)}` : "附件 无",
      row.TJSJ ? `TJSJ ${row.TJSJ}` : undefined,
      row.GGSJ ? `GGSJ ${row.GGSJ}` : undefined,
    ].filter((entry): entry is string => Boolean(entry));
    lines.push(`  ${parts.join(" · ")}`);
  }
  return lines.join("\n");
}

export function formatSyjyMaterials(result: SyjyListResult<SyjyMaterialRow>): string {
  const lines = [`Syjy · 资料 · total ${result.totalSize} · showing ${result.rows.length}`];
  if (result.rows.length === 0) {
    lines.push("  (no material returned)");
    return lines.join("\n");
  }
  for (const row of result.rows) {
    lines.push(`  [${text(row.WID)}] ${text(row.ZLBT)}${row.FJ ? ` · ${collapse(row.FJ, 80)}` : ""}`);
  }
  return lines.join("\n");
}

export function formatSyjyProfile(result: SyjyListResult<Record<string, unknown>>): string {
  const lines = [`Syjy · 学生信息 · total ${result.totalSize} · showing ${result.rows.length}`];
  for (const row of result.rows) {
    const parts = [
      `XH ${text(row.XH)}`,
      text(row.XM),
      text(row.BJDM_DISPLAY),
      text(row.DWDM_DISPLAY),
      row.XJZTDM ? `学籍状态 ${row.XJZTDM}` : undefined,
      row.RXNY ? `入学 ${row.RXNY}` : undefined,
    ].filter((entry): entry is string => Boolean(entry));
    lines.push(`  ${parts.join(" · ")}`);
  }
  if (result.rows.length === 0) lines.push("  (no student profile row matched)");
  return lines.join("\n");
}

export function formatSyjySeats(kclxid: string, seats: number | undefined): string {
  return `Syjy · 剩余名额 · KCLXID ${kclxid} · ${seats === undefined ? "未知" : String(seats)}`;
}

export function formatSyjyEligibility(kclx: string, result: SyjyListResult<Record<string, unknown>>): string {
  const lines = [`Syjy · 同类型已通过检查 · KCLX ${kclx} · total ${result.totalSize}`];
  if (result.totalSize === 0) {
    lines.push("  (no passed record for this course type — the service does not block a new selection)");
  } else {
    lines.push("  (the student already passed this course type — the web UI blocks a new selection)");
    for (const row of result.rows) lines.push(`  ${collapse(JSON.stringify(row), 200)}`);
  }
  return lines.join("\n");
}

export function formatSyjyRegisterPreview(plan: SyjyRegisterPlan): string {
  const input = plan.input;
  const lines: string[] = [];
  lines.push(`Syjy register preview · KCLXID ${input.KCLXID} · XSID ${input.XSID} · ${input.WID}`);
  lines.push(`  WID        ${input.WID}`);
  lines.push(`  XSID       ${input.XSID}`);
  lines.push(`  KCLXID     ${input.KCLXID}`);
  lines.push(`  SJLX       ${input.SJLX} (1 校内实践 / 2 校外实践)`);
  lines.push(`  SJTS       ${input.SJTS}`);
  if (input.XNSJNR) lines.push(`  XNSJNR     ${input.XNSJNR} (校内实践内容，3=校园活动)`);
  if (input.XWSJNR) lines.push(`  XWSJNR     ${input.XWSJNR}`);
  lines.push(`  SJNRMS     ${collapse(input.SJNRMS, 200)}`);
  lines.push(`  BMSJ       ${input.BMSJ ?? ""}`);
  lines.push(`  BMZT       ${input.BMZT ?? "1"} (待确认)`);
  lines.push(`  Existing   ${plan.existing.length} record(s) for this XSID/KCLXID; ${plan.related.length} registration(s) total`);
  for (const warning of plan.warnings) lines.push(`  Warning    ${warning}`);
  lines.push("");
  lines.push("Nothing was submitted. Re-run with apply and --confirm to file this registration.");
  return lines.join("\n");
}

export function formatSyjyRegisterOutcome(
  plan: SyjyRegisterPlan,
  ack: unknown,
  verification: SyjyRegistrationRow | undefined,
): string {
  const verified = Boolean(verification);
  const lines = [
    `Syjy registration submitted · WID ${plan.input.WID}`,
    `  KCLXID     ${plan.input.KCLXID}`,
    `  XSID       ${plan.input.XSID}`,
    `  Server ack ${JSON.stringify(ack)}`,
    verification
      ? `  Verified   status ${text(verification.BMZT_DISPLAY ?? verification.BMZT)} · 报名 ${text(verification.BMSJ)} · 审核 ${text(verification.BMSHSJ)}`
      : "  Verified   unverified: read the registration list back manually",
    "  Next       the counsellor reviews it inside ehall; upload the assignment after approval.",
  ];
  if (!verified) lines.push("  Warning    read-back did not find the new record yet; check ehall before re-submitting.");
  return lines.join("\n");
}

export function formatSyjySubmitPreview(plan: SyjySubmitPlan): string {
  const lines: string[] = [];
  lines.push(`Syjy assignment submission preview · assignment ${plan.assignment.WID}`);
  lines.push(`  Assignment  ${plan.assignment.WID} · ${text(plan.assignment.KCLXMC)} · XSID ${text(plan.assignment.XSID)} · KCID ${text(plan.assignment.KCID)}`);
  lines.push(`  File        ${plan.filePath} (${plan.bytes} bytes) → upload as "${plan.filename}" (${plan.contentType})`);
  lines.push(`  Previous    ${plan.existing?.ZYFJ ? `${plan.existing.ZYFJ} (TJSJ ${plan.existing.TJSJ ?? "—"})` : "none"}`);
  for (const warning of plan.warnings) lines.push(`  Warning     ${warning}`);
  lines.push("");
  lines.push("Nothing was uploaded. Re-run with apply and --confirm to upload and submit this file.");
  return lines.join("\n");
}

export function formatSyjySubmitOutcome(
  plan: SyjySubmitPlan,
  uploadedUrl: string,
  ack: unknown,
  verification: SyjySubmissionRow | undefined,
): string {
  const verified = Boolean(verification && verification.ZYFJ === uploadedUrl);
  const lines = [
    `Syjy assignment submitted · assignment ${plan.assignment.WID}`,
    `  File        ${plan.filename} (${plan.bytes} bytes)`,
    `  Uploaded    ${uploadedUrl}`,
    `  Server ack  ${JSON.stringify(ack)}`,
    verification
      ? `  Verified    ZYFJ ${verification.ZYFJ ?? "—"} · TJSJ ${verification.TJSJ ?? "—"}${verified ? " (matches upload)" : " (does not match upload URL)"}`
      : "  Verified    unverified: no submission row found on read-back",
  ];
  return lines.join("\n");
}
