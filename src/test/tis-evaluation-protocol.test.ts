import assert from "node:assert/strict";
import test from "node:test";
import {
  EvaluationProtocolClient,
  evaluationTopicParams,
  normaliseEvaluationSnapshot,
  type EvaluationProtocolRequester,
} from "../tis/evaluation-protocol.js";

test("evaluation topic params mirror the browser request fields", () => {
  const params = evaluationTopicParams({
    rwid: "task-1",
    wjid: "wj-1",
    zdmc: "STID",
    ypjcs: 0,
    xypjcs: 1,
    sxz: "token-1",
    pjrdm: "12210000",
    pjrmc: "示例学生",
    bpdm: "bp-1",
    bpmc: "大学化学",
    kcdm: "CH105",
    kcmc: "大学化学",
    rwh: "2026-2027-1-CH105-011",
    xn: "2026-2027",
    xq: "1",
    xnxq: "2026-20271",
    pjlxid: "1",
    sfksqbpj: "1",
    pjfs: "1",
    yxsfktjst: "0",
  });
  assert.equal(params.rwid, "task-1");
  assert.equal(params.wjid, "wj-1");
  assert.equal(params.sxz, "token-1");
  assert.equal(params.xnxq, "2026-20271");
  assert.equal(params.sfscjrwj, "");
  assert.equal(params.proxyFlag, "");
});

test("normaliseEvaluationSnapshot accepts the live result-array shape and typed questions", () => {
  const snapshot = normaliseEvaluationSnapshot({
    code: "200",
    result: [{
      onesjmap: { KCDM: "CH105" },
      pjmap: { PJJGBM: "bm-1" },
      pjxtWjWjbReturnEntity: {
        wjid: "wj-1",
        wjmc: "学生评课程",
        wjfs: "1",
        wjzf: 70,
        nextid: "wj-2",
        backid: null,
        rwid: "task-1",
        wjzblist: [{
          zmc: "总体评价",
          zxssx: "1",
          tklist: [
            { tmid: "37103", tgmc: "通过本课程的学习，本人收获很大", tmlx: "5", tmfz: 8, tmxxlist: [] },
            { tmid: "37119", tgmc: "每周课外学习时间", tmlx: "1", tmfz: 0, tmxxlist: [{ xxmc: "1小时 1h" }, { xxmc: "6小时 6h" }] },
            { tmid: "37120", tgmc: "其他意见和建议", tmlx: "6", tmfz: 0, tmxxlist: [{ tmid: "37120" }] },
          ],
        }],
      },
    }],
  });
  assert.equal(snapshot.code, "200");
  assert.equal(snapshot.entity.wjmc, "学生评课程");
  assert.equal(snapshot.entity.nextid, "wj-2");
  assert.deepEqual(snapshot.onesjmap, { KCDM: "CH105" });
  assert.equal(snapshot.blocks.length, 1);
  assert.equal(snapshot.blocks[0]?.questions.length, 3);
  assert.equal(snapshot.blocks[0]?.questions[0]?.kind, "rating");
  assert.equal(snapshot.blocks[0]?.questions[1]?.kind, "choice");
  assert.deepEqual(snapshot.blocks[0]?.questions[1]?.options, ["1小时 1h", "6小时 6h"]);
  assert.equal(snapshot.blocks[0]?.questions[2]?.kind, "text");
});

test("evaluation protocol client posts checkEvaluable, step, and submit payloads", async () => {
  const calls: Array<{ method: string; path: string; data?: Record<string, unknown> }> = [];
  const snapshot = {
    code: "200",
    result: [{
      onesjmap: { A: 1 },
      pjmap: { B: 2 },
      pjxtWjWjbReturnEntity: { wjid: "wj-2", wjmc: "学生评教师", wjzblist: [] },
    }],
  };
  const requester: EvaluationProtocolRequester = {
    async getJson(path: string, params?: Record<string, string>): Promise<unknown> {
      calls.push({ method: "GET", path, data: params });
      if (path.endsWith("getQuestionnaireTopic")) return snapshot;
      if (path.endsWith("getTaskByRwid")) return { code: "200", result: { rwpjxs: "5", sfycbc: "0" } };
      return { code: "200", result: {} };
    },
    async postJson(path: string, data: Record<string, unknown>): Promise<unknown> {
      calls.push({ method: "POST", path, data });
      if (path.endsWith("checkWhetherTheTaskIsEvaluable")) return { code: "200" };
      if (path.endsWith("stepUpAndDownEvaluationMessage")) return snapshot;
      if (path.endsWith("submitSaveEvaluation")) return { code: "200", result: [{ pjid: "p-1", sfnm: "1" }] };
      return { code: "200" };
    },
  };
  const client = new EvaluationProtocolClient(requester);
  assert.equal(await client.checkEvaluable("task-1"), true);
  const task = await client.taskByRwid("task-1");
  assert.equal(task.rwpjxs, "5");
  const topic = await client.questionnaireTopic({
    rwid: "task-1", wjid: "wj-1", pjrdm: "12210000", xnxq: "2026-20271",
  });
  assert.equal(topic.entity.wjmc, "学生评教师");
  const next = await client.step({
    onesjmap: topic.onesjmap, pjmap: topic.pjmap, pjrdm: "12210000",
    rwid: "task-1", wjid: "wj-2", xnxq: "2026-20271",
  });
  assert.equal(next.entity.wjid, "wj-2");
  const submitted = await client.submit({
    pjidlist: [{ pjid: "p-1", pjbm: "bm-1", sfnm: "1" }],
    pjjglist: [{ pjid: "p-2", pjxxlist: [] }],
    pjzt: "2",
  });
  assert.equal(submitted.code, "200");
  const submitCall = calls.find((call) => call.path.endsWith("submitSaveEvaluation"));
  assert.equal(submitCall?.data?.pjzt, "2");
  assert.equal(submitCall?.data?.proxyFlag, "");
  assert.deepEqual((submitCall?.data?.pjidlist as unknown[])[0], { pjid: "p-1", pjbm: "bm-1", sfnm: "1" });
});
