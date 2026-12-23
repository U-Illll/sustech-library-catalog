import assert from "node:assert/strict";
import test from "node:test";
import {
  TisEvaluationWriter,
  type EvaluationAnswers,
} from "../tis/evaluation-write.js";
import type { EvaluationProtocolRequester } from "../tis/evaluation-protocol.js";

const RWH = "2026-2027-1-CH105-011";
const SEMESTER = "2026-2027-1";

interface FakeState {
  submitted: boolean;
  answers: Map<string, unknown>;
  submitCalls: Array<Record<string, unknown>>;
}

function question1(state: FakeState, text: string) {
  const saved = state.answers.get(`0:37103:`);
  return {
    tmid: "37103",
    tgmc: text,
    tmlx: "5",
    txlx: "4",
    tmfz: 8,
    sfbd: "1",
    tmxxda: saved === undefined ? [] : [saved],
    tmxxlist: [],
  };
}

function question2(state: FakeState) {
  const saved = state.answers.get("0:37119:");
  return {
    tmid: "37119",
    tgmc: "每周课外学习时间",
    tmlx: "1",
    tmfz: 2,
    sfbd: "1",
    tmxxda: saved === undefined ? [] : [saved],
    tmxxlist: [
      { tmxxid: "o1", xxmc: "1小时 1h", xxfz: 1 },
      { tmxxid: "o2", xxmc: "6小时 6h", xxfz: 2 },
    ],
    tmxxdaqt: "",
  };
}

function question3(state: FakeState) {
  const saved = state.answers.get("0:37120:t1");
  return {
    tmid: "37120",
    tgmc: "其他意见和建议",
    tmlx: "6",
    tmfz: 0,
    sfbd: "0",
    tmxxda: [],
    tmxxlist: [{ tmxxid: "t1", xxmc: "其他意见和建议", xxda: saved === undefined ? [] : [saved] }],
  };
}

function question4(state: FakeState) {
  const saved = state.answers.get("1:37130:");
  return {
    tmid: "37130",
    tgmc: "教师认真负责",
    tmlx: "5",
    txlx: "4",
    tmfz: 10,
    sfbd: "1",
    tmxxda: saved === undefined ? [] : [saved],
    tmxxlist: [],
  };
}

function page(no: 0 | 1, state: FakeState) {
  const wjid = no === 0 ? "wj-1" : "wj-2";
  return {
    pjxtWjWjbReturnEntity: {
      wjid,
      wjmc: no === 0 ? "学生评课程" : "学生评教师",
      wjfs: "1",
      rwid: "task-1",
      wjssrwid: "task-1",
      xnxq: "2026-20271",
      nextid: no === 0 ? "wj-2" : "",
      wjzblist: [{
        zmc: "总体评价",
        zxssx: "1",
        tklist: no === 0 ? [question1(state, "通过本课程收获很大"), question2(state), question3(state)] : [question4(state)],
      }],
    },
    pjxtPjjgPjjgckb: [{
      bprdm: "bp-1",
      bprmc: "大学化学",
      kcdm: "CH105",
      kcmc: "大学化学",
      pjfs: "1",
      pjlx: "1",
      pjrdm: "12210000",
      pjrjsdm: "12210000",
      pjrxm: "示例学生",
      rwh: RWH,
      stzjid: "stz-1",
      wjid,
      wjssrwid: "task-1",
      wtjjy: "",
      xhgs: "0",
      xnxq: "2026-20271",
      sqzt: "0",
      yxfz: "0",
      sdrs: "0",
      skjc: "0",
      sfnm: "1",
    }],
    onesjmap: { KCDM: "CH105", RWH, PJRDM: "12210000" },
    pjmap: { PJJGBM: "bm-1" },
  };
}

function taskRow(state: FakeState) {
  return {
    rwid: "task-1",
    wjid: "wj-1",
    xnxq: "2026-20271",
    bpdm: "bp-1",
    bprdm: "bp-1",
    bpmc: "大学化学",
    skjsmc: "张老师",
    kcdm: "CH105",
    kcmc: "大学化学",
    bj: "01班",
    rwh: RWH,
    pjrdm: "12210000",
    pjrmc: "示例学生",
    lsjgzt: state.submitted ? "2" : "0",
    proxyFlag: "",
    proxyTargetCode: "",
    ctyxdm: "Y001",
    xn: "2026-2027",
    xq: "1",
  };
}

