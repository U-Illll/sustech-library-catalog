import assert from "node:assert/strict";
import test from "node:test";
import { ClubClient, type ClubRecord } from "../club/client.js";
import {
  buildAdvisorRemovePlan,
  buildExitPlan,
  buildFoundingSubmitPlan,
  buildInviteAdvisorPlan,
  buildInviteMemberPlan,
  buildJoinPlan,
  buildMemberRemovePlan,
  buildMemberRolePlan,
} from "../club/writes.js";
import { EhallSession } from "../leave/auth.js";

const CAS_LOGIN_URL = "https://cas.sustech.edu.cn/cas/login?service=https%3A%2F%2Fehall.sustech.edu.cn%2Famp-auth-adapter%2Fcallback%3FsessionToken%3Dabc";

interface FakeState {
  clubs: ClubRecord[];
  members: Record<string, { totalSize: number; rows: Record<string, unknown>[] }>;
  advisors: Record<string, Record<string, unknown>[]>;
  myApplications: Record<string, Record<string, unknown>[]>;
  calls: string[];
  bodies: Record<string, Record<string, string>>;
}

function fakeEhall(state: FakeState): (url: string, init?: RequestInit) => Promise<Response> {
  return async (url, init) => {
    const method = init?.method ?? "GET";
    const rawBody = typeof init?.body === "string" ? init.body : "";
    const params: Record<string, string> = rawBody
      ? Object.fromEntries(new URLSearchParams(rawBody).entries())
      : {};
    if (method === "POST" && url.includes("/xgxsfw/")) {
      state.calls.push(url);
      state.bodies[url.split("/").slice(-1)[0]!] = params;
    }
    if (url.includes("amp-auth-adapter/loginSuccess")) return redirectResponse("https://ehall.sustech.edu.cn/login");
    if (url.includes("amp-auth-adapter/login?")) return redirectResponse(CAS_LOGIN_URL);
    if (url.includes("cas.sustech.edu.cn/cas/login") && method === "GET") {
      return new Response('<html><input type="hidden" name="execution" value="exec-1" /></html>', { status: 200, headers: { "content-type": "text/html" } });
    }
    if (url.includes("cas.sustech.edu.cn/cas/login") && method === "POST") {
      return redirectResponse("https://ehall.sustech.edu.cn/amp-auth-adapter/loginSuccess?sessionToken=abc");
    }
    if (url.includes("ehall.sustech.edu.cn/login")) {
      return new Response("ok", { status: 200, headers: { "content-type": "text/html" } });
    }
    if (url.includes("getConfigUserInfo")) {
      return jsonResponse({ returnCode: "#E000000000000", data: ["12612911", "Test", "树仁书院"] });
    }
    if (url.includes("getAppConfig")) {
      return jsonResponse({ HEADER: { dropMenu: [{ id: "20150808183545465", active: true }] } });
    }
    if (url.includes("changeAppRole")) return jsonResponse({ success: true });
    if (url.includes("setXgCommonAppRole")) return jsonResponse({ returnCode: "#E000000000000" });

    if (url.includes("T_XG_NKD_STGL_STXX_QUERY.do")) {
      return jsonResponse({ datas: { T_XG_NKD_STGL_STXX_QUERY: { totalSize: state.clubs.length, rows: state.clubs } }, code: "0" });
    }
    if (url.includes("T_XG_NKD_STGL_STCY_QUERY.do")) {
      const record = state.members[params.STID ?? ""] ?? { totalSize: 0, rows: [] };
      return jsonResponse({ datas: { T_XG_NKD_STGL_STCY_QUERY: { totalSize: record.totalSize ?? record.rows.length, rows: record.rows } }, code: "0" });
    }
    if (url.includes("T_XG_NKD_STGL_STZDLS_QUERY.do")) {
      const rows = state.advisors[params.STID ?? ""] ?? [];
      return jsonResponse({ datas: { T_XG_NKD_STGL_STZDLS_QUERY: { totalSize: rows.length, rows } }, code: "0" });
    }
    if (url.includes("T_XG_NKD_STGL_STNS_QUERY.do")) {
      return jsonResponse({ datas: { T_XG_NKD_STGL_STNS_QUERY: { totalSize: 0, rows: [] } }, code: "0" });
    }
    if (url.includes("Util/getMyInfo.do")) {
      return jsonResponse({ XH: "12612911", XM: "测试用户" });
    }
    if (url.includes("ClubInfo/saveApplyJoin.do")) {
      const rows = (state.myApplications["1"] ??= []);
      rows.push({ WID: params.WID, STID: params.STID, XH: params.XH, XM: params.XM, SQZT: "1", LB: "1" });
      return jsonResponse({ code: "0" });
    }
    if (url.includes("ClubInfo/saveExitClub.do")) {
      const rows = (state.myApplications["2"] ??= []);
      rows.push({ WID: params.WID, STID: params.STID, XH: params.XH, XM: params.XM, SQZT: "1", LB: "2" });
      return jsonResponse({ code: "0" });
    }
    if (url.includes("stxx_cxwsqjrdst.do")) {
      const rows = state.myApplications[params.LB ?? "1"] ?? [];
      return jsonResponse({ datas: { stxx_cxwsqjrdst: { totalSize: rows.length, rows } }, code: "0" });
    }
    if (url.includes("clubSendEmail.do") || url.includes("APPLY_JOIN_SAVE.do") || url.includes("APPRO_RECORD_SAVE.do")) {
      return jsonResponse({ code: "0" });
    }
    if (url.includes("sqst_yqstcy.do") || url.includes("sqst_yqstyjscy.do")) {
      const clubId = params.STID ?? "";
      const list = (state.members[clubId] ??= { totalSize: 0, rows: [] });
      list.rows.push({ WID: `M-${params.XH}`, XH: params.XH, XM: "邀请成员", ZW: "3", ZW_DISPLAY: "成员", DQZT: params.DQZT ?? "2", DQZT_DISPLAY: "待确认" });
      list.totalSize = list.rows.length;
      return jsonResponse({ code: "0" });
    }
    if (url.includes("sq_tjzdls.do")) {
      const clubId = params.STID ?? "";
      const list = (state.advisors[clubId] ??= []);
      list.push({ WID: `A-${params.ZGH}`, STID: clubId, ZDLSGH: params.ZGH, ZDLSDW_DISPLAY: "计算机科学与工程系", DQZT: params.DQZT ?? "4", DQZT_DISPLAY: "在任" });
      return jsonResponse({ code: "0" });
    }
    if (url.includes("up_zw.do")) {
      for (const record of Object.values(state.members)) {
        for (const row of record.rows) {
          if (String(row.WID) === String(params.WID)) {
            row.ZW = params.ZW;
            row.ZW_DISPLAY = params.ZW === "2" ? "副社长" : "成员";
          }
        }
      }
      return jsonResponse({ code: "0" });
    }
    if (url.includes("scyqjl.do")) return jsonResponse({ code: "0" });
    if (url.includes("T_XG_NKD_STGL_STCY_DELETE.do")) {
      const entries = JSON.parse(params.T_XG_NKD_STGL_STCY_DELETE ?? "[]") as Array<{ WID: string; stid: string }>;
      for (const entry of entries) {
        const list = state.members[entry.stid];
        if (list) list.rows = list.rows.filter((row) => String(row.WID) !== entry.WID);
      }
      return jsonResponse({ code: "0" });
    }
    if (url.includes("T_XG_NKD_STGL_STZDLS_DELETE.do")) {
      const entries = JSON.parse(params.T_XG_NKD_STGL_STZDLS_DELETE ?? "[]") as Array<{ WID: string; stid: string }>;
      for (const entry of entries) {
        const list = state.advisors[entry.stid] ?? [];
        state.advisors[entry.stid] = list.filter((row) => String(row.WID) !== entry.WID);
      }
      return jsonResponse({ code: "0" });
    }
    if (url.includes("T_XG_NKD_STGL_STXX_SAVE.do") || url.includes("submit_stxx.do")) {
      return jsonResponse({ code: "0" });
    }
    if (url.includes("getFlowCache.do")) {
      return jsonResponse([{ content: "提交申请", status: "operation" }, { content: "指导老师确认", status: "wait" }]);
    }
    throw new Error(`Unexpected fetch in club-writes test: ${method} ${url}`);
  };
}

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
}

