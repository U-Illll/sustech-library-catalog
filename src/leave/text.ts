import type { LeaveIdentity, LeaveStats } from "./client.js";
import type { LeavePlan, LeaveApplyResult } from "./submit.js";
import { LEAVE_TYPE_LABELS } from "./submit.js";

export function formatLeaveStatus(identity: LeaveIdentity, pending: number, stats: LeaveStats): string {
  return [
    "Leave status · ehall student leave (qjgl)",
    `  Student   ${identity.sid} ${identity.name}${identity.college ? ` (${identity.college})` : ""}`,
    `  Pending   ${pending} record(s) awaiting approval or handback (an unclosed leave blocks a new request)`,
    `  Totals    times ${stats.countTime} · days ${stats.countDay} · personal ${stats.thingDay} · sick ${stats.sickDay} · other ${stats.otherDay}`,
  ].join("\n");
}

export function formatLeavePreview(plan: LeavePlan): string {
  const lines: string[] = [];
  const typeLabel = LEAVE_TYPE_LABELS[plan.input.type];
  lines.push(`Leave request preview · ${typeLabel} · ${plan.input.from} → ${plan.input.to} (${plan.days} day${plan.days === 1 ? "" : "s"})`);
  lines.push(`  Student     ${plan.student.XH} ${plan.student.XM} (${plan.student.DWJC} ${plan.student.BJMC})`);
  lines.push(`  Contact     ${plan.input.contactName} ${plan.input.contactPhone}`);
  lines.push(`  Reason      ${plan.input.reason}`);
  if (plan.attachment) lines.push(`  Attachment  ${plan.attachment.path} (${plan.attachment.bytes} bytes)`);
  lines.push(`  Courses (${plan.affected.length})`);
  if (plan.affected.length === 0) {
    lines.push("    (no courses matched the interval)");
  } else {
    for (const course of plan.affected) {
      lines.push(`    - ${course.KCMC} · ${course.KCRQ} · ${course.RKLS}`);
    }
  }
  lines.push(`  Approval    tier QJLCLX=${plan.qjlclx} (cumulative ${plan.stats.countDay} + ${plan.days} = ${plan.stats.countDay + plan.days} day(s))`);
  lines.push(`  Pending     ${plan.pendingBefore} record(s) before submission`);
  lines.push(`  WID         ${plan.fields.WID}`);
  for (const warning of plan.warnings) lines.push(`  Warning     ${warning}`);
  lines.push("");
  lines.push("Nothing was submitted. Re-run with apply and --confirm to file this request.");
  return lines.join("\n");
}

export function formatLeaveApply(plan: LeavePlan, result: LeaveApplyResult): string {
  const verified = result.pendingDelta > 0;
  return [
    `Leave request submitted · WID ${result.wid}`,
    `  Type        ${LEAVE_TYPE_LABELS[plan.input.type]} · ${plan.input.from} → ${plan.input.to} (${plan.days} day${plan.days === 1 ? "" : "s"})`,
    `  Server ack  ${JSON.stringify(result.ack)}`,
    `  Evidence    ${result.evidenceUrl ? `attached · ${result.evidenceUrl}` : "none"}`,
    `  Pending     ${result.pendingBefore} → ${result.pendingAfter} (${verified ? "verified: the request is queued for approval" : "unverified: check ehall manually"})`,
    `  Next        instructors and your counsellor sign off inside ehall; remember to close the leave after it ends.`,
  ].join("\n");
}
