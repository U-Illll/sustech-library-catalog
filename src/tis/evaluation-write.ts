import { CliError } from "../core/errors.js";
import {
  EvaluationProtocolClient,
  normaliseEvaluationSnapshot,
  type EvaluationProtocolRequester,
  type EvaluationQuestionnaireSnapshot,
  type EvaluationRelationRow,
} from "./evaluation-protocol.js";
import { asRecord, asRecords, compactSemester, numberValue, stringValue } from "./remaining-shared.js";

/**
 * TIS 学生评教 write flow, ported from sustech-mobile `tis/evaluation/EvaluationApi.kt`
 * and `EvaluationModels.kt` (2026-12-21 wire).
 *
 * Reads use `/personnelEvaluation/*`; writing posts one page at a time:
 *   - draft save: every page with `pjzt: "2"`; each response carries draft receipts for the next page
 *   - submit: intermediate pages `pjzt: "2"`, last page `pjzt: "1"`; confirmation is a task re-read
 *     showing status "2"/"5"
 *
 * All tasks are read before every write and the editability guards mirror the app (proxy forms,
 * closed windows, unsupported layouts, non-0/3 statuses are refused before any payload is built).
 */

const ROW_FIELDS = [
  "bprdm", "bprmc", "kcdm", "kcmc", "pjfs", "pjid", "pjlx", "pjrdm", "pjrjsdm", "pjrxm",
  "rwh", "stzjid", "wjid", "wjssrwid", "wtjjy", "xhgs", "xnxq", "sqzt", "yxfz", "sdrs",
  "skjc", "sfnm",
] as const;

export interface EvaluationTaskRef {
  raw: Record<string, unknown>;
  categoryTitle: string;
  deadline: string;
  rwh: string;
  courseCode: string;
  courseName: string;
  teacher: string;
  classInfo: string;
  status: string;
  editable: boolean;
  key: string;
}

export interface EvaluationQuestionView {
  key: string;
  id: string;
  text: string;
  kind: "rating" | "choice" | "text";
  page: number;
  maximum: number;
  required: boolean;
  options: Array<{ id: string; label: string }>;
  answer: string | number | null;
}

export interface EvaluationFormView {
  rwh: string;
  courseCode: string;
  courseName: string;
  classInfo: string;
  taskId: string;
  questionnaireId: string;
  category: string;
  status: string;
  editable: boolean;
  deadline: string;
  pages: Array<{ page: number; wjid: string; wjmc: string; nextid: string }>;
  questions: EvaluationQuestionView[];
}

interface ParsedQuestion extends EvaluationQuestionView {
  optionId: string;
  raw: Record<string, unknown>;
  initialAnswer: string | number | null;
}

interface ParsedPage {
  page: number;
  raw: Record<string, unknown>;
  entity: Record<string, unknown>;
  meta: Record<string, unknown>;
  questions: ParsedQuestion[];
}

export interface LoadedEvaluationForm {
  task: EvaluationTaskRef;
  owner: string;
  pages: ParsedPage[];
  questions: ParsedQuestion[];
}

export type EvaluationAnswers = Record<string, unknown>;

export class TisEvaluationWriter {
  private readonly protocol: EvaluationProtocolClient;
  private userIdCache: string | undefined;

  public constructor(private readonly session: EvaluationProtocolRequester) {
    this.protocol = new EvaluationProtocolClient(session);
  }

  public async currentUserId(): Promise<string> {
    if (this.userIdCache) return this.userIdCache;
    const me = asRecord(await this.session.getJson("/user/me", {}));
    const id = firstString(me, "yhdm", "studentId", "sid", "id");
    if (!id) throw new CliError("TIS user profile did not include an evaluation user ID.", "TIS_PROTOCOL_ERROR", 1, {});
    this.userIdCache = id;
    return id;
  }

