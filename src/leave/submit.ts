import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { CliError } from "../core/errors.js";
import type { LeaveSemester, LeaveStats, LeaveStudentInfo, LeaveSubmitFields } from "./client.js";
import { LeaveClient } from "./client.js";
import {
  computeAffectedCourses,
  dayDelta,
  inclusiveDayCount,
  toLeaveTimestamp,
  type AffectedCourse,
} from "./courses.js";

export type LeaveType = "sick" | "personal" | "other";

export const LEAVE_TYPE_CODES: Record<LeaveType, string> = {
  sick: "0",
  personal: "1",
  other: "2",
};

export const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  sick: "病假",
  personal: "事假",
  other: "其它",
};

/** Accepts both English keys and the Chinese labels shown in the web form. */
export function normaliseLeaveType(raw: string): LeaveType {
  const value = raw.trim().toLowerCase();
  if (value === "sick" || raw.trim() === "病假") return "sick";
  if (value === "personal" || value === "affair" || raw.trim() === "事假") return "personal";
  if (value === "other" || raw.trim() === "其它") return "other";
  throw new CliError("Unknown leave type; expected sick|personal|other (病假|事假|其它).", "USAGE", 2, { type: raw });
}

export interface LeaveSubmitInput {
  from: string;
  to: string;
  type: LeaveType;
  reason: string;
  contactName: string;
  contactPhone: string;
  attachment?: string;
}

export interface LeavePlan {
  input: LeaveSubmitInput;
  student: LeaveStudentInfo;
  semester: LeaveSemester;
  stats: LeaveStats;
  pendingBefore: number;
  affected: AffectedCourse[];
  days: number;
  qjlclx: number;
  fields: LeaveSubmitFields;
  warnings: string[];
  attachment?: { path: string; bytes: number };
}

export interface LeaveApplyResult {
  wid: string;
  ack: Record<string, unknown>;
  evidenceUrl?: string;
  pendingBefore: number;
  pendingAfter: number;
  pendingDelta: number;
}

function todayIso(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function assertIsoDate(value: string, option: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    throw new CliError(`Invalid ${option}: expected YYYY-MM-DD.`, "USAGE", 2, { [option]: value });
  }
}

/**
 * Read-only stage: gathers live data, replicates the web form's client-side checks, and composes
 * the exact payload that `apply` would submit. Safe to run repeatedly.
 */