function redirectResponse(location: string): Response {
  return new Response(null, { status: 302, headers: { location } });
}

async function withFetch(
  implementation: (url: string, init?: RequestInit) => Promise<Response>,
  action: () => Promise<void>,
): Promise<void> {
  const original = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
    implementation(String(input), init)) as typeof fetch;
  try {
    await action();
  } finally {
    globalThis.fetch = original;
  }
}

const SVCODE: ClubRecord = {
  WID: "12413021_SVCODE-WID",
  STMC: "SVcode 氛围编程社",
  STJC: "SVcode",
  STBH: "2026-3-0001",
  STEMAIL: "sustechvcoders@outlook.com",
  STZC: "<p>社团章程</p>",
  FZRXH: "12413021",
  STXZ_DISPLAY: "创新创业类",
  STLX_DISPLAY: "大众型",
};

function baseState(): FakeState {
  return {
    clubs: [SVCODE],
    members: {},
    advisors: {},
    myApplications: {},
    calls: [],
    bodies: {},
  };
}

test("join plan/apply posts XH/XM/intro/reason and verifies via stxx_cxwsqjrdst LB=1", async () => {
  const state = baseState();
  let wid = "";
  await withFetch(fakeEhall(state), async () => {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    const client = new ClubClient(session);
    await client.ensureRole();
    const plan = await buildJoinPlan(client, SVCODE, { intro: "简介", reason: "理由" });
    assert.equal(state.calls.filter((call) => call.includes("ClubInfo/")).length, 0, "preview must not post writes");
    const body = plan.steps[0]!.data;
    wid = String(body.WID);
    assert.equal(plan.steps[0]!.path, "/xgxsfw/sys/xgstgl/ClubInfo/saveApplyJoin.do");
    assert.equal(body.XH, "12612911");
    assert.equal(body.XM, "测试用户");
    assert.equal(body.STID, SVCODE.WID);
    assert.equal(body.GRJJ, "简介");
    assert.equal(body.RSLY, "理由");
    const acks: Record<string, unknown>[] = [];
    for (const step of plan.steps) acks.push(await client.postForm(step.path, step.data));
    assert.equal(acks[0]!.code, "0");
    const verification = await plan.verify(client);
    assert.equal(verification.verified, true);
    assert.equal(state.bodies["saveApplyJoin.do"]!.WID, wid);
  });
});