  /** Raw relation rows for the current term (the same calls EvaluationStatusClient makes). */
  public async tasks(semester: string): Promise<EvaluationTaskRef[]> {
    const owner = await this.currentUserId();
    const compact = compactSemester(semester);
    const categories = await fetchList(this.session, "/personnelEvaluation/listObtainPersonnelEvaluationTasks", {
      yhdm: owner,
      rwmc: "",
      sfyp: "0",
    }, 20);
    const tasks: EvaluationTaskRef[] = [];
    for (const rawCategory of categories) {
      const category = asRecord(rawCategory);
      const taskId = stringValue(category.rwid);
      const firstWjid = stringValue(category.firstwjid);
      if (!taskId || !firstWjid) continue;
      const rows = await fetchList(this.session, "/personnelEvaluation/listEcaluationRalationshipEnriry", {
        pjrdm: owner,
        wjid: firstWjid,
        bpmc: "",
        sfyp: "0",
        xnxq: compact,
        zc: "",
        xqj: "",
        jc: "",
        skdd: "",
        kkyxdm: "",
        bpssyxdm: "",
        kcmc: "",
        sfcxqbwj: "0",
        rwid: taskId,
        lsjgzt: "",
      }, 50);
      for (const raw of rows) {
        const row = asRecord(raw);
        if (stringValue(row.pjrdm) && stringValue(row.pjrdm) !== owner) {
          throw new CliError("The evaluation task belongs to another account.", "EVALUATION_ACCOUNT_CHANGED", 1, {});
        }
        if (stringValue(row.xnxq) && stringValue(row.xnxq) !== compact) continue;
        const ref = makeTaskRef(row, stringValue(category.rwmc), stringValue(category.rwjssj));
        if (!ref) continue;
        tasks.push(ref);
      }
    }
    return tasks;
  }

  public async findTask(rwh: string, semester: string): Promise<EvaluationTaskRef> {
    const matches = (await this.tasks(semester)).filter((task) => task.rwh === rwh);
    if (matches.length === 0) {
      throw new CliError("No evaluation task matched the provided RWH for this semester.", "EVALUATION_NOT_FOUND", 1, { rwh, semester });
    }
    if (matches.length > 1) {
      throw new CliError("Multiple evaluation tasks matched the RWH; use the official page for this ambiguous entry.", "EVALUATION_AMBIGUOUS", 2, {
        rwh,
        wjid: matches.map((task) => stringValue(task.raw.wjid)),
      });
    }
    return matches[0]!;
  }

  /** Reads every page (following nextid) and parses the questions; read-only. */
  public async load(task: EvaluationTaskRef): Promise<LoadedEvaluationForm> {
    const owner = await this.currentUserId();
    if (stringValue(task.raw.pjrdm) !== owner) {
      throw new CliError("The evaluation task belongs to another account.", "EVALUATION_ACCOUNT_CHANGED", 1, {});
    }
    const topicRow = { ...task.raw } as EvaluationRelationRow;
    if (!stringValue(topicRow.yxdm) && stringValue(task.raw.ctyxdm)) topicRow.yxdm = stringValue(task.raw.ctyxdm);
    let snapshot = await this.protocol.questionnaireTopic(topicRow);
    const pages: ParsedPage[] = [];
    const seenWjid = new Set<string>();
    for (let stepIndex = 0; stepIndex < 12; stepIndex += 1) {
      const parsed = parsePage(snapshot, pages.length, task, owner);
      const pageWjid = stringValue(parsed.entity.wjid);
      if (seenWjid.has(pageWjid)) {
        throw unsupported("Repeated evaluation page identity.");
      }
      seenWjid.add(pageWjid);
      pages.push(parsed);
      const nextId = stringValue(parsed.entity.nextid);
      if (!nextId) break;
      const meta = parsed.meta;
      snapshot = await this.protocol.step({
        onesjmap: snapshot.onesjmap,
        pjmap: snapshot.pjmap,
        pjrdm: stringValue(meta.pjrdm),
        rwid: stringValue(parsed.entity.rwid),
        wjid: nextId,
        xnxq: stringValue(meta.xnxq),
      });
      if (pages.length >= 12) throw unsupported("Evaluation page limit exceeded.");
    }
    const questions = pages.flatMap((page) => page.questions);
    if (questions.length === 0) throw unsupported("Evaluation contains no supported questions.");
    return { task, owner, pages, questions };
  }

