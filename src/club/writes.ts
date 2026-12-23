import { randomUUID } from "node:crypto";
import { CliError } from "../core/errors.js";
import type { ClubClient, ClubRecord } from "./client.js";

const ROOT = "/xgxsfw/sys/xgstgl";

export const CLUB_WRITE_PATHS = {
  saveApplyJoin: `${ROOT}/ClubInfo/saveApplyJoin.do`,
  saveExitClub: `${ROOT}/ClubInfo/saveExitClub.do`,
  sendEmail: `${ROOT}/STSQCL/clubSendEmail.do`,
  submitFounding: `${ROOT}/STSQCL/submit_stxx.do`,
  saveClubInfo: `${ROOT}/modules/sqclst/T_XG_NKD_STGL_STXX_SAVE.do`,
  applyJoinSave: `${ROOT}/modules/sqclst/T_XG_NKD_STGL_APPLY_JOIN_SAVE.do`,
  approvalRecordSave: `${ROOT}/modules/sqclst/T_XG_NKD_STGL_APPRO_RECORD_SAVE.do`,
  inviteMember: `${ROOT}/modules/sqclst/sqst_yqstcy.do`,
  inviteGraduateMember: `${ROOT}/modules/sqclst/sqst_yqstyjscy.do`,
  inviteAdvisor: `${ROOT}/modules/sqclst/sq_tjzdls.do`,
  updateZw: `${ROOT}/modules/sqclst/up_zw.do`,
  deleteMember: `${ROOT}/modules/sqclst/T_XG_NKD_STGL_STCY_DELETE.do`,
  deleteAdvisor: `${ROOT}/modules/sqclst/T_XG_NKD_STGL_STZDLS_DELETE.do`,
  deleteApply: `${ROOT}/modules/sqclst/scyqjl.do`,
} as const;

export interface ClubWriteStep {
  label: string;
  path: string;
  data: Record<string, string | number>;
}

export interface ClubVerification {
  verified: boolean;
  [key: string]: unknown;
}

export interface ClubMutationPlan {
  command: string;
  summary: string;
  steps: ClubWriteStep[];
  details: Record<string, unknown>;
  verify: (client: ClubClient) => Promise<ClubVerification>;
}

function textField(value: unknown): string {
  return typeof value === "string" ? value : value === undefined || value === null ? "" : String(value);
}

async function requireSelf(client: ClubClient): Promise<{ sid: string; name: string }> {
  const info = await client.myInfo();
  const name = typeof info.XM === "string" ? info.XM.trim() : "";
  if (!name) {
    throw new CliError(
      "The club service did not return the student's name from Util/getMyInfo.do.",
      "SERVICE_PROTOCOL_ERROR",
      1,
      {},
    );
  }
  return { sid: client.currentSid(), name };
}

export interface JoinInput {
  intro?: string;
  reason?: string;
}

/** 「加入社团」申请（ClubInfo/saveApplyJoin.do）— mirrors the stxx joinClub form. */
export async function buildJoinPlan(client: ClubClient, club: ClubRecord, input: JoinInput): Promise<ClubMutationPlan> {
  const self = await requireSelf(client);
  const wid = randomUUID();
  const fields: Record<string, string | number> = {
    WID: wid,
    STID: club.WID,
    STBH: textField(club.STBH),
    STMC: textField(club.STMC),
    XH: self.sid,
    XM: self.name,
  };
  if (input.intro) fields.GRJJ = input.intro;
  if (input.reason) fields.RSLY = input.reason;
  if (typeof club.STZC === "string" && club.STZC) fields.STZC = club.STZC;
  return {
    command: "club join",
    summary: `Apply to join ${textField(club.STMC) || club.WID} as ${self.name} (${self.sid})`,
    steps: [{ label: "submit join application", path: CLUB_WRITE_PATHS.saveApplyJoin, data: fields }],
    details: {
      club: { WID: club.WID, name: club.STMC ?? null, shortName: club.STJC ?? null },
      wid,
      self,
      fields,
    },
    verify: async (inner) => {
      const rows = await inner.myApplications("1");
      const hit = rows.find((row) =>
        String(row.WID ?? "") === wid
        || (String(row.STID ?? "") === club.WID && String(row.XH ?? "") === self.sid),
      );
      return { verified: Boolean(hit), applicationCount: rows.length, matched: hit ?? null };
    },
  };
}