test("exit plan/apply posts identity fields and verifies via stxx_cxwsqjrdst LB=2", async () => {
  const state = baseState();
  await withFetch(fakeEhall(state), async () => {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    const client = new ClubClient(session);
    await client.ensureRole();
    const plan = await buildExitPlan(client, SVCODE);
    const body = plan.steps[0]!.data;
    assert.equal(plan.steps[0]!.path, "/xgxsfw/sys/xgstgl/ClubInfo/saveExitClub.do");
    assert.equal(body.STID, SVCODE.WID);
    assert.equal(body.XM, "测试用户");
    for (const step of plan.steps) await client.postForm(step.path, step.data);
    const verification = await plan.verify(client);
    assert.equal(verification.verified, true);
    assert.equal(state.bodies["saveExitClub.do"]!.STMC, SVCODE.STMC);
  });
});

test("invite member follows the three-record sequence and can add the email step", async () => {
  const state = baseState();
  await withFetch(fakeEhall(state), async () => {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    const client = new ClubClient(session);
    await client.ensureRole();
    const plan = await buildInviteMemberPlan(client, SVCODE, { sid: "12413022", email: true, graduate: true });
    assert.equal(plan.steps.length, 4);
    assert.equal(plan.steps[0]!.path, "/xgxsfw/sys/xgstgl/STSQCL/clubSendEmail.do");
    assert.deepEqual(plan.steps[0]!.data, { WID: SVCODE.WID, SID: "12413022", TYPE: "2" });
    assert.equal(plan.steps[3]!.path, "/xgxsfw/sys/xgstgl/modules/sqclst/sqst_yqstyjscy.do");
    const invite = plan.steps[3]!.data;
    assert.equal(invite.XH, "12413022");
    assert.equal(invite.STID2, SVCODE.WID);
    assert.equal(invite.DQZT, "1");
    assert.equal(invite.SQZT, "1");
    assert.equal(invite.LB, "3");
    assert.match(String(invite.WID), /^[0-9a-f-]{36}$/u);
    const record = JSON.parse(String(plan.steps[2]!.data.WID === "" ? JSON.stringify({ SQID: plan.steps[2]!.data.SQID, LB: plan.steps[2]!.data.LB, BZ: plan.steps[2]!.data.BZ }) : "{}")) as Record<string, string>;
    assert.equal(record.SQID, invite.WID);
    assert.equal(record.LB, "3");
    assert.equal(record.BZ, "邀请加入社团");
    for (const step of plan.steps) await client.postForm(step.path, step.data);
    const verification = await plan.verify(client);
    assert.equal(verification.verified, true);
    await assert.rejects(
      buildInviteMemberPlan(client, SVCODE, { sid: "12612911" }),
      (error: unknown) => (error as { code?: string }).code === "CLUB_SELF_INVITE",
    );
  });
});

