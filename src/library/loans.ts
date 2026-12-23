import { Agent } from "undici";
import { constants as cryptoConstants } from "node:crypto";
import { CliError } from "../core/errors.js";
import type { Credentials } from "../core/credentials.js";
import { browserTlsOptions } from "../core/fingerprint.js";
import { CasSession, type CasServiceConfig } from "../sso/cas.js";

/**
 * Primo my-account (loans / counters / renew), ported from sustech-mobile
 * `library/LoansApi.kt` (2026-10-05 wire) because the library's Primo host
 * still uses legacy TLS renegotiation and Node's fetch refuses it by default.
 *
 * Chain:
 *   1. CAS login with service = `<primo>/infra/casRedirect?ctx=/primaws`
 *   2. GET `primaws/suprimaExtLogin?...&auth=CAS` → HTML ticket form
 *   3. POST `/primaws/pdsHandleLogin` with the ticket → landing URL carries `loginId`
 *   4. GET `/primaws/rest/pub/loginJwtCache/<loginId>` → signed-in JWT
 *   5. `/primaws/rest/priv/myaccount/*` with `Authorization: Bearer "<jwt>"` (literal quotes)
 */
export const PRIMO_BASE = "https://sustc.primo.exlibrisgroup.com.cn";
const PRIMO_INST = "86SUSTC_INST";
const VID = "86SUSTC_INST:86SUSTC";
const VID_ENCODED = encodeURIComponent(VID);
const MYACCOUNT = "/primaws/rest/priv/myaccount";

export interface LibraryLoansCounter {
  fines: string;
  loans: number;
  historyLoans: number;
  requests: number;
  deposits?: string;
}

export interface LibraryLoan {
  loanId: string;
  title: string;
  author: string;
  year: string;
  barcode: string;
  loanDate: string;
  dueDate: string;
  returnDate: string;
  renewed: string;
  callNumber: string;
  location: string;
  subLocation: string;
  category: string;
}

export type LibraryLoanType = "active" | "history";

interface PrimoEnvelope {
  status?: unknown;
  "reply-code"?: unknown;
  "reply-text"?: unknown;
  data?: unknown;
  [key: string]: unknown;
}

/** Node's fetch rejects Primo's legacy renegotiation; a dedicated Agent with SSL_OP_LEGACY_SERVER_CONNECT does not. */
export function createLegacyTlsAgent(): Agent {
  const tls = browserTlsOptions();
  return new Agent({
    connect: {
      secureOptions: cryptoConstants.SSL_OP_LEGACY_SERVER_CONNECT,
      ...(tls ? {
        ciphers: tls.ciphers,
        sigalgs: tls.sigalgs,
        ecdhCurve: tls.ecdhCurve,
        minVersion: tls.minVersion,
        maxVersion: tls.maxVersion,
      } : {}),
    } as ConstructorParameters<typeof Agent>[0] extends { connect?: infer C } ? C : never,
  });
}

export function libraryLoansCasConfig(dispatcher: Agent): CasServiceConfig {
  return {
    name: "Library account",
    baseUrl: PRIMO_BASE,
    serviceUrl: `${PRIMO_BASE}/infra/casRedirect?ctx=/primaws`,
    timeoutMs: 30_000,
    dispatcher,
  };
}

export class LibraryLoansClient {
  private readonly session: CasSession;
  private jwt: string | undefined;
  private signedIn = false;

  public constructor(credentials: Credentials) {
    this.session = new CasSession(credentials, libraryLoansCasConfig(createLegacyTlsAgent()));
  }

