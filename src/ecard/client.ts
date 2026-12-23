import { CliError } from "../core/errors.js";
import { CasSession, type CasServiceConfig } from "../sso/cas.js";

/**
 * 校园卡（一卡通）: the epay H5 pages behind `campuscard.sustech.edu.cn`.
 *
 * This is the same wire the Android app's `EcardApi.kt` reads:
 *   GET /epay/h5/accountinfo  -> 姓名 / 学工号 / 账户余额 / 学校 / 专业 / 班级
 *   GET /epay/h5/bill         -> 消费流水 card list
 *   GET /epay/vcard/index     -> CSRF meta (only needed for the rotating QR code)
 *
 * The session is a CAS login against `/epay/j_spring_cas_security_check`.
 * A 302 back to CAS means the session expired; a 403 means the card service
 * wants the campus network (or a VPN back to campus).
 */
export const ECARD_BASE = "https://campuscard.sustech.edu.cn";
export const ECARD_CAS_SERVICE = `${ECARD_BASE}/epay/j_spring_cas_security_check`;
export const ECARD_SPA_BASE = "https://campuscard.xh.sustech.edu.cn/";
export const ECARD_WECHAT_GATEWAY = "https://wechat.xh.sustech.edu.cn/redirect";

export interface EcardAccount {
  /** 姓名 */
  name: string;
  /** 学工号 */
  sid: string;
  /** 账户余额 as shown (e.g. "39.4") */
  balance: string;
  /** Account balance parsed to a number (0 when the page did not carry one). */
  balanceValue: number;
  /** 学校 */
  school: string;
  /** 专业 */
  major: string;
  /** 班级 */
  className: string;
}

export interface EcardBill {
  /** 消费类型 / 商户 */
  type: string;
  /** 金额 as shown (e.g. "-12.50" or "20.00") */
  amount: string;
  /** Numeric part of the amount (0 when unparseable). */
  amountValue: number;
  /** 交易时间 as shown */
  time: string;
  /** 状态 (成功 / 失败 …) */
  status: string;
}

export function ecardCasConfig(studentId: string): CasServiceConfig {
  return {
    name: "Campus card",
    baseUrl: ECARD_BASE,
    serviceUrl: ECARD_CAS_SERVICE,
    sessionCache: {
      validationPath: "/epay/h5/accountinfo",
      validateText: (text) => text.includes("学工号") && text.includes(studentId),
    },
  };
}

export class EcardClient {
  public constructor(private readonly session: CasSession) {}

  public async login(): Promise<void> {
    await this.session.login();
  }

  /** 账户信息（余额等） */
  public async account(): Promise<EcardAccount> {
    const html = await this.getText("/epay/h5/accountinfo");
    const map = parseAccountCells(html);
    const balance = map.get("账户余额") ?? "";
    return {
      name: map.get("姓名") ?? "",
      sid: map.get("学工号") ?? "",
      balance,
      balanceValue: parseAmount(balance),
      school: map.get("学校") ?? "",
      major: map.get("专业") ?? "",
      className: map.get("班级") ?? "",
    };
  }

  /** 消费流水，最新在前 */
  public async bills(): Promise<EcardBill[]> {
    const html = await this.getText("/epay/h5/bill");
    return parseBills(html);
  }

  private async getText(path: string): Promise<string> {
    const response = await this.session.get(path, { accept: "text/html,application/xhtml+xml" });
    if (response.status === 403) {
      throw new CliError("The campus card service requires the campus network (or a VPN back to campus).", "ECARD_CAMPUS_NETWORK_REQUIRED", 1, { status: 403 });
    }
    return response.text();
  }
}

/** `<div class="weui-cell__bd"><p>KEY</p></div><div class="weui-cell__ft">VALUE</div>` */
export function parseAccountCells(html: string): Map<string, string> {
  const cells = new Map<string, string>();
  const pattern = /<div class="weui-cell__bd">\s*<p>([\s\S]*?)<\/p>\s*<\/div>\s*<div class="weui-cell__ft">([\s\S]*?)<\/div>/g;
  for (const match of html.matchAll(pattern)) {
    const key = clean(match[1] ?? "");
    const value = clean(match[2] ?? "");
    if (key) cells.set(key, value);
  }
  return cells;
}

/** Mirrors `EcardApi.bill()`: split on the `weui-media-box` card class and read four fields. */
export function parseBills(html: string): EcardBill[] {
  const bills: EcardBill[] = [];
  // The page also carries a client-side template string containing the same class name.
  const markup = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "");
  for (const block of markup.split("weui-media-box weui-media-box_text").slice(1)) {
    const title = /<h4 class="weui-media-box__title"[^>]*>([\s\S]*?)<\/h4>/.exec(block)?.[1] ?? "";
    const divs = [...title.matchAll(/<div[^>]*>([^<]*)<\/div>/g)].map((match) => clean(match[1] ?? ""));
    const time = clean(/color:#999;flex:\s*1">([^<]*)<\/div>/.exec(block)?.[1] ?? "");
    const status = clean(/<span class="label label-[^"]*"[^>]*>([^<]*)<\/span>/.exec(block)?.[1] ?? "");
    const type = divs[0] ?? "";
    const amount = divs[1] ?? "";
    if (!type && !amount) continue;
    bills.push({ type, amount, amountValue: parseAmount(amount), time, status });
  }
  return bills;
}

export function parseAmount(raw: string): number {
  const match = /-?[0-9]+(?:\.[0-9]+)?/.exec(raw);
  const value = match ? Number.parseFloat(match[0]) : Number.NaN;
  return Number.isFinite(value) ? value : 0;
}

/** `https://wechat.xh.sustech.edu.cn/redirect?businessUrl=…` — opens only inside a WeChat client. */
export function ecardRechargeUrl(amount: number): string {
  const business = amount > 0 ? `${ECARD_SPA_BASE}?pay_money=${trimAmount(amount)}` : ECARD_SPA_BASE;
  return `${ECARD_WECHAT_GATEWAY}?businessUrl=${encodeURIComponent(business)}`;
}

function trimAmount(value: number): string {
  return String(value);
}

function clean(raw: string): string {
  return raw.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}
