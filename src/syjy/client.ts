import { randomUUID } from "node:crypto";
import { CliError } from "../core/errors.js";
import { USER_AGENT } from "../core/version.js";

/**
 * Protocol constants and field meanings for the "书院教育" (syjy) application
 * inside the ehall xgxsfw deployment.
 *
 * The application is mounted at `/xgxsfw/sys/syjy/` and is identified by
 * appId 5423397545394834. Its student role (本科生组) is
 * 20150808183545465; role activation is required before any module request.
 */
export const SYJY_APP_ID = "5423397545394834";
export const SYJY_APP_NAME = "syjy";
export const SYJY_STUDENT_ROLE_ID = "20150808183545465";

export const SYJY_ENDPOINTS = {
  appConfig: `/xgxsfw/sys/funauthapp/api/getAppConfig/${SYJY_APP_NAME}-${SYJY_APP_ID}.do`,
  changeAppRole: (roleId: string) =>
    `/xgxsfw/sys/funauthapp/api/changeAppRole/${SYJY_APP_NAME}/${encodeURIComponent(roleId)}.do`,
  pageConfig: "/xgxsfw/sys/syjy/*default/config.js",
  moduleJs: (moduleName: string) => `/xgxsfw/sys/syjy/modules/${moduleName}/${moduleName}.js`,
  /**
   * Module page metadata. `?*json=1` must be sent as a query parameter (not a
   * form field); it returns `models` plus model `controls` used for field names.
   */
  moduleMeta: (moduleName: string) => `/xgxsfw/sys/syjy/modules/${moduleName}.do?*json=1`,
  courseRegistrationList: "/xgxsfw/sys/syjy/modules/kcbm/kcbm.do",
  courseRegistrationQuery: "/xgxsfw/sys/syjy/modules/kcbm/T_XG_NKD_SYJY_KCBM_QUERY.do",
  courseRegistrationSave: "/xgxsfw/sys/syjy/modules/kcbm/T_XG_NKD_SYJY_KCBM_SAVE_QRBM.do",
  courseSeats: "/xgxsfw/sys/syjy/modules/kcbm/sybmrs.do",
  eligibility: "/xgxsfw/sys/syjy/modules/kcbm/pdxssfyjtgtlxkh.do",
  studentProfile: "/xgxsfw/sys/syjy/modules/kcbm/V_XG_NKD_XSJBXX_QUERY.do",
  assignmentList: "/xgxsfw/sys/syjy/modules/zytj/zytj.do",
  assignmentSave: "/xgxsfw/sys/syjy/modules/zytj/T_XG_NKD_SYJY_ZYTJJL_SAVE.do",
  assignmentQuery: "/xgxsfw/sys/syjy/modules/zytj/T_XG_NKD_SYJY_ZYTJJL_QUERY.do",
  materialList: "/xgxsfw/sys/syjy/modules/zl/zl.do",
  materialQuery: "/xgxsfw/sys/syjy/modules/zl/T_XG_NKD_SYJY_ZL_QUERY.do",
  codeDictionary: (dictId: string) => `/xgxsfw/code/${encodeURIComponent(dictId)}.do`,
  uploadFile: "https://sims-wechat.sustech.edu.cn/fileApi/uploadBigFile",
} as const;

/** Query condition accepted by emap datatable `querySetting` (array is JSON-stringified). */
export interface SyjyQueryCondition {
  /** Field name, e.g. XSID / KCLXID / XN / KCLX / KCLXMC / BJ / BMSJ. */
  name: string;
  /** Comparison value. Builder `equal` for exact; `include` for contains; `more` for >. */
  value: string;
  /** Link to the next condition; observed as AND. */
  linkOpt?: "AND" | "OR";
  /** Observed: equal / include / more. Other names fail with "Not found object [builder]". */
  builder?: "equal" | "include" | "more";
  /** Optional display text for dictionary/tree values. */
  value_display?: string;
}

export interface SyjyListResult<T> {
  totalSize: number;
  rows: T[];
}

/** Row from `kcbm/kcbm.do` (course-project/立项 list shown as 课程报名). */
export interface SyjyCourseRow {
  /** 立项课程 WID; this is the KCLXID used by the registration save endpoint. */
  WID: string;
  /** 立项课程名称 (e.g. 思想道德与法治实践课) */
  KCLXMC?: string;
  /** 学年 (e.g. 2026) */
  XN?: string;
  /** 学期 (e.g. 1) */
  XQ?: string;
  /** 课程类型字典值; 10 = 思想道德与法治实践课 */
  KCLX?: string;
  KCLX_DISPLAY?: string;
  /** 报名开始/结束时间 */
  BMKSSJ?: string;
  BMJSSJ?: string;
  /** 剩余报名人数 / 最大报名人数 */
  SYBMRS?: string;
  ZDBMRS?: string;
  /** 开课时间 */
  KKSJ?: string;
  /** 是否需要报名材料 (SFXYBMCL=1 表示需要) */
  SFXYBMCL?: string;
  /** 班级/备注等扩展字段 */
  BJ?: string;
  BZ?: string;
  [key: string]: unknown;
}