  public toView(form: LoadedEvaluationForm, answers?: EvaluationAnswers): EvaluationFormView {
    const merged = mergeAnswers(form, answers);
    return {
      rwh: form.task.rwh,
      courseCode: form.task.courseCode,
      courseName: form.task.courseName,
      classInfo: form.task.classInfo,
      taskId: stringValue(form.task.raw.rwid),
      questionnaireId: stringValue(form.task.raw.wjid),
      category: form.task.categoryTitle,
      status: form.task.status,
      editable: form.task.editable,
      deadline: form.task.deadline,
      pages: form.pages.map((page) => ({
        page: page.page,
        wjid: stringValue(page.entity.wjid),
        wjmc: stringValue(page.entity.wjmc),
        nextid: stringValue(page.entity.nextid),
      })),
      questions: form.questions.map((question) => ({
        key: question.key,
        id: question.id,
        text: question.text,
        kind: question.kind,
        page: question.page,
        maximum: question.maximum,
        required: question.required,
        options: question.options,
        answer: merged.get(question.key) ?? question.initialAnswer,
      })),
    };
  }

  public async saveDraft(rwh: string, answers: EvaluationAnswers, semester: string): Promise<{ saved: true; pages: number; answers: number }> {
    const task = await this.findTask(rwh, semester);
    this.ensureEditable(task);
    const form = await this.load(task);
    const merged = mergeAnswers(form, answers);
    const bodies = form.pages.map((page) => this.draftBody(form, page.page, merged, []));
    const result = await this.executeWrites(form, bodies, false, merged, semester);
    if ("submitted" in result) throw new CliError("Unexpected submission result.", "EVALUATION_PROTOCOL_ERROR", 1, {});
    return result;
  }

  public async submit(rwh: string, answers: EvaluationAnswers, semester: string): Promise<{ submitted: true; taskId: string; status: string }> {
    const task = await this.findTask(rwh, semester);
    this.ensureEditable(task);
    const form = await this.load(task);
    const merged = mergeAnswers(form, answers);
    const missing = form.questions.find((question) => question.required && !hasAnswer(merged.get(question.key)));
    if (missing) {
      throw new CliError("A required evaluation question is unanswered.", "EVALUATION_ANSWER_REQUIRED", 2, {
        key: missing.key,
        text: missing.text,
      });
    }
    const bodies = form.pages.map((page) => this.draftBody(form, page.page, merged, []));
    for (const [index, body] of bodies.entries()) {
      if (index === bodies.length - 1) body.pjzt = "1";
    }
    const result = await this.executeWrites(form, bodies, true, merged, semester);
    if ("saved" in result) throw new CliError("Unexpected draft result.", "EVALUATION_PROTOCOL_ERROR", 1, {});
    return result;
  }

  private ensureEditable(task: EvaluationTaskRef): void {
    if (!task.editable) {
      throw new CliError("This evaluation cannot be edited (already submitted, proxy form, or unsupported status).", "EVALUATION_READ_ONLY", 1, {
        rwh: task.rwh,
        status: task.status,
      });
    }
    const closing = parseDeadline(task.deadline);
    if (closing !== undefined && Date.now() >= closing) {
      throw new CliError("The evaluation window has closed.", "EVALUATION_READ_ONLY", 1, { rwh: task.rwh, deadline: task.deadline });
    }
  }

  private async executeWrites(
    form: LoadedEvaluationForm,
    bodies: Array<Record<string, unknown>>,
    submit: boolean,
    expectedAnswers: Map<string, string | number | null>,
    semester: string,
  ): Promise<{ saved: true; pages: number; answers: number } | { submitted: true; taskId: string; status: string }> {
    let receipts: Record<string, unknown>[] = [];
    for (const [index, body] of bodies.entries()) {
      body.pjidlist = anonymousReceipts(receipts);
      const response = await this.protocol.submit({
        pjidlist: body.pjidlist as Record<string, unknown>[],
        pjjglist: body.pjjglist as Record<string, unknown>[],
        pjzt: stringValue(body.pjzt),
      });
      if (submit && stringValue(body.pjzt) === "1") {
        const fresh = await this.findTask(form.task.rwh, semester || submittedSemester(form.task));
        if (!["2", "5"].includes(fresh.status)) {
          throw new CliError("The evaluation submission could not be confirmed.", "EVALUATION_SUBMISSION_UNCONFIRMED", 1, {
            rwh: form.task.rwh,
            status: fresh.status,
          });
        }
        return { submitted: true, taskId: stringValue(form.task.raw.rwid), status: fresh.status };
      }
      const next = asReceipts(response.result);
      if (next.length === 0) {
        throw new CliError("The evaluation draft save did not return receipts.", "EVALUATION_SAVE_UNCONFIRMED", 1, { page: index });
      }
      receipts = next;
    }
    const verified = await this.load(form.task);
    for (const question of verified.questions) {
      if (normalizeAnswer(question.initialAnswer) !== normalizeAnswer(expectedAnswers.get(question.key) ?? null)) {
        throw new CliError("The saved answers did not match the readback.", "EVALUATION_SAVE_UNCONFIRMED", 1, { key: question.key });
      }
    }
    return { saved: true, pages: bodies.length, answers: form.questions.filter((question) => hasAnswer(expectedAnswers.get(question.key))).length };
  }

