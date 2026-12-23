import { randomUUID } from "node:crypto";
import type { Credentials } from "../core/credentials.js";
import { CliError } from "../core/errors.js";
import { USER_AGENT } from "../core/version.js";
import { decodePng } from "../sso/png.js";
import { SLIDER_MIN_SCORE, sliderPointPayload, solveSliderPuzzle, type SliderPuzzleResult } from "../sso/cas-slider.js";

export const EHALL_BASE = "https://ehall.sustech.edu.cn";
/** The classic student-leave application (qjgl) published inside the xgxsfw deployment. */
export const EHALL_LEAVE_APP_ID = "5162656398211701";
export const EHALL_LEAVE_APP_NAME = "qjgl";

const CAS_BASE = "https://cas.sustech.edu.cn";
const DEFAULT_TIMEOUT_MS = 30_000;
const CAS_LOGIN_MARKER = /cas\.sustech\.edu\.cn\/cas\/login/u;
const CAS_LOGIN_PAGE_TITLE = /<title>\s*Login\s*-\s*Central Authentication Service/u;

interface Cookie {
  name: string;
  value: string;
  domain: string;
  path: string;
}

class CookieJar {
  private readonly cookies = new Map<string, Cookie>();

  public add(response: Response, responseUrl: string): void {
    const headers = response.headers as Headers & { getSetCookie?: () => string[] };
    const values = headers.getSetCookie?.() ?? singleSetCookie(headers);
    const defaultDomain = new URL(responseUrl).hostname;

    for (const raw of values) {
      const [first, ...attributes] = raw.split(";");
      if (!first) continue;
      const delimiter = first.indexOf("=");
      if (delimiter <= 0) continue;
      const name = first.slice(0, delimiter).trim();
      const value = first.slice(delimiter + 1).trim();
      let domain = defaultDomain;
      let path = "/";
      for (const attribute of attributes) {
        const eq = attribute.indexOf("=");
        const attributeName = (eq >= 0 ? attribute.slice(0, eq) : attribute).trim().toLowerCase();
        const attributeValue = eq >= 0 ? attribute.slice(eq + 1).trim() : "";
        if (attributeName === "domain" && attributeValue) domain = attributeValue.replace(/^\./u, "").toLowerCase();
        if (attributeName === "path" && attributeValue) path = attributeValue;
      }
      this.cookies.set(`${name}|${domain}|${path}`, { name, value, domain, path });
    }
  }

  public header(url: URL): string | undefined {
    const values = [...this.cookies.values()]
      .filter((cookie) => domainMatches(url.hostname, cookie.domain) && url.pathname.startsWith(cookie.path))
      .map((cookie) => `${cookie.name}=${cookie.value}`);
    return values.length > 0 ? values.join("; ") : undefined;
  }
}

export interface EhallSessionConfig {
  baseUrl?: string;
  timeoutMs?: number;
}

/**
 * A protocol-level session for the ehall (wisedu) deployments used by SUSTech student services.
 *
 * SUSTech routes browser sign-ins through `amp-auth-adapter`, which mints a per-attempt CAS
 * service URL that carries a dynamic `sessionToken`; the shared `CasSession` helper only supports
 * static services, so this class ports the full chain: adapter -> CAS login (including the
 * "authentication warning" proceed page for accounts without security questions) -> service
 * callback -> ehall cookies.
 */
export class EhallSession {
  private readonly baseUrl: URL;
  private readonly cookies = new CookieJar();
  private readonly timeoutMs: number;
  private authenticated = false;

