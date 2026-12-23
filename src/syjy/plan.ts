import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { extname } from "node:path";
import { CliError } from "../core/errors.js";
import {
  type SyjyAssignmentRow,
  type SyjyClient,
  type SyjyQueryCondition,
  type SyjyRegistrationInput,
  type SyjyRegistrationRow,
  type SyjySubmissionRow,
} from "./client.js";

export const SYJY_ALLOWED_ASSIGNMENT_EXTENSIONS = [".doc", ".docx", ".pdf", ".xls", ".xlsx", ".ppt", ".pptx", ".txt"] as const;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pdf": "application/pdf",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".txt": "text/plain",
};

export function syjyEq(name: string, value: string): SyjyQueryCondition {
  return { name, value, linkOpt: "AND", builder: "equal" };
}

/** Wall-clock timestamp in Asia/Shanghai formatted as YYYY-MM-DD HH:MM:SS (what ehall stores). */
export function syjyTimestamp(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")} ${pick("hour")}:${pick("minute")}:${pick("second")}`;
}

export interface SyjyRegisterOptions {
  kclxid: string;
  xsid: string;
  sjlx: string;
  sjts: string;
  xnsjnr?: string;
  xwsjnr?: string;
  content: string;
  wid?: string;
}

export interface SyjyRegisterPlan {
  input: SyjyRegistrationInput;
  existing: SyjyRegistrationRow[];
  related: SyjyRegistrationRow[];
  warnings: string[];
}

export async function buildSyjyRegisterPlan(client: SyjyClient, options: SyjyRegisterOptions): Promise<SyjyRegisterPlan> {
  const related = (await client.registrations([syjyEq("XSID", options.xsid)], 100, 1)).rows;
  const existing = related.filter((row) => row.KCLXID === options.kclxid);
  const editing = options.wid ? existing.find((row) => row.WID === options.wid) : undefined;
  if (existing.length > 0 && !editing) {
    const ids = existing.map((row) => row.WID).filter(Boolean).join(", ");
    throw new CliError(
      `The student ${options.xsid} already has a registration record for KCLXID ${options.kclxid} (${ids}).`,
      "SYJY_ALREADY_REGISTERED",
      1,
      {
        existing,
        hint: "Pass --wid with the existing record WID to update it, or omit --kclxid to register for another course project.",
      },
    );
  }
  const warnings: string[] = [];
  if (editing && editing.BMZT === "3") {
    warnings.push(`record ${editing.WID} is already approved (BMZT=3); editing an approved registration may not be honoured by the service.`);
  }
  const input: SyjyRegistrationInput = {
    WID: options.wid ?? randomUUID(),
    KCLXID: options.kclxid,
    XSID: options.xsid,
    SJLX: options.sjlx,
    SJTS: options.sjts,
    ...(options.xnsjnr ? { XNSJNR: options.xnsjnr } : {}),
    ...(options.xwsjnr ? { XWSJNR: options.xwsjnr } : {}),
    SJNRMS: options.content,
    BZ: "",
    BMZT: "1",
    BMSJ: syjyTimestamp(),
  };
  return { input, existing, related, warnings };
}

export interface SyjySubmitOptions {
  assignment: string;
  file: string;
  filename?: string;
}

export interface SyjySubmitPlan {
  assignment: SyjyAssignmentRow;
  existing?: SyjySubmissionRow;
  filePath: string;
  bytes: number;
  filename: string;
  contentType: string;
  warnings: string[];
}

export async function buildSyjySubmitPlan(
  client: SyjyClient,
  options: SyjySubmitOptions,
  sessionSid: string,
): Promise<SyjySubmitPlan> {
  const assignments = await client.assignments(200, 1);
  const assignment = assignments.rows.find((row) => row.WID === options.assignment);
  if (!assignment) {
    throw new CliError(
      `Assignment row ${options.assignment} was not found in the student's 作业提交 list.`,
      "SYJY_ASSIGNMENT_NOT_FOUND",
      1,
      { requested: options.assignment, available: assignments.rows.map((row) => row.WID) },
    );
  }
  const extension = extname(options.file).toLowerCase();
  if (!(SYJY_ALLOWED_ASSIGNMENT_EXTENSIONS as readonly string[]).includes(extension)) {
    throw new CliError(
      `Unsupported assignment file extension ${extension || "(none)"}. Allowed: ${SYJY_ALLOWED_ASSIGNMENT_EXTENSIONS.join(", ")}.`,
      "USAGE",
      2,
      {},
    );
  }
  let info;
  try {
    info = await stat(options.file);
  } catch (error) {
    throw new CliError(
      `Cannot read the assignment file: ${options.file}`,
      "FILE_NOT_FOUND",
      1,
      { cause: error instanceof Error ? error.message : String(error) },
    );
  }
  if (!info.isFile()) {
    throw new CliError(`The assignment path is not a regular file: ${options.file}`, "USAGE", 2, {});
  }
  const studentId = assignment.XSID?.trim() || sessionSid;
  const courseName = (assignment.KCLXMC ?? "").replace(/\s+/gu, "");
  const filename = options.filename?.trim() || `${studentId}${courseName}${extension}`;
  const existingRows = (await client.submissions([syjyEq("WID", assignment.WID)], 10, 1)).rows;
  const existing = existingRows[0];
  const warnings: string[] = [];
  if (existing?.ZYFJ) {
    warnings.push(`this assignment already has a submitted file: ${existing.ZYFJ} (TJSJ ${existing.TJSJ ?? "—"}); apply will replace it.`);
  }
  return {
    assignment,
    ...(existing ? { existing } : {}),
    filePath: options.file,
    bytes: info.size,
    filename,
    contentType: CONTENT_TYPES[extension] ?? "application/octet-stream",
    warnings,
  };
}