  private draftBody(
    form: LoadedEvaluationForm,
    pageIndex: number,
    answers: Map<string, string | number | null>,
    priorReceipts: Record<string, unknown>[],
  ): Record<string, unknown> {
    const page = form.pages[pageIndex];
    if (!page) throw new CliError("Unknown evaluation page.", "EVALUATION_PROTOCOL_ERROR", 1, { page: pageIndex });
    const entity = page.entity;
    const meta = page.meta;
    const row: Record<string, unknown> = {};
    for (const field of ROW_FIELDS) row[field] = meta[field] ?? null;
    row.sfnm = "1";
    row.pjmap = structuredClone(page.raw.pjmap ?? {});
    row.pjsx = 1;
    row.sfxxpj = "1";
    const firstMeta = form.pages[0]?.meta ?? {};
    row.zsxz = firstMeta.pjrjsdm ?? null;
    const items: Record<string, unknown>[] = [];
    let score = 0;
    let scoreFinite = true;
    for (const question of page.questions) {
      const value = answers.get(question.key) ?? null;
      validateAnswer(question, value);
      const values: unknown[] = [];
      if (value !== null && value !== "") {
        if (question.kind === "rating") {
          const initial = question.initialAnswer;
          const savedRaw = Array.isArray(question.raw.tmxxda) ? question.raw.tmxxda[0] : undefined;
          values.push(initial !== null && normalizeAnswer(initial) === normalizeAnswer(value) && typeof savedRaw === "string"
            ? savedRaw
            : value);
          const maxScore = numberValue(question.raw.tmfz) ?? 0;
          score += (Number(value) / question.maximum) * maxScore;
        } else if (question.kind === "choice") {
          values.push(value);
          const option = asRecords(question.raw.tmxxlist).find((entry) => stringValue(entry.tmxxid) === String(value));
          score += numberValue(option?.xxfz) ?? 0;
        } else {
          values.push(value);
        }
      }
      const item: Record<string, unknown> = {
        sjly: "1",
        stlx: question.raw.tmlx,
        wjid: entity.wjid,
        wjssrwid: entity.rwid,
        wjstctid: question.optionId,
        wjstid: question.id,
        xxdalist: values,
      };
      if (question.kind === "choice") item.wtjjy = stringValue(question.raw.tmxxdaqt);
      items.push(item);
    }
    if (!scoreFinite || !Number.isFinite(score)) throw new CliError("Invalid evaluation score.", "EVALUATION_PROTOCOL_ERROR", 1, {});
    row.pjxxlist = items;
    row.pjdf = Math.round(score * 1e8) / 1e8;
    return {
      pjidlist: anonymousReceipts(priorReceipts),
      pjjglist: [row],
      pjzt: "2",
    };
  }
}