/** 「退出社团」申请（ClubInfo/saveExitClub.do）— mirrors the stxx exitClub form. */
export async function buildExitPlan(client: ClubClient, club: ClubRecord): Promise<ClubMutationPlan> {
  const self = await requireSelf(client);
  const wid = randomUUID();
  const fields: Record<string, string | number> = {
    WID: wid,
    STID: club.WID,
    STBH: textField(club.STBH),
    STMC: textField(club.STMC),
    XH: self.sid,
    XM: self.name,
  };
  return {
    command: "club exit",
    summary: `Apply to leave ${textField(club.STMC) || club.WID} as ${self.name} (${self.sid})`,
    steps: [{ label: "submit exit application", path: CLUB_WRITE_PATHS.saveExitClub, data: fields }],
    details: {
      club: { WID: club.WID, name: club.STMC ?? null, shortName: club.STJC ?? null },
      wid,
      self,
      fields,
    },
    verify: async (inner) => {
      const rows = await inner.myApplications("2");
      const hit = rows.find((row) =>
        String(row.WID ?? "") === wid
        || (String(row.STID ?? "") === club.WID && String(row.XH ?? "") === self.sid),
      );
      return { verified: Boolean(hit), applicationCount: rows.length, matched: hit ?? null };
    },
  };
}

export interface InviteMemberInput {
  sid: string;
  graduate?: boolean;
  email?: boolean;
}

/**
 * Leader-side「邀请加入社团」sequence from sqclstBS/stcyyq:
 * 1) T_XG_NKD_STGL_APPLY_JOIN_SAVE (SQZT=1, LB=3)
 * 2) T_XG_NKD_STGL_APPRO_RECORD_SAVE (SQID=wid, LB=3, BZ=邀请加入社团)
 * 3) sqst_yqstcy / sqst_yqstyjscy (same payload)
 * with the optional clubSendEmail notice (TYPE=2) before them when --email is requested.
 */
export async function buildInviteMemberPlan(
  client: ClubClient,
  club: ClubRecord,
  input: InviteMemberInput,
): Promise<ClubMutationPlan> {
  const sid = input.sid.trim();
  if (!sid) throw new CliError("--sid is required.", "USAGE_ERROR", 2, {});
  if (sid === client.currentSid()) {
    throw new CliError("The club invite flow skips the signed-in student.", "CLUB_SELF_INVITE", 2, { sid });
  }
  const wid = randomUUID();
  const dqzt = input.email ? "1" : "2";
  const payload: Record<string, string | number> = {
    XH: sid,
    STID: club.WID,
    STID2: club.WID,
    STMC: textField(club.STMC),
    DQZT: dqzt,
    SQZT: "1",
    LB: "3",
    WID: wid,
  };
  const steps: ClubWriteStep[] = [];
  if (input.email) {
    steps.push({
      label: "send invite email",
      path: CLUB_WRITE_PATHS.sendEmail,
      data: { WID: club.WID, SID: sid, TYPE: "2" },
    });
  }
  steps.push(
    { label: "save invitation record", path: CLUB_WRITE_PATHS.applyJoinSave, data: payload },
    {
      label: "save approval record",
      path: CLUB_WRITE_PATHS.approvalRecordSave,
      data: { WID: "", CJRJS: "学生", SQID: wid, LB: "3", BZ: "邀请加入社团" },
    },
    {
      label: input.graduate ? "invite graduate member (sqst_yqstyjscy)" : "invite member (sqst_yqstcy)",
      path: input.graduate ? CLUB_WRITE_PATHS.inviteGraduateMember : CLUB_WRITE_PATHS.inviteMember,
      data: payload,
    },
  );
  return {
    command: "club invite member",
    summary: `Invite student ${sid} to ${textField(club.STMC) || club.WID}${input.email ? " with email" : ""}${input.graduate ? " (graduate list)" : ""}`,
    steps,
    details: {
      club: { WID: club.WID, name: club.STMC ?? null, shortName: club.STJC ?? null },
      sid,
      wid,
      graduate: Boolean(input.graduate),
      email: Boolean(input.email),
      inviteStatus: input.email ? "1 (email invitation)" : "2 (direct add)",
    },
    verify: async (inner) => {
      const result = await inner.members(club.WID, 500);
      const hit = result.rows.find((row) => String(row.XH ?? "") === sid);
      return { verified: Boolean(hit), memberCount: result.totalSize, matched: hit ?? null };
    },
  };
}