export async function buildLeavePlan(
  client: LeaveClient,
  input: LeaveSubmitInput,
  now: Date = new Date(),
): Promise<LeavePlan> {
  assertIsoDate(input.from, "--from");
  assertIsoDate(input.to, "--to");
  if (dayDelta(input.from, input.to) < 0) {
    throw new CliError("--to cannot be earlier than --from.", "USAGE", 2, {});
  }
  const reason = input.reason.trim();
  if (!reason) throw new CliError("--reason is required (your form will reject an empty reason).", "USAGE", 2, {});
  if (reason.length > 500) throw new CliError("--reason must not exceed 500 characters.", "USAGE", 2, {});
  const contactName = input.contactName.trim();
  if (!contactName) throw new CliError("--contact-name is required.", "USAGE", 2, {});
  const contactPhone = input.contactPhone.trim();
  if (contactPhone.length !== 11 || !contactPhone.includes("1")) {
    throw new CliError("--contact-phone must be an 11-digit mobile number.", "USAGE", 2, {});
  }
  // Front-end rule: personal/other leave must be requested at least one day ahead.
  if (input.type !== "sick" && dayDelta(todayIso(now), input.from) < 1) {
    throw new CliError(
      "Sick leave is the only type that may start today; personal/other leave must be requested at least one day in advance.",
      "LEAVE_ADVANCE_REQUIRED",
      2,
      { from: input.from, today: todayIso(now) },
    );
  }

  await client.ensureRole();
  const student = await client.studentInfo();
  const semester = await client.semester();
  const courses = await client.courses(semester.xnxqh, clientSid(client));

  const startWeekRaw = await client.selectWeek(input.from);
  const endWeekRaw = await client.selectWeek(input.to);
  const computed = computeAffectedCourses({
    courses,
    from: input.from,
    to: input.to,
    semesterBeginDate: semester.beginDate,
    startWeekRaw,
    endWeekRaw,
    now,
  });
  if (computed.error) {
    throw new CliError(computed.error, "LEAVE_INTERVAL_INVALID", 2, {});
  }

  const stats = await client.stats(input.from, input.to);
  const pendingBefore = await client.pendingCount();
  const days = inclusiveDayCount(input.from, input.to);

  const totalDays = stats.countDay + days;
  let qjlclx: number;
  if (totalDays <= 3) qjlclx = 1;
  else if (totalDays <= 12) qjlclx = days <= 7 ? 2 : 3;
  else if (totalDays <= 30) qjlclx = 3;
  else {
    throw new CliError("Cumulative leave would exceed 30 days; a suspension procedure is required.", "LEAVE_INTERVAL_INVALID", 2, {
      totalDays,
    });
  }

  const warnings: string[] = [];
  if (computed.affected.length === 0) {
    warnings.push("No courses were matched inside the interval; the web form would allow this, but double-check dates.");
  }

  let attachment: { path: string; bytes: number } | undefined;
  if (input.attachment) {
    try {
      const metadata = await stat(input.attachment);
      if (!metadata.isFile()) throw new Error("not a regular file");
      attachment = { path: input.attachment, bytes: metadata.size };
    } catch (error) {
      throw new CliError("Could not read the attachment file.", "ATTACHMENT_UNREADABLE", 2, {
        path: input.attachment,
        cause: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const wid = randomUUID().replace(/-/gu, "");
  const courseStr = JSON.stringify(
    computed.affected.map((course) => ({ QJID: wid, KCMC: course.KCMC, KCRQ: course.KCRQ, RKLS: course.RKLS })),
  );
  const courseInfoStr = JSON.stringify(
    computed.affected.map((course) => ({
      jx0404id: course.jx0404id,
      KCSJ: course.KCSJ,
      KKZCMX: course.KKZCMX,
      RKLS: course.RKLS,
    })),
  );

  const fields: LeaveSubmitFields = {
    QJDLX: "1",
    QJLX: LEAVE_TYPE_CODES[input.type],
    QJKSSJ: toLeaveTimestamp(input.from),
    QJJSSJ: toLeaveTimestamp(input.to),
    QJTS: `${days} 天 `,
    QJSY: reason,
    JQLXRXM: contactName,
    JQLXRDH: contactPhone,
    QJLCLX: qjlclx,
    WID: wid,
    PJZT: "20",
    LJQJTS: stats.countDay,
    courseStr,
    courseInfoStr,
    XH: clientSid(client),
  };

  return {
    input: { ...input, reason, contactName, contactPhone },
    student,
    semester,
    stats,
    pendingBefore,
    affected: computed.affected,
    days,
    qjlclx,
    fields,
    warnings,
    ...(attachment ? { attachment } : {}),
  };
}

function clientSid(client: LeaveClient): string {
  return client.currentSid();
}

/**
 * Write stage: uploads the evidence file (if any), submits the request, attaches the evidence,
 * fires the counsellor notification hook, and verifies the pending-approval counter moved.
 */
export async function applyLeavePlan(client: LeaveClient, plan: LeavePlan): Promise<LeaveApplyResult> {
  let evidenceUrl: string | undefined;
  if (plan.attachment) {
    const uploaded = await LeaveClient.uploadEvidence(plan.attachment.path);
    evidenceUrl = uploaded.url;
  }

  const ack = await client.submitLeave(plan.fields);

  if (evidenceUrl) {
    await client.attachEvidence(plan.fields.WID, evidenceUrl);
  }
  await client.notify();

  const pendingAfter = await client.pendingCount();
  return {
    wid: plan.fields.WID,
    ack,
    ...(evidenceUrl ? { evidenceUrl } : {}),
    pendingBefore: plan.pendingBefore,
    pendingAfter,
    pendingDelta: pendingAfter - plan.pendingBefore,
  };
}