function parsePage(snapshot: EvaluationQuestionnaireSnapshot, pageIndex: number, task: EvaluationTaskRef, owner: string): ParsedPage {
  const raw = snapshot.raw;
  const entity = asRecord(raw.pjxtWjWjbReturnEntity);
  const meta = asRecord(asRecords(raw.pjxtPjjgPjjgckb)[0]);
  if (!Object.keys(entity).length || !Object.keys(meta).length) throw unsupported("Missing evaluation page entity or target.");
  const wjid = stringValue(entity.wjid);
  if (!wjid || stringValue(entity.wjfs) !== "1" || asRecords(entity.yxwjzblist).length > 0) {
    throw unsupported("This evaluation layout requires the official page.");
  }
  const courses = stringValue(meta.kcdm).split(",").map((entry) => entry.trim());
  const sections = stringValue(meta.rwh).split(",").map((entry) => entry.trim());
  const rawTask = task.raw;
  const exactSubject = stringValue(meta.kcdm) === task.courseCode && stringValue(meta.rwh) === task.rwh;
  const context = asRecord(raw.onesjmap);
  const groupedTeacher = stringValue(meta.pjlx) === "2" && courses.length > 1 && courses.length === sections.length
    && courses.every((entry) => entry === task.courseCode) && sections.includes(task.rwh)
    && Object.keys(context).length > 0
    && stringValue(context.KCDM) === task.courseCode && stringValue(context.RWH) === task.rwh
    && stringValue(context.PJRDM) === owner;
  if (stringValue(entity.rwid) !== stringValue(rawTask.rwid)
    || stringValue(meta.wjssrwid) !== stringValue(entity.rwid)
    || stringValue(meta.wjid) !== wjid
    || stringValue(meta.xnxq) !== stringValue(rawTask.xnxq)
    || !(exactSubject || groupedTeacher)
    || (pageIndex === 0 && wjid !== stringValue(rawTask.wjid))) {
    throw unsupported("Evaluation page identity does not match the selected task.");
  }
  for (const candidate of [meta, entity, raw]) {
    if (isProxy(candidate)) throw unsupported("Proxy evaluation forms are not supported by the CLI.");
    if (candidate.lsjgzt !== undefined && candidate.lsjgzt !== null && !["0", "3"].includes(stringValue(candidate.lsjgzt))) {
      throw unsupported("This evaluation page cannot be edited; use the official page.");
    }
  }
  if (!raw.pjmap || !raw.onesjmap) throw unsupported("Missing evaluation page context.");
  const blocks = asRecords(entity.wjzblist);
  if (blocks.length === 0) throw unsupported("Missing evaluation sections.");
  const questions: ParsedQuestion[] = [];
  for (const block of blocks) {
    for (const rawQuestion of asRecords(block.tklist)) {
      if (stringValue(rawQuestion.sfyct) === "2" || stringValue(rawQuestion.sfzjt) === "1") {
        throw unsupported("Conditional questions require the official page.");
      }
      const rawType = stringValue(rawQuestion.tmlx);
      const kind: "rating" | "choice" | "text" | undefined =
        rawType === "5" ? "rating" : rawType === "1" ? "choice" : rawType === "6" ? "text" : undefined;
      if (!kind) throw unsupported("Unknown evaluation question type.");
      let maximum = 0;
      if (kind === "rating") {
        const scale = stringValue(rawQuestion.txlx);
        if (scale === "2") maximum = 5;
        else if (scale === "3") maximum = 100;
        else if (scale === "4") maximum = 10;
        else throw unsupported("Unknown rating scale.");
      }
      const optionsRaw = asRecords(rawQuestion.tmxxlist);
      const options = optionsRaw.map((entry) => ({ id: stringValue(entry.tmxxid), label: stringValue(entry.xxmc) }));
      if (options.some((entry) => !entry.id) || new Set(options.map((entry) => entry.id)).size !== options.length
        || (kind !== "rating" && options.length === 0)) {
        throw unsupported("Unsupported evaluation options.");
      }
      const base = {
        id: stringValue(rawQuestion.tmid),
        kind,
        page: pageIndex,
        maximum,
        required: stringValue(rawQuestion.sfbd) === "1",
        raw: rawQuestion,
      };
      if (kind === "text") {
        for (const optionRow of optionsRaw) {
          const optionId = stringValue(optionRow.tmxxid);
          const saved = readSavedAnswer(optionRow.xxda, kind);
          const text = [stringValue(rawQuestion.tgmc), stringValue(optionRow.xxmc)].filter(Boolean).join("\n");
          if (!base.id || !optionId) throw unsupported("Missing or duplicate question identity.");
          questions.push({
            ...base,
            id: base.id,
            optionId,
            key: `${pageIndex}:${base.id}:${optionId}`,
            text,
            options: [],
            initialAnswer: saved,
            answer: saved,
          });
        }
      } else {
        const saved = readSavedAnswer(rawQuestion.tmxxda, kind);
        if (!base.id) throw unsupported("Missing or duplicate question identity.");
        questions.push({
          ...base,
          optionId: "",
          key: `${pageIndex}:${base.id}:`,
          text: stringValue(rawQuestion.tgmc),
          options: kind === "choice" ? options : [],
          initialAnswer: saved,
          answer: saved,
        });
      }
    }
  }
  return { page: pageIndex, raw, entity, meta, questions };
}