function fakeSession(state: FakeState): EvaluationProtocolRequester {
  return {
    async getJson(path: string, params?: Record<string, string>): Promise<unknown> {
      if (path === "/user/me") return { yhdm: "12210000" };
      if (path.endsWith("listObtainPersonnelEvaluationTasks")) {
        assert.equal(params?.yhdm, "12210000");
        return { code: "200", result: { list: [{ rwid: "task-1", rwmc: "学生评价（理论类）", rwjssj: "2030-01-01 00:00:00", firstwjid: "wj-1" }], total: 1 } };
      }
      if (path.endsWith("listEcaluationRalationshipEnriry")) {
        return { code: "200", result: { list: [taskRow(state)], total: 1 } };
      }
      if (path.endsWith("getQuestionnaireTopic")) {
        assert.equal(params?.rwid, "task-1");
        assert.equal(params?.yxdm, "Y001");
        return { code: "200", result: [page(0, state)] };
      }
      throw new Error(`unexpected GET ${path}`);
    },
    async postJson(path: string, data: Record<string, unknown>): Promise<unknown> {
      if (path.endsWith("stepUpAndDownEvaluationMessage")) {
        assert.equal(data.wjid, "wj-2");
        return { code: "200", result: [page(1, state)] };
      }
      if (path.endsWith("submitSaveEvaluation")) {
        state.submitCalls.push(data);
        const list = data.pjjglist as Array<Record<string, unknown>>;
        const items = (list[0]?.pjxxlist ?? []) as Array<Record<string, unknown>>;
        for (const item of items) {
          const values = (item.xxdalist ?? []) as unknown[];
          if (values.length === 0) continue;
          const tmid = String(item.wjstid);
          const pageNo = tmid === "37130" ? 1 : 0;
          const key = `${pageNo}:${tmid}:${String(item.wjstctid ?? "")}`;
          state.answers.set(key, values[0]);
        }
        if (data.pjzt === "1") {
          state.submitted = true;
          return { code: "200", result: [] };
        }
        return { code: "200", result: [{ pjid: "receipt-1", pjbm: "task-1", sfnm: "1" }] };
      }
      throw new Error(`unexpected POST ${path}`);
    },
  };
}

function newState(): FakeState {
  return { submitted: false, answers: new Map(), submitCalls: [] };
}

test("writer lists raw evaluation tasks and loads both questionnaire pages", async () => {
  const state = newState();
  const writer = new TisEvaluationWriter(fakeSession(state));
  const tasks = await writer.tasks(SEMESTER);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]?.rwh, RWH);
  assert.equal(tasks[0]?.editable, true);
  const task = await writer.findTask(RWH, SEMESTER);
  const form = await writer.load(task);
  assert.equal(form.pages.length, 2);
  assert.equal(form.questions.length, 4);
  assert.deepEqual(form.questions.map((question) => question.key), [
    "0:37103:",
    "0:37119:",
    "0:37120:t1",
    "1:37130:",
  ]);
  assert.equal(form.questions[1]?.kind, "choice");
  assert.equal(form.questions[1]?.maximum, 0);
  assert.equal(form.questions[0]?.maximum, 10);
  assert.deepEqual(form.questions[1]?.options.map((option) => option.id), ["o1", "o2"]);
  const view = writer.toView(form);
  assert.equal(view.questions[0]?.kind, "rating");
  assert.equal(view.questions[0]?.answer, null);
  assert.equal(view.pages[0]?.nextid, "wj-2");
});

test("writer saves drafts page-by-page with receipts and verifies the readback", async () => {
  const state = newState();
  const writer = new TisEvaluationWriter(fakeSession(state));
  const answers: EvaluationAnswers = {
    "0:37103:": 9,
    "0:37119:": "6小时 6h", // label is accepted and converted to its option id
    "0:37120:t1": "老师讲得很好",
    "1:37130:": 8,
  };
  const result = await writer.saveDraft(RWH, answers, SEMESTER);
  assert.deepEqual(result, { saved: true, pages: 2, answers: 4 });
  assert.equal(state.submitCalls.length, 2);
  assert.equal(state.submitCalls[0]?.pjzt, "2");
  assert.equal(state.submitCalls[1]?.pjzt, "2");
  const secondPjidlist = state.submitCalls[1]?.pjidlist as Array<Record<string, unknown>>;
  assert.equal(secondPjidlist[0]?.pjid, "receipt-1");
  assert.equal(state.answers.get("0:37119:"), "o2");
  const firstRow = (state.submitCalls[0]?.pjjglist as Array<Record<string, unknown>>)[0];
  assert.equal(firstRow?.pjdf, 7.2 + 2 * 1 + 0);
});

test("writer submits the last page with pjzt=1 and confirms the new task status", async () => {
  const state = newState();
  const writer = new TisEvaluationWriter(fakeSession(state));
  const answers: EvaluationAnswers = {
    "0:37103:": 10,
    "0:37119:": "o1",
    "0:37120:t1": "",
    "1:37130:": 10,
  };
  const result = await writer.submit(RWH, answers, SEMESTER);
  assert.deepEqual(result, { submitted: true, taskId: "task-1", status: "2" });
  assert.equal(state.submitCalls.at(-1)?.pjzt, "1");
});

test("writer refuses submit with a missing required answer or an out-of-range rating", async () => {
  const state = newState();
  const writer = new TisEvaluationWriter(fakeSession(state));
  await assert.rejects(
    writer.submit(RWH, { "0:37119:": "o1", "0:37120:t1": "", "1:37130:": 10 }, SEMESTER),
    (error: unknown) => (error as { code?: string }).code === "EVALUATION_ANSWER_REQUIRED",
  );
  await assert.rejects(
    writer.saveDraft(RWH, { "0:37103:": 11 }, SEMESTER),
    (error: unknown) => (error as { code?: string }).code === "EVALUATION_INVALID_ANSWER",
  );
  assert.equal(state.submitCalls.length, 0);
});