/** Row from `T_XG_NKD_SYJY_KCBM_QUERY.do` (报名记录). */
export interface SyjyRegistrationRow {
  /** 报名记录 WID (different from KCLXID). */
  WID: string;
  /** 学号 */
  XSID?: string;
  /** 立项课程 WID */
  KCLXID?: string;
  /** 报名状态: 1 待确认 / 3 已通过; BMZT_DISPLAY carries the Chinese label. */
  BMZT?: string;
  BMZT_DISPLAY?: string;
  /** 报名时间 */
  BMSJ?: string;
  /** 审核时间 */
  BMSHSJ?: string;
  /** 未通过原因 */
  BMWTGYY?: string;
  /** 实践类型: 1 校内实践 / 2 校外实践 (SJLX_DISPLAY). */
  SJLX?: string;
  SJLX_DISPLAY?: string;
  /** 实践天数 */
  SJTS?: string;
  /** 校内实践内容字典值: 3 = 校园活动 (XNSJNR_DISPLAY). */
  XNSJNR?: string;
  /** 校外实践内容字典值 */
  XWSJNR?: string;
  /** 实践内容描述 (free text). */
  SJNRMS?: string;
  /** 报名材料附件 URL; null when SFXYBMCL=2. */
  BMCL?: string | null;
  BZ?: string;
  [key: string]: unknown;
}

export interface SyjyRegistrationInput {
  /** Client-generated UUID for the new registration row (or an existing row WID when editing). */
  WID?: string;
  /** Course-project WID (from SyjyCourseRow.WID). */
  KCLXID: string;
  /** Student id; the server normally binds this from the session as well. */
  XSID: string;
  /** 1 校内实践, 2 校外实践. */
  SJLX: string;
  /** Practice days, string form. */
  SJTS: string;
  /** 校内实践内容 dictionary value (3 = 校园活动). */
  XNSJNR?: string;
  /** 校外实践内容 dictionary value. */
  XWSJNR?: string;
  /** 实践内容描述. */
  SJNRMS: string;
  BZ?: string;
  /** New records use BMZT=1 (待确认). */
  BMZT?: string;
  /** Registration timestamp. */
  BMSJ?: string;
}

/** Row from `zytj/zytj.do` (作业提交 list, visible after registration is approved). */
export interface SyjyAssignmentRow {
  /** 课程作业ID; the value sent back as WID on submission save. */
  WID: string;
  /** 课程ID (立项课程 WID). */
  KCID?: string;
  /** 立项课程名称 */
  KCLXMC?: string;
  /** 学生学号 */
  XSID?: string;
  /** 姓名 */
  XM?: string;
  /** 学年 / 学期 / 课程选择 */
  XN?: string;
  XQ?: string;
  KCLX?: string;
  /** 作业附件 URL */
  ZYFJ?: string;
  /** 提交时间 */
  TJSJ?: string;
  /** 更改时间 */
  GGSJ?: string;
  /** 作业提交截止时间 */
  KHKSSJ?: string;
  /** 作业提交开始/结束时间 */
  ZYTJKSSJ?: string;
  ZYTJJSSJ?: string;
  /** 备注 / 报名时间 / 最大报名人数 */
  BZ?: string;
  BMSJ?: string;
  ZDBMRS?: string;
  /** 评分字段: 公告时间/结果/分数/等级/评语/评分人/评分时间 */
  CJGBSJ?: string;
  ZHKHJG?: string;
  PDFS?: string;
  PDDJ?: string;
  PDJG?: string;
  PY?: string;
  PFR?: string;
  PFSJ?: string;
  [key: string]: unknown;
}

export interface SyjySubmissionInput {
  /** Uploaded file URL returned by uploadBigFile (content.url). */
  ZYFJ: string;
  /** zytj row WID (课程作业ID). */
  WID: string;
  /** Submit timestamp, e.g. 2026-12-21 22:00:00. */
  TJSJ: string;
  BZ?: string;
}

export interface SyjySubmissionRow {
  WID?: string;
  KCID?: string;
  XSID?: string;
  ZYFJ?: string;
  TJSJ?: string;
  GGSJ?: string;
  BZ?: string;
  [key: string]: unknown;
}

