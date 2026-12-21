import { CliError } from "../core/errors.js";
import {
  asRecord,
  asRecords,
  numberValue,
  stringValue,
} from "./remaining-shared.js";
import type { EvaluationQuestionBlock } from "./remaining-evaluation.js";

/**
 * TIS 学生评教 (personnelEvaluation) protocol details discovered from the
 * student evaluation UI and live requests.
 *
 * Flow (2026-12-21):
 *   1. GET  /personnelEvaluation/listObtainPersonnelEvaluationTasks
 *      -> categories (rwmc "学生评价（理论类）" etc.), each has rwid + firstwjid
 *   2. GET  /personnelEvaluation/listEcaluationRalationshipEnriry
 *      -> one row per course (wjid=first questionnaire id, sxz=identity token)
 *   3. POST /personnelEvaluation/checkWhetherTheTaskIsEvaluable  {rwid}
 *   4. GET  /personnelEvaluation/getQuestionnaireTopic
 *      -> questionnaire snapshot (wjfs=1 打分问卷; wjzblist 学校题; yxwjzblist 学院题)
 *   5. POST /personnelEvaluation/stepUpAndDownEvaluationMessage
 *      -> advances to `nextid` after the current step is saved (3 steps:
 *         学生评课程 -> 学生评教师 (pjlx=2) -> 其他信息 (助教/投入调查/评语))
 *   6. POST /personnelEvaluation/submitSaveEvaluation
 *      -> saves one step or submits the whole task; `pjzt` becomes "2" (已评价)
 *
 * The web UI posts JSON bodies and expects JSON responses with code "200".
 *
 * Key questionnaire fields:
 *   wjid       问卷 id
 *   wjmc       问卷名称 (学生评课程 / 学生评教师 / 其他信息)
 *   wjfs       问卷形式：1 = 打分问卷
 *   wjzf       问卷总分 (e.g. 70 / 30)
 *   nextid / backid  分步评价的下一步/上一步问卷 id
 *   wjzblist   学校题主题列表；每个 zmc 主题下 tklist 是题目
 *   rwid       任务 id; wjssrwid 所属任务 id
 *
 * Question fields:
 *   tmid    题目 id (also sent as wjstid)
 *   tgmc    题干
 *   tmlx    题型：1 单选题, 5 量表题, 6 简答题 (7 也按文本处理)
 *   tmfz    题目分值 (量表题按 0..10 选值时, 满分即题目分值)
 *   tmxxlist 选项列表 (单选题/简答题); xxmc 选项文字, xxda 已选答案数组
 *   tmxxda / tmxxdaqt 量表/其他题型的作答值
 *   sfbd    是否必填 (1 = 必填)
 *
 * Submit payload fields (submitSaveEvaluation):
 *   pjidlist  [{pjid, pjbm, sfnm}] 评价结果 id 列表; sfnm=1 匿名
 *   pjjglist  [{bprdm,bprmc,kcdm,kcmc,pjdf,pjfs,pjid,pjlx,pjmap,pjrdm,
 *               pjrjsdm,pjrxm,pjsx,pjxxlist,rwh,stzjid,wjid,wjssrwid,
 *               wtjjy,xhgs,xnxq,sfxxpj, ...}]
 *   pjxxlist  [{sjly,stlx,wjid,wjssrwid,wjstctid,wjstid,xxdalist,wtjjy?}]
 *   pjzt      "1" 保存 / "2" 提交 (下一步保存也为 "2")
 *   proxyFlag / proxyTargetCode  代填模式参数 (普通学生为空)
 */

export interface EvaluationProtocolRequester {
  /** TIS authenticated GET (query params serialized as URLSearchParams). */
  getJson(path: string, params?: Record<string, string>): Promise<unknown>;
  /** TIS authenticated JSON POST (content-type application/json). */
  postJson(path: string, data: Record<string, unknown>): Promise<unknown>;
}