export interface InviteAdvisorInput {
  gh: string;
  email?: boolean;
}

/**
 * Leader-side「邀请担任社团指导老师」sequence from sqclstBS/sqclstSave:
 * optional clubSendEmail (TYPE=3), APPLY_JOIN_SAVE (LB=8), APPRO_RECORD_SAVE (LB=8),
 * sq_tjzdls with DQZT=1 (email flow) or 4 (direct add).
 */
export async function buildInviteAdvisorPlan(
  client: ClubClient,
  club: ClubRecord,
  input: InviteAdvisorInput,
): Promise<ClubMutationPlan> {
  const gh = input.gh.trim();
  if (!gh) throw new CliError("--teacher-gh is required.", "USAGE_ERROR", 2, {});
  const wid = randomUUID();
  const dqzt = input.email ? "1" : "4";
  const payload: Record<string, string | number> = {
    STID: club.WID,
    ZGH: gh,
    STMC: textField(club.STMC),
    DQZT: dqzt,
    SQZT: "1",
    LB: "8",
    WID: wid,
  };
  const steps: ClubWriteStep[] = [];
  if (input.email) {
    steps.push({
      label: "send invite email",
      path: CLUB_WRITE_PATHS.sendEmail,
      data: { WID: club.WID, SID: gh, TYPE: "3" },
    });
  }
  steps.push(
    { label: "save invitation record", path: CLUB_WRITE_PATHS.applyJoinSave, data: payload },
    {
      label: "save approval record",
      path: CLUB_WRITE_PATHS.approvalRecordSave,
      data: { WID: "", CJRJS: "学生", SQID: wid, LB: "8", BZ: "邀请担任社团指导老师" },
    },
    { label: "invite advisor (sq_tjzdls)", path: CLUB_WRITE_PATHS.inviteAdvisor, data: payload },
  );
  return {
    command: "club invite advisor",
    summary: `Invite teacher ${gh} as advisor of ${textField(club.STMC) || club.WID}${input.email ? " with email" : ""}`,
    steps,
    details: {
      club: { WID: club.WID, name: club.STMC ?? null, shortName: club.STJC ?? null },
      teacherGh: gh,
      wid,
      email: Boolean(input.email),
      inviteStatus: input.email ? "1 (email invitation)" : "4 (direct add)",
    },
    verify: async (inner) => {
      const result = await inner.advisors(club.WID);
      const hit = result.rows.find((row) => String(row.ZDLSGH ?? "") === gh);
      return { verified: Boolean(hit), advisorCount: result.totalSize, matched: hit ?? null };
    },
  };
}

export interface MemberRoleInput {
  sid: string;
  role: "vice-president" | "member";
}