export interface SyjyMaterialRow {
  WID?: string;
  ZLBT?: string;
  FJ?: string;
  [key: string]: unknown;
}

/** Structural subset of EhallSession used by this client (keeps tests transport-free). */
export interface SyjySession {
  readonly sid: string;
  getJson(path: string): Promise<unknown>;
  postJsonOrEmpty(path: string, data?: Record<string, string | number>): Promise<unknown>;
  serviceFetch(path: string, init?: RequestInit): Promise<Response>;
}

/** Protocol client for the 书院教育 (syjy) application. */
export class SyjyClient {
  private roleEnsured = false;

  public constructor(private readonly session: SyjySession) {}

  /** Activates the student role once per session; returns the role id used. */
  public async ensureRole(): Promise<string> {
    if (this.roleEnsured) return SYJY_STUDENT_ROLE_ID;
    const config = asRecord(await this.session.getJson(SYJY_ENDPOINTS.appConfig));
    const header = asRecord(config.HEADER);
    const dropMenu = asRecords(header.dropMenu);
    const role = dropMenu.find((entry) => entry.active === true && stringValue(entry.id))
      ?? dropMenu.find((entry) => stringValue(entry.id));
    const roleId = stringValue(role?.id) || SYJY_STUDENT_ROLE_ID;
    const activate = asRecord(await this.session.getJson(SYJY_ENDPOINTS.changeAppRole(roleId)));
    if (activate.success !== true) {
      throw new CliError("The syjy application role could not be activated.", "SERVICE_REJECTED", 1, { role: roleId });
    }
    this.roleEnsured = true;
    return roleId;
  }

  public async courses(pageSize = 100, pageNumber = 1): Promise<SyjyListResult<SyjyCourseRow>> {
    await this.ensureRole();
    const payload = await this.session.postJsonOrEmpty(SYJY_ENDPOINTS.courseRegistrationList, {
      pageSize,
      pageNumber,
      querySetting: JSON.stringify([]),
    });
    return parseSyjyTable<SyjyCourseRow>(payload, "kcbm", "course registration list");
  }

  public async registrations(
    querySetting: readonly SyjyQueryCondition[] = [],
    pageSize = 100,
    pageNumber = 1,
  ): Promise<SyjyListResult<SyjyRegistrationRow>> {
    await this.ensureRole();
    const payload = await this.session.postJsonOrEmpty(SYJY_ENDPOINTS.courseRegistrationQuery, {
      pageSize,
      pageNumber,
      querySetting: JSON.stringify(querySetting),
    });
    return parseSyjyTable<SyjyRegistrationRow>(payload, "T_XG_NKD_SYJY_KCBM_QUERY", "registration query");
  }

  public async saveRegistration(input: SyjyRegistrationInput): Promise<unknown> {
    await this.ensureRole();
    const fields: Record<string, string | number> = { ...input } as Record<string, string | number>;
    if (!fields.WID) fields.WID = randomUUID();
    if (!fields.BMZT) fields.BMZT = "1";
    const payload = await this.session.postJsonOrEmpty(SYJY_ENDPOINTS.courseRegistrationSave, fields);
    assertSyjyCodeZero(payload, "registration save");
    return payload;
  }

  public async seats(kclxid: string): Promise<number | undefined> {
    await this.ensureRole();
    const payload = await this.session.postJsonOrEmpty(SYJY_ENDPOINTS.courseSeats, { WID: kclxid });
    const rows = parseSyjyTable<Record<string, unknown>>(payload, "sybmrs", "course seats").rows;
    return numberValue(rows[0]?.SYBMRS);
  }

  public async eligibility(kclx: string): Promise<SyjyListResult<Record<string, unknown>>> {
    await this.ensureRole();
    const payload = await this.session.postJsonOrEmpty(SYJY_ENDPOINTS.eligibility, { KCLX: kclx });
    return parseSyjyTable<Record<string, unknown>>(payload, "pdxssfyjtgtlxkh", "eligibility check");
  }

  public async studentProfile(studentId: string): Promise<SyjyListResult<Record<string, unknown>>> {
    await this.ensureRole();
    const querySetting: SyjyQueryCondition[] = [{
      name: "XSBH", value: studentId, linkOpt: "AND", builder: "equal",
    }];
    const payload = await this.session.postJsonOrEmpty(SYJY_ENDPOINTS.studentProfile, {
      pageSize: 10,
      pageNumber: 1,
      querySetting: JSON.stringify(querySetting),
    });
    return parseSyjyTable<Record<string, unknown>>(payload, "V_XG_NKD_XSJBXX_QUERY", "student profile");
  }