function readSavedAnswer(value: unknown, kind: "rating" | "choice" | "text"): string | number | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  if (value.length > 1) throw unsupported("Multiple saved answers require the official page.");
  const raw = value[0];
  if (raw === null || raw === undefined || raw === "") return null;
  if (kind === "rating") {
    const asString = String(raw).trim();
    if (/^[0-9]+(?:\.0+)?$/.test(asString)) return Number.parseInt(asString, 10);
    return asString;
  }
  return String(raw);
}

function makeTaskRef(raw: Record<string, unknown>, categoryTitle: string, deadline: string): EvaluationTaskRef | undefined {
  const rwid = stringValue(raw.rwid);
  const wjid = stringValue(raw.wjid);
  const rwh = stringValue(raw.rwh);
  if (!rwid || !wjid || !rwh) return undefined;
  const status = stringValue(raw.lsjgzt) || "0";
  const key = [stringValue(raw.xnxq), rwid, wjid, stringValue(raw.bpdm) || stringValue(raw.bprdm), rwh].join("|");
  const teacher = firstString(raw, "skjsmc", "bpmc");
  return {
    raw,
    categoryTitle,
    deadline,
    rwh,
    courseCode: stringValue(raw.kcdm),
    courseName: stringValue(raw.kcmc),
    teacher,
    classInfo: stringValue(raw.bj),
    status,
    editable: (status === "0" || status === "3") && !isProxy(raw),
    key,
  };
}

function mergeAnswers(form: LoadedEvaluationForm, answers?: EvaluationAnswers): Map<string, string | number | null> {
  const merged = new Map<string, string | number | null>();
  for (const question of form.questions) merged.set(question.key, question.initialAnswer);
  if (!answers) return merged;
  for (const [key, rawValue] of Object.entries(answers)) {
    const question = form.questions.find((entry) => entry.key === key);
    if (!question) {
      throw new CliError("Unknown evaluation question key in answers file.", "EVALUATION_UNKNOWN_QUESTION", 2, { key });
    }
    const value = normaliseInput(question, rawValue);
    validateAnswer(question, value);
    merged.set(key, value);
  }
  return merged;
}

function normaliseInput(question: ParsedQuestion, value: unknown): string | number | null {
  if (value === null || value === undefined || value === "") return null;
  if (question.kind === "rating") {
    const numeric = typeof value === "number" ? value : Number(String(value).trim());
    if (!Number.isInteger(numeric)) throw invalidAnswer(question, "rating must be an integer between 0 and the maximum");
    return numeric;
  }
  if (question.kind === "choice") {
    const label = String(value);
    const match = question.options.find((option) => option.id === label) ?? question.options.find((option) => option.label === label);
    if (!match) throw invalidAnswer(question, "choice must match one of the options (id or label)");
    return match.id;
  }
  if (typeof value !== "string" && typeof value !== "number") throw invalidAnswer(question, "text must be a string");
  return String(value);
}

function validateAnswer(question: ParsedQuestion, value: string | number | null): void {
  if (value === null) return;
  if (question.kind === "rating") {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > question.maximum) {
      throw invalidAnswer(question, `rating must be an integer 0..${question.maximum}`);
    }
    return;
  }
  if (question.kind === "choice") {
    if (typeof value !== "string" || !question.options.some((option) => option.id === value)) {
      throw invalidAnswer(question, "choice does not match an option id");
    }
    return;
  }
  if (typeof value !== "string") throw invalidAnswer(question, "text answer must be a string");
}

function invalidAnswer(question: ParsedQuestion, reason: string): CliError {
  return new CliError(`Invalid answer for ${question.key}: ${reason}.`, "EVALUATION_INVALID_ANSWER", 2, { key: question.key });
}

function hasAnswer(value: unknown): boolean {
  return value !== null && value !== undefined && value !== "";
}

function normalizeAnswer(value: unknown): string | number | null {
  if (value === null || value === undefined || value === "") return null;
  return typeof value === "number" ? value : String(value);
}

function anonymousReceipts(receipts: Record<string, unknown>[]): Record<string, unknown>[] {
  return receipts.map((receipt) => ({ ...receipt, sfnm: "1" }));
}