/** 社长-side 副社长/成员 role switch (`up_zw.do` with ZW=2|3). */
export async function buildMemberRolePlan(
  client: ClubClient,
  club: ClubRecord,
  input: MemberRoleInput,
): Promise<ClubMutationPlan> {
  const sid = input.sid.trim();
  if (!sid) throw new CliError("--sid is required.", "USAGE_ERROR", 2, {});
  const result = await client.members(club.WID, 500);
  const rows = result.rows.filter((row) => String(row.XH ?? "") === sid);
  if (rows.length === 0) {
    throw new CliError("No member record matched that student id in this club.", "CLUB_MEMBER_NOT_FOUND", 1, { sid });
  }
  const member = rows.find((row) => String(row.DQZT_DISPLAY ?? "") === "已入社") ?? rows[0]!;
  const targetZw = input.role === "vice-president" ? "2" : "3";
  const targetLabel = input.role === "vice-president" ? "副社长" : "成员";
  if (String(member.ZW ?? "") === targetZw) {
    throw new CliError(`That member already holds the ${targetLabel} role.`, "CLUB_MEMBER_ROLE_UNCHANGED", 2, {
      memberWid: member.WID,
      role: input.role,
    });
  }
  if (input.role === "vice-president") {
    const activeVicePresidents = result.rows.filter(
      (row) => String(row.ZW ?? "") === "2" && String(row.DQZT ?? "") !== "4",
    ).length;
    if (activeVicePresidents >= 3) {
      throw new CliError("A club can have at most three vice-presidents.", "CLUB_VICE_PRESIDENT_LIMIT", 2, {
        activeVicePresidents,
      });
    }
  }
  const wid = String(member.WID ?? "");
  return {
    command: "club member role",
    summary: `Set ${String(member.XM ?? sid)} (${sid}) in ${textField(club.STMC) || club.WID} to ${targetLabel}`,
    steps: [
      { label: "update member role (up_zw)", path: CLUB_WRITE_PATHS.updateZw, data: { WID: wid, ZW: targetZw } },
    ],
    details: {
      club: { WID: club.WID, name: club.STMC ?? null, shortName: club.STJC ?? null },
      memberWid: wid,
      sid,
      memberName: member.XM ?? null,
      fromRole: member.ZW_DISPLAY ?? null,
      role: input.role,
      zw: targetZw,
    },
    verify: async (inner) => {
      const after = await inner.members(club.WID, 500);
      const hit = after.rows.find((row) => String(row.WID ?? "") === wid);
      const verified = Boolean(hit) && (String(hit?.ZW ?? "") === targetZw || String(hit?.ZW_DISPLAY ?? "") === targetLabel);
      return { verified, member: hit ?? null };
    },
  };
}

export interface RemoveMemberInput {
  sid: string;
}

/** 社长-side member removal: `scyqjl.do` + `T_XG_NKD_STGL_STCY_DELETE.do`. */
export async function buildMemberRemovePlan(
  client: ClubClient,
  club: ClubRecord,
  input: RemoveMemberInput,
): Promise<ClubMutationPlan> {
  const sid = input.sid.trim();
  if (!sid) throw new CliError("--sid is required.", "USAGE_ERROR", 2, {});
  if (sid === client.currentSid()) {
    throw new CliError("The club UI refuses to remove the signed-in account itself.", "CLUB_SELF_REMOVE", 2, { sid });
  }
  const result = await client.members(club.WID, 500);
  const rows = result.rows.filter((row) => String(row.XH ?? "") === sid);
  if (rows.length === 0) {
    throw new CliError("No member record matched that student id in this club.", "CLUB_MEMBER_NOT_FOUND", 1, { sid });
  }
  const member = rows.find((row) => String(row.DQZT_DISPLAY ?? "") === "已入社") ?? rows[0]!;
  const wid = String(member.WID ?? "");
  const deletePayload = JSON.stringify([{ WID: wid, stid: club.WID, ZT: member.DQZT ?? "" }]);
  return {
    command: "club member remove",
    summary: `Remove ${String(member.XM ?? sid)} (${sid}) from ${textField(club.STMC) || club.WID}`,
    steps: [
      { label: "cancel pending application", path: CLUB_WRITE_PATHS.deleteApply, data: { stid: club.WID, xh: sid } },
      {
        label: "delete member record (T_XG_NKD_STGL_STCY_DELETE)",
        path: CLUB_WRITE_PATHS.deleteMember,
        data: { T_XG_NKD_STGL_STCY_DELETE: deletePayload },
      },
    ],
    details: {
      club: { WID: club.WID, name: club.STMC ?? null, shortName: club.STJC ?? null },
      memberWid: wid,
      sid,
      memberName: member.XM ?? null,
      deletePayload,
    },
    verify: async (inner) => {
      const after = await inner.members(club.WID, 500);
      const stillThere = after.rows.find((row) => String(row.WID ?? "") === wid);
      return { verified: !stillThere, remainingTotal: after.totalSize, member: stillThere ?? null };
    },
  };
}

export interface RemoveAdvisorInput {
  gh?: string;
  advisorWid?: string;
}