  public async signIn(): Promise<void> {
    await this.session.login();
    const target = `${PRIMO_BASE}/discovery/account?vid=${VID_ENCODED}&section=loans&lang=zh-CN&fromLogin=true`;
    const ext = `${PRIMO_BASE}/primaws/suprimaExtLogin`
      + `?institution=${PRIMO_INST}&lang=zh-CN`
      + `&target-url=${encodeURIComponent(target)}`
      + `&authenticationProfile=CAS2&idpCode=CAS2&auth=CAS&view=${VID_ENCODED}&isSilent=false`;
    const extResponse = await this.session.fetch(ext, {
      headers: { "x-requested-with": "XMLHttpRequest", accept: "text/html,application/xhtml+xml" },
    });
    const extBody = await extResponse.text();
    let landing = extResponse.url;
    const ticket = /name="ticket" value="([^"]+)"/.exec(extBody)?.[1];
    if (ticket) {
      const update = ticket;
      const form = new URLSearchParams({ ticket: update, update: "Apply" }).toString();
      const pds = await this.session.fetch("/primaws/pdsHandleLogin", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-requested-with": "XMLHttpRequest",
          accept: "text/html,application/xhtml+xml",
        },
        body: form,
      });
      await pds.text();
      landing = pds.url;
    }
    const loginId = /loginId=([^&]+)/.exec(landing)?.[1];
    if (!loginId) {
      throw new CliError("The library session did not establish a Primo loginId.", "LIBRARY_LOGIN_FAILED", 1, {
        stage: ticket ? "pdsHandleLogin" : "suprimaExtLogin",
      });
    }
    const mint = await this.session.get(
      `/primaws/rest/pub/loginJwtCache/${encodeURIComponent(loginId)}?vid=${VID_ENCODED}`,
      { "x-requested-with": "XMLHttpRequest", accept: "application/json" },
    );
    const token = (await mint.text()).trim().replace(/^"|"$/g, "");
    if (!token.startsWith("eyJ")) {
      throw new CliError("The library did not return a signed-in session token.", "LIBRARY_LOGIN_FAILED", 1, {});
    }
    this.jwt = token;
    this.signedIn = true;
  }

  public async counters(): Promise<LibraryLoansCounter> {
    return parseLibraryCounters(await this.myAccount<Record<string, unknown>>(`/counters?lang=zh-CN`));
  }

  public async loans(type: LibraryLoanType = "active", bulk = 50): Promise<LibraryLoan[]> {
    const safeBulk = Math.min(Math.max(Math.trunc(bulk), 1), 200);
    return parseLibraryLoans(await this.myAccount<Record<string, unknown>>(
      `/loans?bulk=${safeBulk}&lang=zh-CN&offset=1&type=${type}`,
    ));
  }

  /** POST /myaccount/renew_loan burns one renewal quota; callers preview unless `commit` is true. */
  public async renew(loanId: string, commit = false): Promise<Record<string, unknown>> {
    if (!commit) {
      return {
        dryRun: true,
        loanId,
        method: "POST",
        url: `${PRIMO_BASE}${MYACCOUNT}/renew_loan`,
        body: { id: loanId, lang: "zh-CN" },
      };
    }
    const data = await this.myAccount<Record<string, unknown>>("/renew_loan", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ id: loanId, lang: "zh-CN" }),
    });
    const renewed = asArray(asRecord(asRecord(data).loans).loan)[0];
    return renewed ? asRecord(renewed) : { renewed: true };
  }

  private async ensureSignedIn(): Promise<void> {
    if (!this.signedIn || !this.jwt) await this.signIn();
  }

  private async myAccount<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
    await this.ensureSignedIn();
    const headers = new Headers(init.headers);
    headers.set("x-requested-with", "XMLHttpRequest");
    headers.set("accept", "application/json");
    headers.set("authorization", `Bearer "${this.jwt}"`);
    const response = await this.session.fetch(`${MYACCOUNT}${path}`, { ...init, headers });
    const textBody = await response.text();
    let envelope: PrimoEnvelope;
    try {
      envelope = JSON.parse(textBody) as PrimoEnvelope;
    } catch {
      throw new CliError("The library returned a non-JSON account response.", "LIBRARY_PROTOCOL_ERROR", 1, {
        path: path.split("?")[0],
      });
    }
    if (text(envelope, "reply-code") === "0002") {
      // Patron session expired (or the quoted JWT was rejected): sign in once and retry.
      this.jwt = undefined;
      this.signedIn = false;
      if (!retry) {
        throw new CliError("The library rejected the signed-in account session.", "LIBRARY_SESSION_EXPIRED", 1, {});
      }
      return this.myAccount<T>(path, init, false);
    }
    if (text(envelope, "status") !== "ok") {
      throw new CliError("The library rejected the request.", "LIBRARY_REQUEST_REJECTED", 1, {
        path: path.split("?")[0],
        status: text(envelope, "status"),
        replyCode: text(envelope, "reply-code"),
        replyText: text(envelope, "reply-text"),
      });
    }
    return asRecord(envelope.data) as T;
  }
}