/** Subset of the relation row used to fetch the questionnaire topic. */
export interface EvaluationRelationRow {
  rwid?: string;
  wjid?: string;
  zdmc?: string;
  ypjcs?: string | number;
  xypjcs?: string | number;
  sxz?: string;
  pjrdm?: string;
  pjrmc?: string;
  bpdm?: string;
  bpmc?: string;
  kcdm?: string;
  kcmc?: string;
  rwh?: string;
  xn?: string;
  xq?: string;
  xnxq?: string;
  pjlxid?: string;
  sfksqbpj?: string;
  pjfs?: string;
  yxsfktjst?: string;
  yxdm?: string;
  pjzt?: string;
  proxyFlag?: string;
  proxyTargetCode?: string;
  [key: string]: unknown;
}

export interface EvaluationQuestionnaireSnapshot {
  code: string;
  /** Raw response `result[0]`. */
  raw: Record<string, unknown>;
  /** `pjxtWjWjbReturnEntity` with wjid/wjmc/wjfs/wjzf/nextid/backid/wjzblist. */
  entity: Record<string, unknown>;
  /** One or two `pjxtPjjgPjjgckb` result rows (sfxxpj=1/2). */
  resultRows: Record<string, unknown>[];
  /** Parsed topic blocks (from wjzblist; same shape as parseEvaluationQuestionBlocks). */
  blocks: EvaluationQuestionBlock[];
  /** `onesjmap` / `pjmap` opaque maps that must be echoed on step/submit calls. */
  onesjmap?: unknown;
  pjmap?: unknown;
}

export interface EvaluationStepInput {
  onesjmap?: unknown;
  pjmap?: unknown;
  pjrdm: string;
  rwid: string;
  wjid: string;
  xnxq: string;
}

export interface EvaluationSubmitPayload {
  pjidlist: Record<string, unknown>[];
  pjjglist: Record<string, unknown>[];
  pjzt: string;
  proxyFlag?: string;
  proxyTargetCode?: string;
}

/** Builds the exact query used by /personnelEvaluation/getQuestionnaireTopic. */
export function evaluationTopicParams(row: EvaluationRelationRow): Record<string, string> {
  return {
    id: "",
    rwid: stringValue(row.rwid),
    wjid: stringValue(row.wjid),
    zdmc: stringValue(row.zdmc),
    ypjcs: stringValue(row.ypjcs),
    xypjcs: stringValue(row.xypjcs),
    sxz: stringValue(row.sxz),
    pjrdm: stringValue(row.pjrdm),
    pjrmc: stringValue(row.pjrmc),
    bpdm: stringValue(row.bpdm),
    bpmc: stringValue(row.bpmc),
    kcdm: stringValue(row.kcdm),
    kcmc: stringValue(row.kcmc),
    rwh: stringValue(row.rwh),
    xn: stringValue(row.xn),
    xq: stringValue(row.xq),
    xnxq: stringValue(row.xnxq),
    pjlxid: stringValue(row.pjlxid),
    sfksqbpj: stringValue(row.sfksqbpj),
    sfscjrwj: "",
    pjfs: stringValue(row.pjfs),
    yxsfktjst: stringValue(row.yxsfktjst) || "0",
    yxdm: stringValue(row.yxdm),
    pjzt: stringValue(row.pjzt),
    proxyFlag: stringValue(row.proxyFlag),
    proxyTargetCode: stringValue(row.proxyTargetCode),
  };
}

/** Normalises either a result array or a `{wjlist:[...]}` snapshot. */
export function normaliseEvaluationSnapshot(payload: unknown): EvaluationQuestionnaireSnapshot {
  const record = asRecord(payload);
  const resultRows = asRecords(record.result);
  const firstResult = resultRows[0] ?? asRecord(asRecords(record.wjlist)[0]);
  const entity = asRecord(firstResult.pjxtWjWjbReturnEntity);
  if (!Object.keys(entity).length) {
    throw new CliError("Evaluation questionnaire response did not include a questionnaire entity.", "SERVICE_PROTOCOL_ERROR", 1, {});
  }
  const blocksSource = asRecords(entity.wjzblist);
  const blocks = blocksSource.map((block) => ({
    title: stringValue(block.zmc) || "Untitled Block",
    order: numberValue(block.zxssx),
    questions: asRecords(block.tklist).map((question) => ({
      id: stringValue(question.tmid),
      text: stringValue(question.tgmc),
      kind: inferKind(question),
      maxScore: numberValue(question.tmfz),
      options: extractOptions(question),
      rawType: stringValue(question.tmlx),
    })),
  }));
  return {
    code: stringValue(record.code),
    raw: firstResult,
    entity,
    resultRows: resultRows.length ? resultRows : asRecords(record.wjlist),
    blocks,
    onesjmap: firstResult.onesjmap,
    pjmap: firstResult.pjmap,
  };
}

