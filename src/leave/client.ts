import { CliError } from "../core/errors.js";
import { EHALL_LEAVE_APP_ID, EHALL_LEAVE_APP_NAME, EhallSession } from "./auth.js";

const SWS = "/xgxsfw/sys/swpubapp";
const LEAVE_ROOT = "/xgxsfw/sys/qjgl";

export interface LeaveIdentity {
  sid: string;
  name: string;
  college: string;
}

export interface LeaveSemester {
  xnxqh: string;
  beginDate: string;
}

export interface LeaveCourse {
  KCMC: string;
  KCSJ: string;
  KKZCMX: string;
  JSXM: string;
  JX0404ID: string;
}

export interface LeaveStats {
  countTime: number;
  countDay: number;
  thingDay: number;
  sickDay: number;
  otherDay: number;
}

export interface LeaveStudentInfo {
  XH: string;
  XM: string;
  DWJC: string;
  BJMC: string;
  SJH?: string;
  DZXX?: string;
}

export interface LeaveSubmitFields {
  QJDLX: string;
  QJLX: string;
  QJKSSJ: string;
  QJJSSJ: string;
  QJTS: string;
  QJSY: string;
  JQLXRXM: string;
  JQLXRDH: string;
  QJLCLX: number;
  WID: string;
  PJZT: string;
  LJQJTS: number;
  courseStr: string;
  courseInfoStr: string;
  XH: string;
}

export interface LeaveUploadResult {
  url: string;
}

/** Protocol-level client for the student-leave application (qjgl) inside the xgxsfw deployment. */
export class LeaveClient {
  private roleEnsured = false;

  public constructor(private readonly session: EhallSession) {}

  /** The student id bound to this session (same value as `pageMeta.params.userId`). */
  public currentSid(): string {
    return this.session.sid;
  }

  private assertCodeZero(payload: unknown, context: string): Record<string, unknown> {
    if (typeof payload !== "object" || payload === null) {
      throw new CliError(`Unexpected ${context} response shape.`, "SERVICE_PROTOCOL_ERROR", 1, { context });
    }
    const record = payload as Record<string, unknown>;
    if (record.code !== "0") {
      throw new CliError(`The leave service rejected the ${context} request.`, "SERVICE_REJECTED", 1, {
        context,
        code: typeof record.code === "string" ? record.code : undefined,
        message: typeof record.msg === "string" ? record.msg : undefined,
      });
    }
    return record;
  }

  private pickRows(payload: unknown, key: string): Record<string, unknown>[] {
    const record = payload as { datas?: Record<string, { rows?: unknown[] }> } | null;
    const rows = record?.datas?.[key]?.rows;
    if (!Array.isArray(rows)) {
      throw new CliError("Unexpected datas envelope in the leave service response.", "SERVICE_PROTOCOL_ERROR", 1, { key });
    }
    return rows as Record<string, unknown>[];
  }

  public async identity(): Promise<LeaveIdentity> {
    const payload = await this.session.postJsonOrEmpty(
      `${SWS}/userinfo/getConfigUserInfo.do?USERID=${encodeURIComponent(this.session.sid)}`,
    );
    const record = payload as { returnCode?: string; data?: unknown[] };
    const data = record?.data;
    if (!Array.isArray(data) || data.length < 2) {
      throw new CliError("Could not read the ehall user identity.", "SERVICE_PROTOCOL_ERROR", 1, {});
    }
    return { sid: String(data[0]), name: String(data[1]), college: String(data[2] ?? "") };
  }