export function parseLibraryCounters(data: Record<string, unknown>): LibraryLoansCounter {
  const actions = asArray(asRecord(data.listofactions).action);
  let fines = "0";
  let loans = 0;
  let historyLoans = 0;
  let requests = 0;
  let deposits: string | undefined;
  for (const raw of actions) {
    const row = asRecord(raw);
    const type = text(row, "type");
    const value = text(row, "value");
    if (type === "Fines") fines = value;
    else if (type === "Loans") loans = Number.parseInt(value, 10) || 0;
    else if (type === "HistoryLoans") historyLoans = Number.parseInt(value, 10) || 0;
    else if (type === "Requests") requests = Number.parseInt(value, 10) || 0;
    else if (type === "Deposits") deposits = value;
  }
  return { fines, loans, historyLoans, requests, ...(deposits !== undefined ? { deposits } : {}) };
}

export function parseLibraryLoans(data: Record<string, unknown>): LibraryLoan[] {
  const rows = asArray(asRecord(asRecord(data).loans).loan);
  const loans: LibraryLoan[] = [];
  for (const raw of rows) {
    const row = asRecord(raw);
    const loanId = text(row, "loanid");
    if (!loanId) continue;
    loans.push({
      loanId,
      title: text(row, "title"),
      author: text(row, "author"),
      year: text(row, "year"),
      barcode: text(row, "itembarcode"),
      loanDate: text(row, "loandate"),
      dueDate: text(row, "duedate"),
      returnDate: text(row, "returndate"),
      renewed: text(row, "renew"),
      callNumber: text(row, "callnumber"),
      location: text(row, "mainlocationname"),
      subLocation: text(row, "secondarylocationname"),
      category: text(row, "itemcategoryname"),
    });
  }
  return loans;
}

/** `lib.sustech.edu.cn/main.htm` headcount block (same regexes as sustech-mobile LibraryApi.inside). */
export interface LibraryInside {
  total: number;
  places: Array<{ name: string; people: number }>;
  hours: string;
}

export function parseLibraryInside(html: string): LibraryInside {
  const cleaned = html.replace(/<!--[\s\S]*?-->/g, " ");
  const totalMatch = /在馆人数：<span class="num">(\d+)<\/span>/.exec(cleaned);
  const places: Array<{ name: string; people: number }> = [];
  for (const match of cleaned.matchAll(/class="name">([^<]+)<\/span><span class="num2">(\d+)<\/span>/g)) {
    places.push({ name: (match[1] ?? "").trim(), people: Number.parseInt(match[2] ?? "0", 10) });
  }
  const hours = /class="num">(\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2})</.exec(cleaned)?.[1]?.trim() ?? "";
  return { total: totalMatch ? Number.parseInt(totalMatch[1] ?? "0", 10) : 0, places, hours };
}

export function formatLibraryInside(inside: LibraryInside): string {
  const lines = [`Library inside · 馆内人数 ${inside.total}${inside.hours ? ` · 开放时间 ${inside.hours}` : ""}`];
  if (inside.places.length === 0) lines.push("  (no per-building counts on the homepage)");
  for (const place of inside.places) lines.push(`  ${place.name}: ${place.people}`);
  return lines.join("\n");
}

export function formatLibraryCounters(counters: LibraryLoansCounter): string {
  return [
    "Library account · 我的借阅",
    `  借阅中 ${counters.loans} · 历史 ${counters.historyLoans} · 预约 ${counters.requests} · 罚款 ${counters.fines}`,
    ...(counters.deposits !== undefined ? [`  押金/预存 ${counters.deposits}`] : []),
  ].join("\n");
}

export function formatLibraryLoans(loans: readonly LibraryLoan[], type: LibraryLoanType): string {
  const lines = [`Library loans · ${type === "history" ? "历史借阅" : "当前借阅"} · ${loans.length}`];
  if (loans.length === 0) {
    lines.push("  (no loans)");
    return lines.join("\n");
  }
  for (const loan of loans) {
    const due = type === "active" ? ` 到期 ${loan.dueDate || "—"}` : (loan.returnDate ? ` 归还 ${loan.returnDate}` : "");
    const renewed = loan.renewed ? ` · 续借 ${loan.renewed}` : "";
    const where = [loan.location, loan.subLocation].filter(Boolean).join(" / ");
    lines.push(`  [${loan.loanId}] ${loan.title || "(untitled)"}${loan.author ? ` · ${loan.author}` : ""}${due}${renewed}`);
    if (where || loan.callNumber) lines.push(`      ${[where, loan.callNumber].filter(Boolean).join(" · ")}`);
  }
  return lines.join("\n");
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (value === null || value === undefined) return "";
  return typeof value === "string" ? value : String(value);
}
