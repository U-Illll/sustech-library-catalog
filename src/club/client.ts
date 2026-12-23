import { CliError } from "../core/errors.js";
import { EhallSession } from "../leave/auth.js";

/** The student-club management application (xgstgl) inside the xgxsfw ehall deployment. */
export const EHALL_CLUB_APP_ID = "5952947137384213";
export const EHALL_CLUB_APP_NAME = "xgstgl";

const SWS = "/xgxsfw/sys/swpubapp";
const CLUB_ROOT = "/xgxsfw/sys/xgstgl";
const PAGE_SIZE = 500;

export interface ClubRecord {
  WID: string;
  STMC?: string;
  STJC?: string;
  STYWM?: string;
  STLX?: string;
  STLX_DISPLAY?: string;
  STXZ?: string;
  STXZ_DISPLAY?: string;
  STJJ?: string;
  XYCN?: string;
  JFGL?: string;
  STQH?: string;
  STEMAIL?: string;
  STLOGO?: string;
  /** 社团章程 (rich text). */
  STZC?: string;
  /** 附件. */
  FJ?: string;
  STBH?: string;
  STXJ?: string;
  STXJ_DISPLAY?: string;
  STDQZT?: string;
  STDQZT_DISPLAY?: string;
  STCLRQ?: string;
  FZRXH?: string;
  CREATE_DATE?: string;
  MODIFY_DATE?: string;
  [key: string]: unknown;
}

export interface ClubPage {
  totalSize: number;
  rows: Record<string, unknown>[];
}

export interface ClubMembersResult extends ClubPage {}

export interface ClubAdvisorsResult extends ClubPage {}

export interface ClubCompleteness {
  hasLeader: boolean;
  hasIntro: boolean;
  hasEnglishName: boolean;
  hasGroup: boolean;
  hasEmail: boolean;
  hasLogo: boolean;
  hasCharter: boolean;
  hasCode: boolean;
  hasRating: boolean;
  hasMembers: boolean;
  hasAdvisors: boolean;
  hasAnnualReview: boolean;
}

export interface ClubDetail {
  club: ClubRecord;
  members: { total: number };
  advisors: Record<string, unknown>[];
  annualReviews: Record<string, unknown>[];
  completeness: ClubCompleteness;
  missing: string[];
}

export interface ClubMineResult {
  managed: ClubRecord[];
  pendingApplication: Record<string, unknown>[];
}