/** 社长-side advisor removal: `scyqjl.do` + `T_XG_NKD_STGL_STZDLS_DELETE.do`. */
export async function buildAdvisorRemovePlan(
  client: ClubClient,
  club: ClubRecord,
  input: RemoveAdvisorInput,
): Promise<ClubMutationPlan> {
  const gh = input.gh?.trim();
  const advisorWid = input.advisorWid?.trim();
  if (!gh && !advisorWid) {
    throw new CliError("Pass --teacher-gh GH or --advisor-wid WID.", "USAGE_ERROR", 2, {});
  }
  const result = await client.advisors(club.WID);
  const row = result.rows.find((candidate) =>
    (advisorWid && String(candidate.WID ?? "") === advisorWid)
    || (gh && String(candidate.ZDLSGH ?? "") === gh),
  );
  if (!row) {
    throw new CliError("No advisor record matched the requested teacher.", "CLUB_ADVISOR_NOT_FOUND", 1, {
      gh: gh ?? null,
      advisorWid: advisorWid ?? null,
    });
  }
  const wid = String(row.WID ?? "");
  const deletePayload = JSON.stringify([{ WID: wid, stid: club.WID, ZT: row.DQZT ?? "" }]);
  return {
    command: "club advisor remove",
    summary: `Remove advisor ${String(row.ZDLSGH ?? "")} (${String(row.ZDLSDW_DISPLAY ?? "unknown dept")}) from ${textField(club.STMC) || club.WID}`,
    steps: [
      { label: "cancel pending application", path: CLUB_WRITE_PATHS.deleteApply, data: { stid: club.WID, xh: String(row.ZDLSGH ?? "") } },
      {
        label: "delete advisor record (T_XG_NKD_STGL_STZDLS_DELETE)",
        path: CLUB_WRITE_PATHS.deleteAdvisor,
        data: { T_XG_NKD_STGL_STZDLS_DELETE: deletePayload },
      },
    ],
    details: {
      club: { WID: club.WID, name: club.STMC ?? null, shortName: club.STJC ?? null },
      advisorWid: wid,
      gh: row.ZDLSGH ?? null,
      department: row.ZDLSDW_DISPLAY ?? null,
      deletePayload,
    },
    verify: async (inner) => {
      const after = await inner.advisors(club.WID);
      const stillThere = after.rows.find((candidate) => String(candidate.WID ?? "") === wid);
      return { verified: !stillThere, remainingTotal: after.totalSize, advisor: stillThere ?? null };
    },
  };
}

/** 成立社团「提交申请」(`STSQCL/submit_stxx.do`) using the saved club record (stxxFormData). */
export async function buildFoundingSubmitPlan(client: ClubClient, club: ClubRecord): Promise<ClubMutationPlan> {
  const charter = typeof club.STZC === "string" ? club.STZC.trim() : "";
  if (!charter) {
    throw new CliError(
      "The club has no 社团章程 (STZC) yet; upload the charter before submitting the founding application.",
      "CLUB_CHARTER_MISSING",
      2,
      { WID: club.WID },
    );
  }
  const fields: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(club)) {
    if (key === "STDQZT" || key === "STBH") continue;
    if (typeof value === "string") fields[key] = value;
    else if (typeof value === "number") fields[key] = value;
  }
  return {
    command: "club founding submit",
    summary: `Submit the founding application for ${textField(club.STMC) || club.WID} (${Object.keys(fields).length} fields incl. charter)`,
    steps: [
      { label: "save club info (T_XG_NKD_STGL_STXX_SAVE)", path: CLUB_WRITE_PATHS.saveClubInfo, data: fields },
      { label: "submit founding application (submit_stxx)", path: CLUB_WRITE_PATHS.submitFounding, data: fields },
    ],
    details: {
      club: { WID: club.WID, name: club.STMC ?? null, shortName: club.STJC ?? null },
      fieldCount: Object.keys(fields).length,
      fieldNames: Object.keys(fields),
    },
    verify: async (inner) => {
      let flow: unknown;
      try {
        flow = await inner.flowCache(club.WID);
      } catch (error) {
        flow = { error: error instanceof Error ? error.message : String(error) };
      }
      const steps = Array.isArray(flow) ? flow : Array.isArray((flow as { data?: unknown[] } | null)?.data) ? (flow as { data: unknown[] }).data : [];
      return { verified: steps.length > 0, flowSteps: steps.length, flow };
    },
  };
}
