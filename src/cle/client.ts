import { CliError } from "../core/errors.js";
import type { EhallSession } from "../leave/auth.js";

/**
 * Language-centre tutoring (CLE, `语言辅导`) inside ehall's dxggyw deployment.
 *
 * The app (`CleApi.kt`) reads this through a WebView because the EMAP model
 * endpoints answer 403 until the page's own scripts have run. The page scripts
 * only issue a fixed series of read-only GETs; replaying that warm-up sequence
 * over the same authenticated session makes the model endpoints answer JSON.
 *
 * Model endpoints (EMAP envelope `{code, datas:{<MODEL>:{rows}}}`):
 *   - `T_NKD_YYZX_XSYY_QUERY`  my reservations
 *   - `T_NKD_YYZX_FWPZ_QUERY`  service configuration (`SFZZSY=1` → term config + quota)
 */
export const CLE_APP_INDEX = "https://ehall.sustech.edu.cn/dxggyw/sys/yyzxyy/*default/index.do";
const CLE_PREFIX = "/dxggyw/sys/yyzxyy";
const CLE_WARMUP = [
  "/dxggyw/sys/swpubapp/userinfo/getConfigUserInfo.do",
  "/dxggyw/sys/funauthapp/api/getAppConfig/yyzxyy-5480576512360631.do",
  "/dxggyw/i18n.do",
  "/dxggyw/sys/emappagelog/config/yyzxyy.do",
  `${CLE_PREFIX}/modules/fwyy/T_NKD_YYZX_FWPZ_QUERY.do`,
  `${CLE_PREFIX}/educational/getCurrentSchoolSemester.do`,
  `${CLE_PREFIX}/modules/fwyy/T_NKD_YYZX_SKSJB_QUERY.do`,
  `${CLE_PREFIX}/modules/fwyy/hqyycs.do`,
  `${CLE_PREFIX}/modules/fwyy/hqxzkcb.do`,
] as const;

export const CLE_MODELS = {
  reservation: "T_NKD_YYZX_XSYY_QUERY",
  configuration: "T_NKD_YYZX_FWPZ_QUERY",
} as const;

export interface CleReservation {
  id: string;
  teacher: string;
  serviceType: string;
  room: string;
  date: string;
  time: string;
  topic: string;
  status: string;
}

export interface CleQuota {
  /** ZDYYCS — how many reservations the semester allows. */
  allowedPerSemester: number;
  /** YQPJ_DISPLAY / YQPJ — whether reservations are open for the term. */
  openForReservation: string;
  semester: string;
  /** FWKSRQ / FWJSRQ — service window shown on the configuration row. */
  windowStart: string;
  windowEnd: string;
  rows: number;
}

export interface CleSessionConfigOptions {
  sessionCache?: { configDir?: string };
}

export function cleSessionConfig(options: CleSessionConfigOptions = {}) {
  return {
    serviceUrl: CLE_APP_INDEX,
    ...(options.sessionCache ? { sessionCache: options.sessionCache } : {}),
    cacheScope: "https://ehall.sustech.edu.cn/dxggyw/sys/yyzxyy",
  };
}

export class CleClient {
  private ready = false;

  public constructor(private readonly session: EhallSession) {}

  /** Replays the page's own GET sequence; required before model endpoints stop answering 403. */
  public async bootstrap(): Promise<void> {
    if (this.ready) return;
    await this.session.login();
    for (const path of CLE_WARMUP) {
      try {
        const response = await this.session.serviceFetch(path, {
          method: "GET",
          headers: {
            "x-requested-with": "XMLHttpRequest",
            accept: "application/json, text/javascript, */*; q=0.01",
            referer: CLE_APP_INDEX,
          },
        });
        await response.text();
      } catch {
        // Warm-up steps are best-effort; the model request below is the real check.
      }
    }
    this.ready = true;
  }

  public async reservations(): Promise<CleReservation[]> {
    return parseCleReservationsPayload(await this.modelPayload(CLE_MODELS.reservation));
  }

  public async quota(): Promise<CleQuota> {
    return parseCleQuotaPayload(await this.modelPayload(CLE_MODELS.configuration, { SFZZSY: "1" }));
  }

  /** Returns the raw EMAP envelope; exported parsers do the field mapping so they can be unit-tested. */
  public async modelPayload(model: string, extra: Record<string, string> = {}): Promise<unknown> {
    await this.bootstrap();
    const query = new URLSearchParams({ pageSize: "100", pageNumber: "1", ...extra });
    const path = `${CLE_PREFIX}/modules/fwyy/${model}.do?${query.toString()}`;
    const response = await this.session.serviceFetch(path, {
      method: "GET",
      headers: {
        "x-requested-with": "XMLHttpRequest",
        accept: "application/json, */*",
        referer: CLE_APP_INDEX,
      },
    });
    const text = await response.text();
    if (!response.ok) {
      throw new CliError("The language-centre model endpoint did not answer.", "CLE_HTTP_ERROR", 1, {
        model,
        status: response.status,
      });
    }
    let payload: unknown;
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      throw new CliError("The language-centre model returned non-JSON; the E-Hall session may not be accepted.", "CLE_PROTOCOL_ERROR", 1, { model });
    }
    const record = asRecord(payload);
    const code = firstText(record, "code");
    if (code && code !== "0") {
      throw new CliError("The language-centre model request was rejected.", "CLE_REQUEST_REJECTED", 1, {
        model,
        code,
        message: firstText(record, "msg", "message"),
      });
    }
    return payload;
  }
}

export function parseCleReservationsPayload(payload: unknown): CleReservation[] {
  const rows = modelRows(payload, CLE_MODELS.reservation);
  return rows.map((row) => ({
    id: firstText(row, "WID", "ID", "YYID"),
    teacher: firstText(row, "JSXM", "JSRXM", "TeacherName"),
    serviceType: firstText(row, "FWZYMXMC", "FWZYMC", "ServiceName"),
    room: firstText(row, "JYDD", "ROOM", "RoomName"),
    date: firstText(row, "YYRQ", "ReserveDate"),
    time: firstText(row, "YYSJ", "SKSJ", "TimeRange"),
    topic: firstText(row, "YYSM", "Topic"),
    status: firstText(row, "YYZT_DISPLAY", "YYZTMC", "ZTMC", "Status"),
  }));
}

export function parseCleQuotaPayload(payload: unknown): CleQuota {
  const rows = modelRows(payload, CLE_MODELS.configuration);
  let allowed = 0;
  for (const row of rows) {
    const value = Number(row.ZDYYCS);
    if (Number.isFinite(value) && value > allowed) allowed = Math.trunc(value);
  }
  const row = rows[0] ?? {};
  return {
    allowedPerSemester: allowed,
    openForReservation: firstText(row, "YQPJ_DISPLAY", "YQPJ"),
    semester: firstText(row, "PZMC", "XN_DISPLAY", "XN"),
    windowStart: firstText(row, "FWKSRQ"),
    windowEnd: firstText(row, "FWJSRQ"),
    rows: rows.length,
  };
}

function modelRows(payload: unknown, model: string): Array<Record<string, unknown>> {
  const record = asRecord(payload);
  const datas = asRecord(record.datas);
  const block = asRecord(datas[model]);
  const rows = Array.isArray(block.rows) ? block.rows : [];
  return rows.map((row) => asRecord(row));
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function firstText(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") return String(value).trim();
  }
  return "";
}