  public constructor(
    private readonly credentials: Credentials,
    config: EhallSessionConfig = {},
  ) {
    const base = config.baseUrl ?? EHALL_BASE;
    const url = new URL(base);
    if (url.protocol !== "https:") {
      throw new CliError("ehall base URL must use HTTPS.", "UNSAFE_SERVICE_URL", 1, { field: "baseUrl" });
    }
    this.baseUrl = url;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  public get sid(): string {
    return this.credentials.sid;
  }

  public async login(): Promise<void> {
    if (this.authenticated) return;

    const serviceUrl = `${this.baseUrl.origin}/login`;
    const adapterUrl = `${this.baseUrl.origin}/amp-auth-adapter/login?service=${encodeURIComponent(serviceUrl)}`;
    const adapter = await this.requestRaw(adapterUrl);
    const location = adapter.headers.get("location");
    if (!(adapter.status === 200 || [301, 302, 303, 307, 308].includes(adapter.status))) {
      throw new CliError("ehall sign-in entry point did not respond as expected.", "EHALL_UNAVAILABLE", 1, {
        status: adapter.status,
      });
    }
    if (location && !CAS_LOGIN_MARKER.test(location)) {
      // The adapter itself returned a redirect that is not CAS; treat as protocol drift.
      throw new CliError("ehall sign-in entry point redirected to an unexpected location.", "EHALL_PROTOCOL_ERROR", 1, {
        to: new URL(location, adapterUrl).hostname,
      });
    }
    if (location) {
      await this.loginViaCas(new URL(location, adapterUrl).toString());
    }

    // Verify the resulting session. The historical getConfigUserInfo probe stops echoing the
    // student id when its server-side user lookup breaks, so fall back to the authed-only
    // service-center feed whose hasLogin flag is reliable.
    const probe = await this.requestRaw(
      `${this.baseUrl.origin}/xgxsfw/sys/swpubapp/userinfo/getConfigUserInfo.do?USERID=${encodeURIComponent(this.credentials.sid)}`,
      { method: "POST" },
    );
    const probeBody = await probe.text();
    let verified = probe.status === 200 && probeBody.includes(this.credentials.sid);
    let detail: Record<string, unknown> = { status: probe.status, bodySample: collapseText(probeBody).slice(0, 160) };
    if (!verified) {
      const fallback = await this.requestRaw(
        `${this.baseUrl.origin}/jsonp/serviceCenterData.json?searchKey=&containLabels=false`,
        {
          method: "GET",
          headers: {
            "x-requested-with": "XMLHttpRequest",
            accept: "application/json, text/javascript, */*; q=0.01",
          },
        },
      );
      const fallbackText = await fallback.text();
      let hasLogin = false;
      try {
        hasLogin = (JSON.parse(fallbackText) as { hasLogin?: boolean }).hasLogin === true;
      } catch {
        hasLogin = false;
      }
      verified = fallback.status === 200 && hasLogin;
      detail = {
        probeStatus: probe.status,
        fallbackStatus: fallback.status,
        hasLogin,
        bodySample: collapseText(fallbackText).slice(0, 160),
      };
    }
    if (!verified) {
      throw new CliError("The ehall session could not be verified after sign-in.", "AUTHENTICATION_FAILED", 2, detail);
    }
    this.authenticated = true;
  }

  /** Solve the CAS aj-captcha blockPuzzle slider in the same cookie jar and return `captchaVerification`. */
  private async solveSliderChallenge(loginUrl: string): Promise<string> {
    const clientUid = `slider${randomUUID()}`;
    const headers = {
      "content-type": "application/json;charset=UTF-8",
      "accept-language": "zh-CN",
      origin: CAS_BASE,
      referer: loginUrl,
    };
    let lastDetail: Record<string, unknown> = {};
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const challengeResponse = await this.requestRaw(`${CAS_BASE}/captcha/api/get`, {
        method: "POST",
        headers,
        body: JSON.stringify({ captchaType: "blockPuzzle", clientUid, ts: Date.now(), projectCode: "sustech_cas" }),
      });
      const challenge = await challengeResponse.json().catch(() => undefined) as
        | { success?: boolean; repMsg?: string; repData?: { originalImageBase64?: string; jigsawImageBase64?: string; secretKey?: string; token?: string } }
        | undefined;
      const repData = challenge?.repData;
      if (!challenge?.success || !repData?.originalImageBase64 || !repData.jigsawImageBase64 || !repData.secretKey || !repData.token) {
        lastDetail = { attempt, stage: "get", reason: challenge?.repMsg ?? "empty challenge" };
        continue;
      }
      let point: SliderPuzzleResult;
      try {
        point = solveSliderPuzzle(
          decodePng(Buffer.from(repData.originalImageBase64, "base64")),
          decodePng(Buffer.from(repData.jigsawImageBase64, "base64")),
        );
      } catch (error) {
        lastDetail = { attempt, stage: "solve", reason: error instanceof Error ? error.message : String(error) };
        continue;
      }
      if (point.score < SLIDER_MIN_SCORE) {
        lastDetail = { attempt, stage: "solve", reason: "low match score", score: Number(point.score.toFixed(3)) };
        continue;
      }
      const { pointJson, captchaVerification } = sliderPointPayload(repData.secretKey, repData.token, point.x, point.y);
      const checkResponse = await this.requestRaw(`${CAS_BASE}/captcha/api/check`, {
        method: "POST",
        headers,
        body: JSON.stringify({ captchaType: "blockPuzzle", pointJson, token: repData.token, clientUid, projectCode: "sustech_cas", ts: Date.now() }),
      });
      const verdict = await checkResponse.json().catch(() => undefined) as { success?: boolean; repMsg?: string } | undefined;
      if (verdict?.success) return captchaVerification;
      lastDetail = { attempt, stage: "check", reason: verdict?.repMsg ?? "rejected" };
    }
    throw new CliError(
      "CAS requires an interactive CAPTCHA and the slider solver could not pass it.",
      "CAS_INTERACTIVE_CHALLENGE_REQUIRED",
      2,
      { passwordSubmitted: false, captchaSolver: lastDetail },
    );
  }