test("invite advisor uses DQZT 1 with email and 4 without, and checks the advisor list", async () => {
  const state = baseState();
  await withFetch(fakeEhall(state), async () => {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    const client = new ClubClient(session);
    await client.ensureRole();
    const plan = await buildInviteAdvisorPlan(client, SVCODE, { gh: "34000000", email: true });
    assert.equal(plan.steps.length, 4);
    assert.equal(plan.steps[0]!.path, "/xgxsfw/sys/xgstgl/STSQCL/clubSendEmail.do");
    assert.deepEqual(plan.steps[0]!.data, { WID: SVCODE.WID, SID: "34000000", TYPE: "3" });
    assert.equal(plan.steps[3]!.data.ZGH, "34000000");
    assert.equal(plan.steps[3]!.data.DQZT, "1");
    assert.equal(plan.steps[3]!.data.LB, "8");
    for (const step of plan.steps) await client.postForm(step.path, step.data);
    assert.equal((await plan.verify(client)).verified, true);
    const plain = await buildInviteAdvisorPlan(client, SVCODE, { gh: "34000001" });
    assert.equal(plain.steps.length, 3);
    assert.equal(plain.steps[2]!.data.DQZT, "4");
  });
});

test("member role changes up_zw and enforces the three vice-president limit", async () => {
  const state = baseState();
  state.members[SVCODE.WID] = {
    totalSize: 2,
    rows: [
      { WID: "M1", XH: "12413022", XM: "成员甲", ZW: "3", ZW_DISPLAY: "成员", DQZT: "0", DQZT_DISPLAY: "已入社" },
      { WID: "M2", XH: "12413023", XM: "成员乙", ZW: "3", ZW_DISPLAY: "成员", DQZT: "0", DQZT_DISPLAY: "已入社" },
    ],
  };
  await withFetch(fakeEhall(state), async () => {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    const client = new ClubClient(session);
    await client.ensureRole();
    const plan = await buildMemberRolePlan(client, SVCODE, { sid: "12413022", role: "vice-president" });
    assert.deepEqual(plan.steps[0]!.data, { WID: "M1", ZW: "2" });
    for (const step of plan.steps) await client.postForm(step.path, step.data);
    assert.equal((await plan.verify(client)).verified, true);
    await assert.rejects(
      buildMemberRolePlan(client, SVCODE, { sid: "12413022", role: "vice-president" }),
      (error: unknown) => (error as { code?: string }).code === "CLUB_MEMBER_ROLE_UNCHANGED",
    );
    state.members[SVCODE.WID]!.rows.push(
      { WID: "M3", XH: "12413024", XM: "副1", ZW: "2", ZW_DISPLAY: "副社长", DQZT: "0", DQZT_DISPLAY: "已入社" },
      { WID: "M4", XH: "12413025", XM: "副2", ZW: "2", ZW_DISPLAY: "副社长", DQZT: "0", DQZT_DISPLAY: "已入社" },
      { WID: "M5", XH: "12413026", XM: "副3", ZW: "2", ZW_DISPLAY: "副社长", DQZT: "0", DQZT_DISPLAY: "已入社" },
    );
    await assert.rejects(
      buildMemberRolePlan(client, SVCODE, { sid: "12413023", role: "vice-president" }),
      (error: unknown) => (error as { code?: string }).code === "CLUB_VICE_PRESIDENT_LIMIT",
    );
  });
});