  /** Activates the student role for the leave application once per session. */
  public async ensureRole(): Promise<void> {
    if (this.roleEnsured) return;
    const config = (await this.session.postJsonOrEmpty(
      `${SWS}/indexmenu/getAppConfig.do?appId=${EHALL_LEAVE_APP_ID}&appName=${EHALL_LEAVE_APP_NAME}`,
    )) as { HEADER?: { dropMenu?: { id?: string; active?: boolean }[] } };
    const menu = config?.HEADER?.dropMenu ?? [];
    const role = menu.find((entry) => entry.active === true && entry.id) ?? menu.find((entry) => entry.id);
    if (!role?.id) {
      throw new CliError("The leave application did not expose an assignable role.", "SERVICE_PROTOCOL_ERROR", 1, {});
    }
    const activate = (await this.session.postJsonOrEmpty(
      `/xgxsfw/sys/funauthapp/api/changeAppRole/${EHALL_LEAVE_APP_NAME}/${role.id}.do`,
    )) as { success?: boolean };
    if (activate?.success !== true) {
      throw new CliError("The leave application role could not be activated.", "SERVICE_REJECTED", 1, { role: role.id });
    }
    const sync = new URLSearchParams({ requestParamStr: JSON.stringify({ ROLEID: role.id }) }).toString();
    await this.session.serviceFetch(`${SWS}/userinfo/setXgCommonAppRole.do`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
        "x-requested-with": "XMLHttpRequest",
      },
      body: sync,
    });
    this.roleEnsured = true;
  }

  public async semester(): Promise<LeaveSemester> {
    const payload = await this.session.postJsonOrEmpty(`${LEAVE_ROOT}/leaveController/getNewSemester.do`);
    this.assertCodeZero(payload, "semester");
    const rows = this.pickRows(payload, "pageAction");
    const first = rows[0];
    if (!first) throw new CliError("No active semester was returned.", "SERVICE_PROTOCOL_ERROR", 1, {});
    return { xnxqh: String(first.XNXQH), beginDate: String(first.QSRQ).slice(0, 10) };
  }

  public async courses(xnxqh: string, sid: string): Promise<LeaveCourse[]> {
    const payload = await this.session.postJsonOrEmpty(`${LEAVE_ROOT}/leaveController/getAllCourseInfo.do`, {
      XNXQ: xnxqh,
      XH: sid,
    });
    const record = payload as { data?: unknown[] };
    if (!Array.isArray(record?.data)) {
      throw new CliError("The course list response was not recognized.", "SERVICE_PROTOCOL_ERROR", 1, {});
    }
    return record.data as LeaveCourse[];
  }

  public async selectWeek(dateIsoDate: string): Promise<number> {
    const payload = await this.session.postJsonOrEmpty(`${LEAVE_ROOT}/leaveController/getSelectWeek.do`, { DATE: dateIsoDate });
    this.assertCodeZero(payload, "week lookup");
    const rows = this.pickRows(payload, "pageAction");
    const week = rows[0]?.ZC;
    if (typeof week !== "number") {
      throw new CliError("The week lookup did not return a numeric week.", "SERVICE_PROTOCOL_ERROR", 1, {});
    }
    return week;
  }

  public async stats(fromIsoDate: string, toIsoDate: string): Promise<LeaveStats> {
    const payload = (await this.session.getJson(
      `${LEAVE_ROOT}/holiday/getStuHolidayInfoWhenView.do?qjkssj=${encodeURIComponent(fromIsoDate)}&qjjssj=${encodeURIComponent(toIsoDate)}`,
    )) as Record<string, unknown>;
    const number = (value: unknown): number => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : 0;
    };
    return {
      countTime: number(payload.countTime),
      countDay: number(payload.countDay),
      thingDay: number(payload.thingDay),
      sickDay: number(payload.sickDay),
      otherDay: number(payload.otherDay),
    };
  }

  public async pendingCount(): Promise<number> {
    const payload = await this.session.postJsonOrEmpty(`${LEAVE_ROOT}/modules/wdqj/cxxssfywxjsj.do`);
    this.assertCodeZero(payload, "pending check");
    const rows = this.pickRows(payload, "cxxssfywxjsj");
    return Number(rows[0]?.num ?? 0);
  }

  public async studentInfo(): Promise<LeaveStudentInfo> {
    const payload = await this.session.postJsonOrEmpty(`${LEAVE_ROOT}/modules/wdqj/cxxsbrjbxx.do`);
    this.assertCodeZero(payload, "student info");
    const rows = this.pickRows(payload, "cxxsbrjbxx");
    const first = rows[0];
    if (!first) throw new CliError("No student profile was returned.", "SERVICE_PROTOCOL_ERROR", 1, {});
    return first as unknown as LeaveStudentInfo;
  }

  /** Submits one leave request; resolves to the raw server acknowledgement. */
  public async submitLeave(fields: LeaveSubmitFields): Promise<Record<string, unknown>> {
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(fields)) body.set(key, String(value));
    const response = await this.session.serviceFetch(`${LEAVE_ROOT}/modules/wdqj/bcxsqjxx.do`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
        "x-requested-with": "XMLHttpRequest",
        accept: "application/json, text/javascript, */*; q=0.01",
      },
      body: body.toString(),
    });
    const text = await response.text();
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new CliError("The leave submission returned non-JSON content.", "SERVICE_PROTOCOL_ERROR", 1, {
        status: response.status,
        bodySample: text.slice(0, 160),
      });
    }
    const record = payload as Record<string, unknown>;
    // Success: {"datas":{"bcxsqjxx":1},"code":"0"} — failures carry a "#E..." code and a msg.
    if (record.code !== "0") {
      throw new CliError("The leave submission was rejected by the server.", "SERVICE_REJECTED", 1, {
        code: typeof record.code === "string" ? record.code : undefined,
        message: typeof record.msg === "string" ? record.msg : undefined,
      });
    }
    return record;
  }

  /** Attaches one uploaded evidence file to the leave request. */
  public async attachEvidence(qjbh: string, imgUrl: string): Promise<void> {
    const payload = await this.session.postJsonOrEmpty(`${LEAVE_ROOT}/leaveController/saveImgUrl.do`, {
      IMGURL: imgUrl,
      QJBH: qjbh,
    });
    const result = (payload as { result?: unknown })?.result;
    if (result !== 0) {
      throw new CliError("The evidence file could not be attached to the leave request.", "SERVICE_REJECTED", 1, {
        result: String(result),
      });
    }
  }

  /** Fires the in-system counsellor notification hook (best effort). */
  public async notify(): Promise<void> {
    await this.session.serviceFetch(`${LEAVE_ROOT}/message/tips.do`, { method: "GET" });
  }

  /** Uploads one evidence file to the campus attachment service and returns its public URL. */
  public static async uploadEvidence(filePath: string): Promise<LeaveUploadResult> {
    const { readFile } = await import("node:fs/promises");
    const { basename } = await import("node:path");
    let data: Buffer;
    try {
      data = await readFile(filePath);
    } catch (error) {
      throw new CliError("Could not read the evidence file.", "ATTACHMENT_UNREADABLE", 2, {
        path: filePath,
        cause: error instanceof Error ? error.message : String(error),
      });
    }
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(data)]), basename(filePath));
    let response: Response;
    try {
      response = await fetch("https://sims-wechat.sustech.edu.cn/fileApi/uploadBigFile", {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      throw new CliError("Could not reach the attachment service.", "NETWORK_ERROR", 1, {
        cause: error instanceof Error ? error.message : String(error),
      });
    }
    const text = await response.text();
    let payload: { status?: number; message?: string; content?: { url?: string } };
    try {
      payload = JSON.parse(text);
    } catch {
      throw new CliError("The attachment service returned non-JSON content.", "SERVICE_PROTOCOL_ERROR", 1, {
        status: response.status,
        bodySample: text.slice(0, 120),
      });
    }
    if (payload.status !== 0 || !payload.content?.url) {
      throw new CliError("The evidence file upload failed.", "SERVICE_REJECTED", 1, {
        message: payload.message ?? `status ${String(payload.status)}`,
      });
    }
    return { url: payload.content.url };
  }
}