  public async assignments(pageSize = 100, pageNumber = 1): Promise<SyjyListResult<SyjyAssignmentRow>> {
    await this.ensureRole();
    const payload = await this.session.postJsonOrEmpty(SYJY_ENDPOINTS.assignmentList, {
      pageSize,
      pageNumber,
      querySetting: JSON.stringify([]),
    });
    return parseSyjyTable<SyjyAssignmentRow>(payload, "zytj", "assignment list");
  }

  public async submissions(
    querySetting: readonly SyjyQueryCondition[] = [],
    pageSize = 100,
    pageNumber = 1,
  ): Promise<SyjyListResult<SyjySubmissionRow>> {
    await this.ensureRole();
    const payload = await this.session.postJsonOrEmpty(SYJY_ENDPOINTS.assignmentQuery, {
      pageSize,
      pageNumber,
      querySetting: JSON.stringify(querySetting),
    });
    return parseSyjyTable<SyjySubmissionRow>(payload, "T_XG_NKD_SYJY_ZYTJJL_QUERY", "submission query");
  }

  public async materials(pageSize = 100, pageNumber = 1): Promise<SyjyListResult<SyjyMaterialRow>> {
    await this.ensureRole();
    const payload = await this.session.postJsonOrEmpty(SYJY_ENDPOINTS.materialList, {
      pageSize,
      pageNumber,
      querySetting: JSON.stringify([]),
    });
    return parseSyjyTable<SyjyMaterialRow>(payload, "zl", "material list");
  }

  /**
   * Uploads an assignment file to the shared ehall file API. The API returns
   * `{status:0, message:"文件上传成功", content:{url:"..."}}`; the URL is later
   * stored as ZYFJ through saveSubmission.
   *
   * Caller is responsible for the filename convention (studentId + course name + extension).
   */
  public async uploadAssignment(
    filename: string,
    data: Uint8Array,
    contentType = "application/octet-stream",
  ): Promise<string> {
    const form = new FormData();
    form.append("filename", filename);
    form.append("file", new Blob([data], { type: contentType }), filename);
    let response: Response;
    try {
      response = await fetch(SYJY_ENDPOINTS.uploadFile, {
        method: "POST",
        body: form,
        headers: { "user-agent": USER_AGENT },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new CliError("Assignment upload failed before a response.", "NETWORK_ERROR", 1, {
        cause: error instanceof Error ? error.message : String(error),
      });
    }
    if (!response.ok) {
      throw new CliError("Assignment upload returned a non-success HTTP status.", "SERVICE_HTTP_ERROR", 1, {
        status: response.status,
      });
    }
    const payload = asRecord(await response.json());
    if (payload.status !== 0 && payload.status !== "0") {
      throw new CliError("Assignment upload was rejected by the file API.", "SERVICE_REJECTED", 1, {
        status: payload.status,
        message: stringValue(payload.message),
      });
    }
    const url = stringValue(asRecord(payload.content).url);
    if (!url) throw new CliError("Assignment upload response did not include a URL.", "SERVICE_PROTOCOL_ERROR", 1, {});
    return url;
  }

  public async saveSubmission(input: SyjySubmissionInput): Promise<unknown> {
    await this.ensureRole();
    const payload = await this.session.postJsonOrEmpty(SYJY_ENDPOINTS.assignmentSave, {
      ZYFJ: input.ZYFJ,
      WID: input.WID,
      TJSJ: input.TJSJ,
      ...(input.BZ ? { BZ: input.BZ } : {}),
    });
    assertSyjyCodeZero(payload, "assignment save");
    return payload;
  }
}

function parseSyjyTable<T>(payload: unknown, key: string, context: string): SyjyListResult<T> {
  assertSyjyCodeZero(payload, context);
  const table = asRecord(asRecord(asRecord(payload).datas)[key]);
  const rows = asRecords(table.rows) as unknown as T[];
  return {
    totalSize: numberValue(table.totalSize) ?? rows.length,
    rows,
  };
}

function assertSyjyCodeZero(payload: unknown, context: string): void {
  const record = asRecord(payload);
  if (record.code === undefined) {
    throw new CliError(`Unexpected ${context} response shape.`, "SERVICE_PROTOCOL_ERROR", 1, { context });
  }
  if (String(record.code) !== "0") {
    throw new CliError(`The syjy service rejected the ${context} request.`, "SERVICE_REJECTED", 1, {
      context,
      code: record.code,
      message: stringValue(record.msg),
    });
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is Record<string, unknown> =>
      entry !== null && typeof entry === "object" && !Array.isArray(entry))
    : [];
}

function stringValue(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function numberValue(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}