test("member remove refuses self, posts scyqjl + STCY_DELETE, and verifies the row is gone", async () => {
  const state = baseState();
  state.members[SVCODE.WID] = {
    totalSize: 1,
    rows: [{ WID: "M1", XH: "12413022", XM: "成员甲", ZW: "3", ZW_DISPLAY: "成员", DQZT: "0", DQZT_DISPLAY: "已入社" }],
  };
  await withFetch(fakeEhall(state), async () => {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    const client = new ClubClient(session);
    await client.ensureRole();
    await assert.rejects(
      buildMemberRemovePlan(client, SVCODE, { sid: "12612911" }),
      (error: unknown) => (error as { code?: string }).code === "CLUB_SELF_REMOVE",
    );
    const plan = await buildMemberRemovePlan(client, SVCODE, { sid: "12413022" });
    assert.equal(plan.steps.length, 2);
    assert.equal(plan.steps[0]!.path, "/xgxsfw/sys/xgstgl/modules/sqclst/scyqjl.do");
    assert.equal(plan.steps[0]!.data.stid, SVCODE.WID);
    const deleteRaw = String(plan.steps[1]!.data.T_XG_NKD_STGL_STCY_DELETE);
    assert.deepEqual(JSON.parse(deleteRaw), [{ WID: "M1", stid: SVCODE.WID, ZT: "0" }]);
    for (const step of plan.steps) await client.postForm(step.path, step.data);
    const result = await plan.verify(client);
    assert.equal(result.verified, true);
  });
});

test("advisor remove works by teacher GH and deletes the advisor row", async () => {
  const state = baseState();
  state.advisors[SVCODE.WID] = [{ WID: "A1", STID: SVCODE.WID, ZDLSGH: "34000000", ZDLSDW_DISPLAY: "计算机科学与工程系", DQZT: "0", DQZT_DISPLAY: "在任" }];
  await withFetch(fakeEhall(state), async () => {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    const client = new ClubClient(session);
    await client.ensureRole();
    const plan = await buildAdvisorRemovePlan(client, SVCODE, { gh: "34000000" });
    assert.equal(plan.steps.length, 2);
    assert.equal(plan.steps[1]!.path, "/xgxsfw/sys/xgstgl/modules/sqclst/T_XG_NKD_STGL_STZDLS_DELETE.do");
    assert.deepEqual(JSON.parse(String(plan.steps[1]!.data.T_XG_NKD_STGL_STZDLS_DELETE)), [{ WID: "A1", stid: SVCODE.WID, ZT: "0" }]);
    for (const step of plan.steps) await client.postForm(step.path, step.data);
    assert.equal((await plan.verify(client)).verified, true);
    await assert.rejects(
      buildAdvisorRemovePlan(client, SVCODE, { gh: "999" }),
      (error: unknown) => (error as { code?: string }).code === "CLUB_ADVISOR_NOT_FOUND",
    );
  });
});

test("founding submit requires STZC, posts save+submit, and reads the flow cache", async () => {
  const state = baseState();
  await withFetch(fakeEhall(state), async () => {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    const client = new ClubClient(session);
    await client.ensureRole();
    const plan = await buildFoundingSubmitPlan(client, SVCODE);
    assert.equal(plan.steps.length, 2);
    assert.equal(plan.steps[0]!.path, "/xgxsfw/sys/xgstgl/modules/sqclst/T_XG_NKD_STGL_STXX_SAVE.do");
    assert.equal(plan.steps[1]!.path, "/xgxsfw/sys/xgstgl/STSQCL/submit_stxx.do");
    assert.equal(plan.steps[1]!.data.STZC, "<p>社团章程</p>");
    assert.equal(plan.steps[1]!.data.STBH, undefined);
    assert.equal(plan.steps[1]!.data.STDQZT, undefined);
    for (const step of plan.steps) await client.postForm(step.path, step.data);
    const verification = await plan.verify(client);
    assert.equal(verification.verified, true);
    assert.equal(verification.flowSteps, 2);
    await assert.rejects(
      buildFoundingSubmitPlan(client, { ...SVCODE, STZC: "" }),
      (error: unknown) => (error as { code?: string }).code === "CLUB_CHARTER_MISSING",
    );
  });
});