/** Read-only protocol client for the ehall student-club management application (xgstgl). */
export class ClubClient {
  private roleEnsured = false;
  private cachedClubs: ClubRecord[] | undefined;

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
      throw new CliError(`The club service rejected the ${context} request.`, "SERVICE_REJECTED", 1, {
        context,
        code: typeof record.code === "string" ? record.code : undefined,
        message: typeof record.msg === "string" ? record.msg : undefined,
      });
    }
    return record;
  }

  private async queryPage(module: "sqclst" | "stns" | "dbgl" | "stxx", action: string, data: Record<string, string | number>): Promise<ClubPage> {
    const payload = await this.session.postJsonOrEmpty(`${CLUB_ROOT}/modules/${module}/${action}.do`, data);
    this.assertCodeZero(payload, action);
    const envelope = (payload as { datas?: Record<string, { totalSize?: number; rows?: unknown[] }> }).datas?.[action];
    if (!envelope || !Array.isArray(envelope.rows)) {
      throw new CliError(`Unexpected datas envelope for ${action}.`, "SERVICE_PROTOCOL_ERROR", 1, { action });
    }
    return {
      totalSize: Number(envelope.totalSize ?? envelope.rows.length),
      rows: envelope.rows as Record<string, unknown>[],
    };
  }

  /** Activates the student role for the club application once per session. */
  public async ensureRole(): Promise<void> {
    if (this.roleEnsured) return;
    const config = (await this.session.postJsonOrEmpty(
      `${SWS}/indexmenu/getAppConfig.do?appId=${EHALL_CLUB_APP_ID}&appName=${EHALL_CLUB_APP_NAME}`,
    )) as { HEADER?: { dropMenu?: { id?: string; active?: boolean }[] } };
    const menu = config?.HEADER?.dropMenu ?? [];
    const role = menu.find((entry) => entry.active === true && entry.id) ?? menu.find((entry) => entry.id);
    if (!role?.id) {
      throw new CliError("The club application did not expose an assignable role.", "SERVICE_PROTOCOL_ERROR", 1, {});
    }
    const activate = (await this.session.postJsonOrEmpty(
      `/xgxsfw/sys/funauthapp/api/changeAppRole/${EHALL_CLUB_APP_NAME}/${role.id}.do`,
    )) as { success?: boolean };
    if (activate?.success !== true) {
      throw new CliError("The club application role could not be activated.", "SERVICE_REJECTED", 1, { role: role.id });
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

  /** All registered club records (`T_XG_NKD_STGL_STXX_QUERY`), following pagination. */
  public async listClubs(options: { refresh?: boolean } = {}): Promise<ClubRecord[]> {
    if (this.cachedClubs && !options.refresh) return this.cachedClubs;
    const rows: ClubRecord[] = [];
    for (let page = 1; page <= 40; page += 1) {
      const result = await this.queryPage("sqclst", "T_XG_NKD_STGL_STXX_QUERY", {
        pageNumber: page,
        pageSize: PAGE_SIZE,
      });
      const chunk = result.rows as unknown as ClubRecord[];
      rows.push(...chunk);
      if (chunk.length === 0 || rows.length >= result.totalSize) break;
    }
    this.cachedClubs = rows;
    return rows;
  }

  /** Resolves a club argument (WID, exact name/short name, or unique substring) to one record. */
  public async resolveClub(query: string): Promise<ClubRecord> {
    const needle = query.trim();
    if (!needle) throw new CliError("A club name or id is required.", "USAGE_ERROR", 2, {});
    const clubs = await this.listClubs();
    const exact = clubs.find((club) => String(club.WID).toLowerCase() === needle.toLowerCase());
    if (exact) return exact;
    const lower = needle.toLowerCase();
    const nameMatches = clubs.filter((club) =>
      [club.STMC, club.STJC, club.STYWM].some((value) => typeof value === "string" && value.trim().toLowerCase() === lower),
    );
    const candidates = nameMatches.length > 0
      ? nameMatches
      : clubs.filter((club) =>
        [club.STMC, club.STJC, club.STYWM].some((value) => typeof value === "string" && value.toLowerCase().includes(lower)),
      );
    if (candidates.length === 1) return candidates[0]!;
    if (candidates.length === 0) {
      throw new CliError(`No club matched "${needle}".`, "CLUB_NOT_FOUND", 1, { query: needle });
    }
    throw new CliError(
      `"${needle}" matched ${candidates.length} clubs; pass a more specific name or the WID.`,
      "CLUB_AMBIGUOUS",
      2,
      { candidates: candidates.slice(0, 12).map((club) => ({ WID: club.WID, name: club.STMC, shortName: club.STJC })) },
    );
  }

  /** 社团成员 list (`T_XG_NKD_STGL_STCY_QUERY`), including 已退社/待确认 rows the server returns. */
  public async members(stid: string, pageSize = 200): Promise<ClubMembersResult> {
    return this.queryPage("sqclst", "T_XG_NKD_STGL_STCY_QUERY", {
      STID: stid,
      pageNumber: 1,
      pageSize,
    });
  }

  /** 社团指导老师 list (`T_XG_NKD_STGL_STZDLS_QUERY`). Empty means no advisor record. */
  public async advisors(stid: string): Promise<ClubAdvisorsResult> {
    return this.queryPage("sqclst", "T_XG_NKD_STGL_STZDLS_QUERY", {
      STID: stid,
      pageNumber: 1,
      pageSize: 100,
    });
  }

  /** 社团年审 rows (`T_XG_NKD_STGL_STNS_QUERY`); the endpoint returns the whole list, so filter locally. */
  public async annualReviews(club: ClubRecord): Promise<Record<string, unknown>[]> {
    const result = await this.queryPage("stns", "T_XG_NKD_STGL_STNS_QUERY", {
      pageNumber: 1,
      pageSize: PAGE_SIZE,
    });
    const name = typeof club.STMC === "string" ? club.STMC : "";
    const code = typeof club.STBH === "string" ? club.STBH : "";
    return result.rows.filter((row) => {
      const rowName = typeof row.STMC === "string" ? row.STMC : "";
      const rowCode = typeof row.STBH === "string" ? row.STBH : "";
      return (name !== "" && rowName === name) || (code !== "" && rowCode === code);
    });
  }

  /** Current 社长 record(s) (`T_XG_NKD_STGL_STMANAGE_QUERY` with DQZT=0) plus in-progress application. */
  public async mine(): Promise<ClubMineResult> {
    const managed = await this.queryPage("sqclst", "T_XG_NKD_STGL_STMANAGE_QUERY", {
      DQZT: "0",
      pageNumber: 1,
      pageSize: 100,
    });
    const pending = await this.queryPage("sqclst", "sqst_cxdtjstsj", {});
    return {
      managed: managed.rows as unknown as ClubRecord[],
      pendingApplication: pending.rows,
    };
  }

  /** One shot club profile: record + member count + advisors + annual reviews + field completeness. */
  public async detail(query: string): Promise<ClubDetail> {
    const club = await this.resolveClub(query);
    const members = await this.queryPage("sqclst", "T_XG_NKD_STGL_STCY_QUERY", {
      STID: club.WID,
      pageNumber: 1,
      pageSize: 1,
    });
    const advisors = await this.advisors(club.WID);
    const annualReviews = await this.annualReviews(club);
    const completeness = clubCompleteness(club, members.totalSize, advisors.totalSize, annualReviews.length);
    const missing = describeMissing(completeness);
    return {
      club,
      members: { total: members.totalSize },
      advisors: advisors.rows,
      annualReviews,
      completeness,
      missing,
    };
  }

  /** Form POST against a club write endpoint; validates `code`/`success` when present. */
  public async postForm(path: string, data: Record<string, string | number>): Promise<Record<string, unknown>> {
    const payload = await this.session.postJsonOrEmpty(path, data);
    if (typeof payload !== "object" || payload === null) {
      throw new CliError(`Unexpected ${path} response.`, "SERVICE_PROTOCOL_ERROR", 1, { path });
    }
    const record = payload as Record<string, unknown>;
    if (record.code !== undefined && record.code !== "0") {
      throw new CliError(`The club service rejected ${path}.`, "SERVICE_REJECTED", 1, {
        path,
        code: typeof record.code === "string" ? record.code : String(record.code),
        message: typeof record.msg === "string" ? record.msg : undefined,
      });
    }
    if (record.success === false) {
      throw new CliError(`The club service rejected ${path}.`, "SERVICE_REJECTED", 1, { path });
    }
    return record;
  }

  /** Current student profile as returned by the club app (`Util/getMyInfo.do`). */
  public async myInfo(): Promise<Record<string, unknown>> {
    const payload = await this.session.postJsonOrEmpty(`${CLUB_ROOT}/Util/getMyInfo.do`);
    if (typeof payload !== "object" || payload === null) {
      throw new CliError("Unexpected Util/getMyInfo.do response.", "SERVICE_PROTOCOL_ERROR", 1, {});
    }
    return payload as Record<string, unknown>;
  }

  /** 我的申请记录 (`stxx_cxwsqjrdst`): LB=1 入社申请, LB=2 退社申请. */
  public async myApplications(lb: "1" | "2"): Promise<Record<string, unknown>[]> {
    const result = await this.queryPage("stxx", "stxx_cxwsqjrdst", { LB: lb, pageNumber: 1, pageSize: 100 });
    return result.rows;
  }

  /** Flow state of a founding application (`STSQCL/getFlowCache.do`). */
  public async flowCache(stid: string): Promise<unknown> {
    return this.session.postJsonOrEmpty(`${CLUB_ROOT}/STSQCL/getFlowCache.do`, { WID: stid });
  }
}

export function clubCompleteness(
  club: ClubRecord,
  memberTotal: number,
  advisorTotal: number,
  annualReviewCount: number,
): ClubCompleteness {
  const filled = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";
  return {
    hasLeader: filled(club.FZRXH),
    hasIntro: filled(club.STJJ),
    hasEnglishName: filled(club.STYWM),
    hasGroup: filled(club.STQH),
    hasEmail: filled(club.STEMAIL),
    hasLogo: filled(club.STLOGO),
    hasCharter: filled(club.STZC),
    hasCode: filled(club.STBH),
    hasRating: filled(club.STXJ),
    hasMembers: memberTotal > 0,
    hasAdvisors: advisorTotal > 0,
    hasAnnualReview: annualReviewCount > 0,
  };
}

export function describeMissing(completeness: ClubCompleteness): string[] {
  const missing: string[] = [];
  if (!completeness.hasLeader) missing.push("leader");
  if (!completeness.hasIntro) missing.push("intro");
  if (!completeness.hasEnglishName) missing.push("englishName");
  if (!completeness.hasGroup) missing.push("group");
  if (!completeness.hasEmail) missing.push("email");
  if (!completeness.hasLogo) missing.push("logo");
  if (!completeness.hasCharter) missing.push("charter");
  if (!completeness.hasMembers) missing.push("members");
  if (!completeness.hasAdvisors) missing.push("advisor");
  if (!completeness.hasAnnualReview) missing.push("annualReview");
  if (!completeness.hasCode) missing.push("clubCode");
  if (!completeness.hasRating) missing.push("rating");
  return missing;
}
