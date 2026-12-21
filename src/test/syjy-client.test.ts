import assert from "node:assert/strict";
import test from "node:test";
import {
  SYJY_ENDPOINTS,
  SYJY_STUDENT_ROLE_ID,
  SyjyClient,
  type SyjySession,
} from "../syjy/client.js";

function fakeSession(): { session: SyjySession; calls: Array<{ method: string; path: string; data?: Record<string, unknown> }> } {
  const calls: Array<{ method: string; path: string; data?: Record<string, unknown> }> = [];
  const session: SyjySession = {
    sid: "12210000",
    async getJson(path: string): Promise<unknown> {
      calls.push({ method: "GET", path });
      if (path === SYJY_ENDPOINTS.appConfig) {
        return { HEADER: { dropMenu: [{ id: SYJY_STUDENT_ROLE_ID, text: "本科生组", active: true }] } };
      }
      if (path === SYJY_ENDPOINTS.changeAppRole(SYJY_STUDENT_ROLE_ID)) return { success: true };
      if (path.includes("/xgxsfw/code/")) return { datas: { code: { rows: [] } }, code: "0" };
      return { code: "0", datas: {} };
    },
    async postJsonOrEmpty(path: string, data?: Record<string, string | number>): Promise<unknown> {
      calls.push({ method: "POST", path, data: data ? { ...data } : undefined });
      if (path === SYJY_ENDPOINTS.courseRegistrationList) {
        return { datas: { kcbm: { totalSize: 1, rows: [{ WID: "kclx-1", KCLXMC: "思想道德与法治实践课", KCLX: "10" }] } }, code: "0" };
      }
      if (path === SYJY_ENDPOINTS.courseRegistrationQuery) {
        return { datas: { T_XG_NKD_SYJY_KCBM_QUERY: { totalSize: 1, rows: [{ WID: "reg-1", XSID: "12210000", KCLXID: "kclx-1", BMZT: "3" }] } }, code: "0" };
      }
      if (path === SYJY_ENDPOINTS.courseRegistrationSave) return { datas: { T_XG_NKD_SYJY_KCBM_SAVE_QRBM: 1 }, code: "0" };
      if (path === SYJY_ENDPOINTS.courseSeats) return { datas: { sybmrs: { totalSize: 1, rows: [{ WID: "kclx-1", SYBMRS: "167" }] } }, code: "0" };
      if (path === SYJY_ENDPOINTS.eligibility) return { datas: { pdxssfyjtgtlxkh: { totalSize: 0, rows: [] } }, code: "0" };
      if (path === SYJY_ENDPOINTS.studentProfile) return { datas: { V_XG_NKD_XSJBXX_QUERY: { totalSize: 1, rows: [{ XH: "12210000", XM: "示例学生" }] } }, code: "0" };
      if (path === SYJY_ENDPOINTS.assignmentList) {
        return { datas: { zytj: { totalSize: 1, rows: [{ WID: "zy-1", KCLXMC: "思想道德与法治实践课", ZYFJ: null }] } }, code: "0" };
      }
      if (path === SYJY_ENDPOINTS.assignmentSave) return { datas: { T_XG_NKD_SYJY_ZYTJJL_SAVE: 1 }, code: "0" };
      if (path === SYJY_ENDPOINTS.assignmentQuery) return { datas: { T_XG_NKD_SYJY_ZYTJJL_QUERY: { totalSize: 1, rows: [{ WID: "zy-1", ZYFJ: "https://example/file.docx" }] } }, code: "0" };
      return { code: "0", datas: {} };
    },
    async serviceFetch(): Promise<Response> {
      throw new Error("serviceFetch is not used in this test");
    },
  };
  return { session, calls };
}

test("syjy client activates the student role once and reads/writes typed rows", async () => {
  const { session, calls } = fakeSession();
  const client = new SyjyClient(session);

  const courses = await client.courses();
  assert.equal(courses.totalSize, 1);
  assert.equal(courses.rows[0]?.WID, "kclx-1");
  assert.equal(calls[0]?.path, SYJY_ENDPOINTS.appConfig);
  assert.equal(calls[1]?.path, SYJY_ENDPOINTS.changeAppRole(SYJY_STUDENT_ROLE_ID));

  const registrations = await client.registrations([{ name: "XSID", value: "12210000", linkOpt: "AND", builder: "equal" }]);
  assert.equal(registrations.rows[0]?.BMZT, "3");
  const queryCall = calls.find((call) => call.path === SYJY_ENDPOINTS.courseRegistrationQuery);
  assert.equal(queryCall?.data?.querySetting, JSON.stringify([{ name: "XSID", value: "12210000", linkOpt: "AND", builder: "equal" }]));

  const saved = await client.saveRegistration({
    KCLXID: "kclx-1",
    XSID: "12210000",
    SJLX: "1",
    SJTS: "5",
    XNSJNR: "3",
    SJNRMS: "CANN 算子竞赛实践",
  });
  assert.equal((saved as { code: string }).code, "0");
  const saveCall = calls.find((call) => call.path === SYJY_ENDPOINTS.courseRegistrationSave);
  assert.equal(saveCall?.data?.KCLXID, "kclx-1");
  assert.equal(saveCall?.data?.BMZT, "1");
  assert.ok(typeof saveCall?.data?.WID === "string" && String(saveCall?.data?.WID).length > 10);

  assert.equal(await client.seats("kclx-1"), 167);
  assert.equal(await client.materials().then((result) => result.totalSize), 0);
  assert.equal(await client.submissions().then((result) => result.totalSize), 1);

  const assignments = await client.assignments();
  assert.equal(assignments.rows[0]?.WID, "zy-1");
  await client.saveSubmission({ ZYFJ: "https://example/file.docx", WID: "zy-1", TJSJ: "2026-12-21 22:00:00" });
  const submitCall = calls.find((call) => call.path === SYJY_ENDPOINTS.assignmentSave);
  assert.equal(submitCall?.data?.ZYFJ, "https://example/file.docx");
  assert.equal(submitCall?.data?.WID, "zy-1");

  assert.equal(calls.filter((call) => call.path === SYJY_ENDPOINTS.appConfig).length, 1);
});

test("syjy client surfaces service rejection as a CliError", async () => {
  const { session } = fakeSession();
  const failing: SyjySession = {
    ...session,
    async postJsonOrEmpty(): Promise<unknown> {
      return { code: "1", msg: "no permission" };
    },
  };
  const client = new SyjyClient(failing);
  await assert.rejects(() => client.courses(), /rejected/);
});