function inferKind(question: Record<string, unknown>): "rating" | "text" | "choice" | "unknown" {
  const rawType = stringValue(question.tmlx);
  const options = extractOptions(question);
  if (rawType === "5" || rawType === "rating") return "rating";
  if (rawType === "6" || rawType === "7" || rawType === "text" || rawType === "textarea") return "text";
  if (options.length > 0) return "choice";
  return "unknown";
}

function extractOptions(question: Record<string, unknown>): string[] {
  const explicit = asRecords(question.tmxxlist).map((item) => stringValue(item.xxmc)).filter(Boolean);
  if (explicit.length) return explicit;
  const jsonContent = stringValue(question.jsonContent);
  if (!jsonContent) return [];
  try {
    const parsed = JSON.parse(jsonContent) as unknown;
    if (Array.isArray(parsed)) return parsed.map((item) => stringValue(item)).filter(Boolean);
    const record = asRecord(parsed);
    const options = record.options;
    if (Array.isArray(options)) {
      return options.map((option) => {
        if (typeof option === "string" || typeof option === "number") return String(option);
        const row = asRecord(option);
        return stringValue(row.label) || stringValue(row.text) || stringValue(row.value);
      }).filter(Boolean);
    }
  } catch {
    return [];
  }
  return [];
}

export class EvaluationProtocolClient {
  public constructor(private readonly requester: EvaluationProtocolRequester) {}

  /** Reads the task metadata (rwid/rwpjxs etc.) behind a category. */
  public async taskByRwid(rwid: string): Promise<Record<string, unknown>> {
    const response = asRecord(await this.requester.getJson("/taskManagement/getTaskByRwid", { rwid }));
    return asRecord(response.result);
  }

  /** Asks whether the task can still be evaluated before opening the answer page. */
  public async checkEvaluable(rwid: string): Promise<boolean> {
    const response = asRecord(await this.requester.postJson("/personnelEvaluation/checkWhetherTheTaskIsEvaluable", { rwid }));
    return stringValue(response.code) === "200";
  }

  /** GET /personnelEvaluation/getQuestionnaireTopic — first or resumed step snapshot. */
  public async questionnaireTopic(row: EvaluationRelationRow): Promise<EvaluationQuestionnaireSnapshot> {
    const response = await this.requester.getJson("/personnelEvaluation/getQuestionnaireTopic", evaluationTopicParams(row));
    return normaliseEvaluationSnapshot(response);
  }

  /** POST /personnelEvaluation/stepUpAndDownEvaluationMessage — move to next/prev step. */
  public async step(input: EvaluationStepInput): Promise<EvaluationQuestionnaireSnapshot> {
    const response = await this.requester.postJson("/personnelEvaluation/stepUpAndDownEvaluationMessage", {
      onesjmap: input.onesjmap,
      pjmap: input.pjmap,
      pjrdm: input.pjrdm,
      rwid: input.rwid,
      wjid: input.wjid,
      xnxq: input.xnxq,
    });
    return normaliseEvaluationSnapshot(response);
  }

  /** POST /personnelEvaluation/submitSaveEvaluation — saves or submits the current step. */
  public async submit(payload: EvaluationSubmitPayload): Promise<Record<string, unknown>> {
    const response = asRecord(await this.requester.postJson("/personnelEvaluation/submitSaveEvaluation", {
      pjidlist: payload.pjidlist,
      pjjglist: payload.pjjglist,
      pjzt: payload.pjzt,
      proxyFlag: payload.proxyFlag ?? "",
      proxyTargetCode: payload.proxyTargetCode ?? "",
    }));
    const code = stringValue(response.code);
    if (code !== "200") {
      throw new CliError("TIS evaluation submission was rejected.", "SERVICE_REJECTED", 1, {
        code,
        message: stringValue(response.msg),
      });
    }
    return response;
  }
}