function asReceipts(value: unknown): Record<string, unknown>[] {
  const rows = Array.isArray(value) ? value : [];
  return rows.map((row) => asRecord(row)).filter((row) => text(row.pjid) !== "");
}

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function firstString(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (value !== null && value !== undefined && String(value).trim() !== "") return String(value).trim();
  }
  return "";
}

function isProxy(record: Record<string, unknown>): boolean {
  const flag = stringValue(record.proxyFlag).toLowerCase();
  const target = stringValue(record.proxyTargetCode).toLowerCase();
  return !["", "0", "false", "null"].includes(flag) || !["", "0", "null"].includes(target);
}

function parseDeadline(deadline: string): number | undefined {
  const trimmed = deadline.trim();
  if (!trimmed) return undefined;
  const iso = trimmed.includes("T") ? trimmed : trimmed.replace(" ", "T");
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}+08:00`;
  const parsed = Date.parse(withZone);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function submittedSemester(task: EvaluationTaskRef): string {
  const raw = task.raw;
  const xn = stringValue(raw.xn);
  const xq = stringValue(raw.xq);
  if (xn && xq) return `${xn}-${xq}`;
  const compact = stringValue(raw.xnxq);
  if (/^\d{4}-\d{4}\d$/.test(compact)) return `${compact.slice(0, 9)}-${compact.slice(9)}`;
  return "";
}

function unsupported(message: string): CliError {
  return new CliError(message, "EVALUATION_UNSUPPORTED", 1, {});
}

async function fetchList(
  session: EvaluationProtocolRequester,
  path: string,
  params: Record<string, string>,
  pageSize: number,
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  const seenPages = new Set<string>();
  for (let page = 1; page <= 100; page += 1) {
    const response = asRecord(await session.getJson(path, {
      ...params,
      pageNum: String(page),
      pageSize: String(pageSize),
    }));
    const code = stringValue(response.code);
    if (code && code !== "200") {
      throw new CliError("TIS evaluation endpoint rejected the paginated read.", "EVALUATION_ERROR", 1, {
        path,
        code,
        message: stringValue(response.message),
      });
    }
    const result = asRecord(response.result);
    const pageRows = asRecords(result.list);
    if (pageRows.length === 0) return rows;
    const fingerprint = JSON.stringify(pageRows);
    if (seenPages.has(fingerprint)) throw new CliError("TIS evaluation pagination repeated a page.", "EVALUATION_PAGINATION_ERROR", 1, { path, page });
    seenPages.add(fingerprint);
    rows.push(...pageRows);
    const pages = numberValue(result.pages ?? result.totalPage ?? result.totalPages);
    const total = numberValue(result.total ?? result.totalCount);
    if (pages !== undefined && page >= pages) return rows;
    if (total !== undefined && rows.length >= total) return rows;
    if (pages === undefined && total === undefined && pageRows.length < pageSize) return rows;
  }
  throw new CliError("TIS evaluation pagination exceeded the safe page limit.", "EVALUATION_PAGINATION_LIMIT", 1, { path });
}

// Re-exported for tests that want to assert the snapshot normaliser is still the one used upstream.
export { normaliseEvaluationSnapshot };

export function formatEvaluationForm(view: EvaluationFormView): string {
  const lines = [
    `Teaching evaluation · ${view.courseCode} ${view.courseName}${view.classInfo ? ` · ${view.classInfo}` : ""}`,
    `  rwh ${view.rwh} · task ${view.taskId} · status ${view.status}${view.deadline ? ` · 截止 ${view.deadline}` : ""}`,
    `  pages ${view.pages.length}: ${view.pages.map((page) => `${page.wjmc}(${page.wjid})`).join(" → ")}`,
  ];
  for (const question of view.questions) {
    const scale = question.kind === "rating" ? `0..${question.maximum}` : question.kind === "text" ? "text" : "choice";
    const requiredFlag = question.required ? " *required" : "";
    const answer = question.answer === null || question.answer === undefined ? "—" : String(question.answer);
    lines.push(`  [${question.key}] (${scale}${requiredFlag}) ${question.text.replace(/\n/g, " / ")}`);
    if (question.kind === "choice") {
      lines.push(`      options: ${question.options.map((option) => `${option.id}=${option.label}`).join(" | ")}`);
    }
    lines.push(`      current: ${answer}`);
  }
  return lines.join("\n");
}