  private async loginViaCas(casLoginUrl: string): Promise<void> {
    const pageResponse = await this.requestRaw(casLoginUrl);
    const page = await pageResponse.text();
    const execution = /name=["']execution["']\s+value=["']([^"']+)["']/u.exec(page)?.[1];
    if (!execution) {
      throw new CliError("CAS login page did not include an execution token.", "CAS_PROTOCOL_ERROR", 1, {});
    }
    let captchaVerification = "";
    if (/name=["']g-recaptcha-response["']/iu.test(page) && /slideVerify|captchaVerification|su-recaptcha/iu.test(page)) {
      if (!sliderSolverEnabled()) {
        throw new CliError(
          "CAS currently requires an interactive slide CAPTCHA that the CLI will not bypass. Sign in through the official browser page, or unset SUSTECH_CAS_SLIDER=0 to let the bundled slider solver attempt the challenge.",
          "CAS_INTERACTIVE_CHALLENGE_REQUIRED",
          2,
          { passwordSubmitted: false },
        );
      }
      captchaVerification = await this.solveSliderChallenge(casLoginUrl);
    }

    const form = new URLSearchParams({
      username: this.credentials.sid,
      password: this.credentials.password,
      execution,
      _eventId: "submit",
      geolocation: "",
    });
    if (captchaVerification) form.set("g-recaptcha-response", captchaVerification);
    let result = await this.requestRaw(casLoginUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });

    if (result.status === 200) {
      const html = await result.text();
      const proceedExecution = /name=["']execution["']\s+value=["']([^"']+)["']/u.exec(html)?.[1];
      const isWarningPage = /_eventId["']?\s+value=["']proceed["']/u.test(html) || html.includes("认证警告");
      if (isWarningPage && proceedExecution) {
        const proceedForm = new URLSearchParams({
          execution: proceedExecution,
          _eventId: "proceed",
          continue: "继续",
          geolocation: "",
        });
        result = await this.requestRaw(casLoginUrl, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: proceedForm.toString(),
        });
      } else {
        throw new CliError("CAS rejected the credentials or returned an unrecognized page.", "AUTHENTICATION_FAILED", 2, {
          status: result.status,
          bodySample: collapseText(html).slice(0, 160),
        });
      }
    }

    const callback = result.headers.get("location");
    if (!callback) {
      throw new CliError("CAS did not return a service callback after sign-in.", "AUTHENTICATION_FAILED", 2, {
        status: result.status,
      });
    }
    await this.followRedirects(new URL(callback, casLoginUrl).toString());
  }

  /** Follows a bounded redirect chain (allowing only ehall/CAS hosts), returning the final response. */
  private async followRedirects(startUrl: string, maxHops = 10): Promise<Response> {
    let url = startUrl;
    let response: Response | undefined;
    for (let hop = 0; hop < maxHops; hop += 1) {
      response = await this.requestRaw(url);
      const location = response.headers.get("location");
      if (![301, 302, 303, 307, 308].includes(response.status) || !location) return response;
      const next = new URL(location, url);
      if (next.protocol === "http:" && next.hostname.toLowerCase() === this.baseUrl.hostname.toLowerCase()) {
        // ehall sometimes answers an SSO hop with http://<same host>; keep the chain on HTTPS.
        next.protocol = "https:";
      }
      if (!this.hostAllowed(next.hostname)) {
        throw new CliError("Login chain attempted to leave the ehall/CAS hosts.", "UNSAFE_REDIRECT", 1, {
          to: next.hostname,
        });
      }
      url = next.toString();
    }
    throw new CliError("Login chain exceeded the redirect limit.", "TOO_MANY_REDIRECTS", 1, {});
  }

  private hostAllowed(hostname: string): boolean {
    const allowed = [this.baseUrl.hostname, new URL(CAS_BASE).hostname];
    return allowed.some((host) => domainMatches(hostname.toLowerCase(), host.toLowerCase()));
  }

  /**
   * Issues a service request against the ehall origin, transparently re-authenticating when the
   * server answers with a CAS redirect or an HTML sign-in page (short-lived sessions).
   */
  public async serviceFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const url = new URL(path, this.baseUrl).toString();
    if (!this.authenticated) await this.login();
    let response = await this.requestRaw(url, init);
    if (this.looksLikeSignInWall(response)) {
      this.authenticated = false;
      await this.login();
      response = await this.requestRaw(url, init);
    }
    return response;
  }

  private looksLikeSignInWall(response: Response): boolean {
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location") ?? "";
      return CAS_LOGIN_MARKER.test(location);
    }
    const contentType = response.headers.get("content-type") ?? "";
    return response.status === 200 && contentType.includes("text/html");
  }

  public async getJson(path: string): Promise<unknown> {
    const response = await this.serviceFetch(path, { method: "GET", headers: { accept: "application/json, text/javascript, */*; q=0.01" } });
    return this.parseJson(response, path);
  }

  public async postJsonOrEmpty(path: string, data?: Record<string, string | number>): Promise<unknown> {
    const body = new URLSearchParams();
    if (data) for (const [key, value] of Object.entries(data)) body.set(key, String(value));
    const response = await this.serviceFetch(path, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
        "x-requested-with": "XMLHttpRequest",
        accept: "application/json, text/javascript, */*; q=0.01",
      },
      body: body.toString(),
    });
    return this.parseJson(response, path);
  }

  private async parseJson(response: Response, path: string): Promise<unknown> {
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok) {
      const sample = await response
        .clone()
        .text()
        .then((text) => collapseText(text).slice(0, 160))
        .catch(() => undefined);
      throw new CliError("ehall request failed.", "SERVICE_HTTP_ERROR", 1, {
        path,
        status: response.status,
        ...(sample ? { bodySample: sample } : {}),
      });
    }
    if (!contentType.toLowerCase().includes("json")) {
      const sample = await response
        .clone()
        .text()
        .then((text) => collapseText(text).slice(0, 160))
        .catch(() => undefined);
      throw new CliError(
        "ehall returned non-JSON content; the session may have expired or the endpoint path was rejected.",
        "SERVICE_SESSION_EXPIRED",
        1,
        { path, ...(sample ? { bodySample: sample } : {}) },
      );
    }
    try {
      return await response.json();
    } catch (error) {
      throw new CliError("ehall returned invalid JSON.", "SERVICE_PROTOCOL_ERROR", 1, {
        path,
        cause: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async requestRaw(url: string, init: RequestInit = {}): Promise<Response> {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") {
      throw new CliError("Service request attempted to leave HTTPS.", "UNSAFE_SERVICE_URL", 1, { host: parsed.hostname });
    }
    const headers = new Headers(init.headers);
    const cookie = this.cookies.header(parsed);
    if (cookie) headers.set("cookie", cookie);
    headers.set("user-agent", USER_AGENT);
    const signal = init.signal ?? AbortSignal.timeout(this.timeoutMs);
    let response: Response;
    try {
      response = await fetch(url, { ...init, headers, redirect: "manual", signal });
    } catch (error) {
      const timedOut = signal.aborted;
      throw new CliError(
        timedOut ? "ehall request timed out." : "Could not reach ehall.",
        timedOut ? "NETWORK_TIMEOUT" : "NETWORK_ERROR",
        1,
        { cause: error instanceof Error ? error.message : String(error) },
      );
    }
    this.cookies.add(response, url);
    return response;
  }
}

function sliderSolverEnabled(): boolean {
  const value = process.env.SUSTECH_CAS_SLIDER?.trim().toLowerCase();
  return value !== "0" && value !== "false" && value !== "off";
}

function singleSetCookie(headers: Headers): string[] {
  const value = headers.get("set-cookie");
  return value ? [value] : [];
}

function collapseText(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

function domainMatches(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}
