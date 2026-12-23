import { randomUUID } from "node:crypto";
import type { Credentials } from "../core/credentials.js";
import { CliError } from "../core/errors.js";
import { SessionCache } from "../core/session-cache.js";
import { USER_AGENT } from "../core/version.js";
import { recordValue, stringValue, type ServiceAdapter } from "./base.js";
import { BOOKING_BASE } from "./booking.js";
import { buildCasLoginForm, extractCasExecution } from "../sso/cas-form.js";

const CAS_BASE = "https://cas.sustech.edu.cn/cas";
export const BOOKING_SERVICE_URL = `${BOOKING_BASE}/redirect`;
const GET_USER_PROFILE_PATH = "/api/SystemApi/GetUserProfile";
const DEFAULT_TIMEOUT_MS = 30_000;
const OFF_CAMPUS_BODY = "Access forbidden, please contact administrator.";
type BookingMutationMethod = "AddMeeting" | "CancelMeeting";

export const BOOKING_READ_ONLY_PATHS = new Set<string>([
  GET_USER_PROFILE_PATH,
  "/api/SystemApi/GetMeetingByMeetingRoomList",
  "/api/SystemApi/GetMeetingRoomAllByCondition",
  "/api/SystemApi/GetMyMeetings",
]);

interface Cookie {
  name: string;
  value: string;
  domain: string;
  path: string;
}

export interface BookingAuthConfig {
  baseUrl?: string;
  serviceUrl?: string;
  submitValue?: string | null;
  allowedRedirectHosts?: readonly string[];
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Opt-in encrypted cookie/token cache (same AES-256-GCM SessionCache used by the CAS session). */
  sessionCache?: { configDir?: string };
}

export interface BookingUserProfile {
  name: string;
  sid: string;
  department?: string;
}

export class BookingSession implements ServiceAdapter {
  public readonly name = "booking";
  private readonly baseUrl: URL;
  private readonly serviceUrl: URL;
  private readonly submitValue: string | null;
  private readonly allowedRedirectHosts: ReadonlySet<string>;
  private readonly fetchImpl: typeof fetch;
  private readonly cookies = new CookieJar();
  private readonly cache?: SessionCache;
  private cacheWrite: Promise<boolean> = Promise.resolve(false);
  private token?: string;
  private profile?: BookingUserProfile;
  private authenticated = false;

  public constructor(
    private readonly credentials: Credentials,
    config: BookingAuthConfig = {},
  ) {
    this.baseUrl = httpsUrl(config.baseUrl ?? BOOKING_BASE, "baseUrl");
    this.serviceUrl = httpsUrl(config.serviceUrl ?? BOOKING_SERVICE_URL, "serviceUrl");
    this.submitValue = config.submitValue ?? "提交";
    const casHost = new URL(CAS_BASE).hostname;
    this.allowedRedirectHosts = new Set([
      casHost,
      this.baseUrl.hostname,
      this.serviceUrl.hostname,
      ...(config.allowedRedirectHosts ?? []),
    ].map((host) => host.toLowerCase()));
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (config.sessionCache) {
      this.cache = new SessionCache(credentials, this.serviceUrl.toString(), config.sessionCache.configDir);
    }
  }

  private readonly timeoutMs: number;

  public get userProfile(): BookingUserProfile | undefined {
    return this.profile;
  }

  public adapter(): ServiceAdapter {
    return this;
  }

  public async login(): Promise<void> {
    if (this.authenticated) return;
    if (this.cache) {
      if (await this.restoreCachedSession()) {
        this.authenticated = true;
        return;
      }
      await this.invalidateCache();
    }
    const loginUrl = `${CAS_BASE}/login?service=${encodeURIComponent(this.serviceUrl.toString())}`;
    const loginPage = await this.requestRaw(loginUrl);
    if (!loginPage.ok) {
      throw new CliError("CAS login page could not be loaded for booking.", "CAS_UNAVAILABLE", 1, {
        service: this.name,
        status: loginPage.status,
      });
    }
    const page = await loginPage.text();
    const execution = extractCasExecution(page);
    if (!execution) {
      throw new CliError("CAS login page did not include an execution token for booking.", "CAS_PROTOCOL_ERROR", 1, {
        service: this.name,
      });
    }

    const form = buildCasLoginForm(page, {
      username: this.credentials.sid,
      password: this.credentials.password,
      execution,
      fallbackSubmitName: this.submitValue === null ? null : "submit",
      fallbackSubmitValue: this.submitValue ?? "提交",
    });
    let loginResult = await this.requestRaw(loginUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    }, { followRedirects: false });
    if (loginResult.status === 200) {
      // CAS "Authentication Succeeded with Warnings" page requires an explicit proceed submit.
      const notice = await loginResult.clone().text();
      const proceedExecution = /name=["']execution["']\s+value=["']([^"']+)["']/.exec(notice)?.[1];
      if (proceedExecution && /name=["']_eventId["']\s+value=["']proceed["']/i.test(notice)) {
        const proceedForm = new URLSearchParams({
          execution: proceedExecution,
          _eventId: "proceed",
          continue: "继续",
          geolocation: "",
        });
        loginResult = await this.requestRaw(loginResult.url || loginUrl, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: proceedForm.toString(),
        }, { followRedirects: false });
      }
    }
    if (![301, 302, 303].includes(loginResult.status)) {
      throw new CliError("CAS rejected the booking credentials.", "AUTHENTICATION_FAILED", 2, {
        service: this.name,
        status: loginResult.status,
      });
    }
    const location = loginResult.headers.get("location");
    if (!location) {
      throw new CliError("CAS did not return a booking service ticket.", "CAS_PROTOCOL_ERROR", 1, {
        service: this.name,
      });
    }
    const ticketUrl = new URL(location, loginUrl);
    if (!isStandardHttps(ticketUrl) || !this.allowedRedirectHosts.has(ticketUrl.hostname.toLowerCase())) {
      throw new CliError("CAS attempted an unsafe booking redirect.", "UNSAFE_REDIRECT", 1, {
        service: this.name,
        to: ticketUrl.hostname,
      });
    }
    if (ticketUrl.origin !== this.serviceUrl.origin || ticketUrl.pathname !== this.serviceUrl.pathname) {
      throw new CliError("CAS returned a ticket for an unexpected booking service URL.", "UNSAFE_REDIRECT", 1, {
        service: this.name,
        to: ticketUrl.hostname,
        path: ticketUrl.pathname,
      });
    }
    const ticket = ticketUrl.searchParams.get("ticket");
    if (!ticket) {
      throw new CliError("CAS booking redirect did not include a service ticket.", "CAS_PROTOCOL_ERROR", 1, {
        service: this.name,
      });
    }

    const landing = await this.requestRaw(ticketUrl.toString());
    if (!landing.ok) {
      throw new CliError("Booking did not accept the CAS ticket.", "AUTHENTICATION_FAILED", 2, {
        service: this.name,
        status: landing.status,
      });
    }

    this.token = await this.exchangeTicket(ticket);
    this.authenticated = true;
    await this.persistCacheSession();
  }

  public async fetch(input: string, init: RequestInit = {}): Promise<Response> {
    const url = new URL(input, this.baseUrl);
    if (!isStandardHttps(url) || url.origin !== this.baseUrl.origin) {
      throw new CliError("A booking request attempted to leave the configured origin.", "UNSAFE_SERVICE_URL", 1, {
        service: this.name,
        host: url.hostname,
      });
    }
    enforceReadOnly(url, init.method ?? "GET");
    if (!this.authenticated) await this.login();
    const response = await this.requestRaw(
      url.toString(),
      withAuthorization(init, this.token),
      { followRedirects: false },
    );
    if (isRedirect(response.status)) {
      throw new CliError("Booking read endpoints are not allowed to redirect.", "UNSAFE_REDIRECT", 1, {
        service: this.name,
        path: url.pathname,
        status: response.status,
      });
    }
    if (response.status === 401) await this.invalidateCache();
    return response;
  }

  private async restoreCachedSession(): Promise<boolean> {
    const payload = await this.cache?.load();
    if (!isRecord(payload)) return false;
    if (typeof payload.token !== "string" || !payload.token) return false;
    if (payload.cookies !== undefined && !this.cookies.restore(payload.cookies, this.baseUrl)) return false;
    this.token = payload.token;
    const profile = isRecord(payload.profile) ? payload.profile : undefined;
    if (profile && typeof profile.name === "string" && typeof profile.sid === "string") {
      this.profile = {
        name: profile.name,
        sid: profile.sid,
        ...(typeof profile.department === "string" ? { department: profile.department } : {}),
      };
    }
    return this.validateCachedSession();
  }

  private async validateCachedSession(): Promise<boolean> {
    if (!this.token) return false;
    let response: Response;
    try {
      response = await this.requestRaw(
        new URL("/api/SystemApi/GetMyMeetings", this.baseUrl).toString(),
        withAuthorization({
          method: "POST",
          headers: { accept: "application/json, text/javascript, */*; q=0.01", "content-type": "application/json" },
          body: JSON.stringify({
            MessageType: 1002,
            MessageID: randomUUID(),
            Data: { page: 1, rows: 1 },
          }),
        }, this.token),
        { followRedirects: false },
      );
    } catch {
      return false;
    }
    if (!response.ok || isRedirect(response.status)) return false;
    try {
      const payload = recordValue(await response.json());
      return payload.IsSuccess === true;
    } catch {
      return false;
    }
  }

  private async persistCacheSession(): Promise<boolean> {
    this.cacheWrite = this.cacheWrite.then(async () => {
      if (!this.cache || !this.token) return false;
      const cookies = this.cookies.snapshot(this.baseUrl);
      await this.cache.save({ token: this.token, profile: this.profile, cookies });
      return true;
    }).catch(() => false);
    return this.cacheWrite;
  }

  private async invalidateCache(): Promise<void> {
    this.authenticated = false;
    this.token = undefined;
    this.profile = undefined;
    this.cookies.clear();
    await this.cache?.clear().catch(() => undefined);
  }

  public async addMeeting(input: {
    roomId: string;
    title: string;
    start: string;
    end: string;
    participants: number;
    description?: string;
  }): Promise<Record<string, unknown>> {
    return this.invokeMutation("AddMeeting", {
      MeetingRoomID: input.roomId,
      MeetingName: input.title,
      MeetingStart: input.start,
      MeetingEnd: input.end,
      NumberOfParticipants: input.participants,
      MeetingDesc: input.description ?? "",
    });
  }

  public async cancelMeeting(meetingId: string): Promise<Record<string, unknown>> {
    return this.invokeMutation("CancelMeeting", {
      MeetingID: meetingId,
    });
  }

  private async exchangeTicket(ticket: string): Promise<string> {
    const response = await this.requestRaw(new URL(GET_USER_PROFILE_PATH, this.baseUrl).toString(), {
      method: "POST",
      headers: {
        accept: "application/json, text/javascript, */*; q=0.01",
        "content-type": "application/json",
        "x-requested-with": "XMLHttpRequest",
      },
      body: JSON.stringify({
        MessageType: 1001,
        MessageID: randomUUID(),
        Data: {
          Url: this.serviceUrl.toString(),
          St: ticket,
        },
      }),
    });
    const text = await response.text();
    if (looksOffCampus(response.status, text)) {
      throw new CliError(
        "Booking blocked the request before login. This usually means the current network is outside the SUSTech campus access path.",
        "NETWORK_RESTRICTED",
        1,
        { service: this.name, status: response.status },
      );
    }
    if (!response.ok) {
      throw new CliError("Booking user-profile handshake failed.", "AUTHENTICATION_FAILED", 2, {
        service: this.name,
        status: response.status,
      });
    }
    let payload: Record<string, unknown>;
    try {
      payload = recordValue(JSON.parse(text));
    } catch (error) {
      throw new CliError("Booking user-profile handshake returned invalid JSON.", "SERVICE_PROTOCOL_ERROR", 1, {
        service: this.name,
        cause: error instanceof Error ? error.message : String(error),
      });
    }
    if (payload.IsSuccess !== true) {
      throw new CliError("Booking user-profile handshake was rejected.", "AUTHENTICATION_FAILED", 2, {
        service: this.name,
        message: stringValue(payload.Message),
        errorCode: payload.ErrorCode,
      });
    }
    const data = recordValue(payload.Data);
    const token = stringValue(data.Token);
    if (!token) {
      throw new CliError("Booking user-profile handshake did not return a token.", "CAS_PROTOCOL_ERROR", 1, {
        service: this.name,
      });
    }
    const info = recordValue(data.UserInfoModel ?? data.UserInfo);
    this.profile = {
      name: stringValue(info.XM ?? info.TrueName ?? data.name ?? data.Name ?? data.XM ?? data.trueName),
      sid: stringValue(
        info.YHM ?? info.UserCode ?? info.LogonName ?? data.sid ?? data.SID ?? data.UserCode ?? data.logonName ?? this.credentials.sid,
        this.credentials.sid,
      ),
      department: optionalString(
        info.DeptName ?? info.DepartmentName ?? data.deptName ?? data.DeptName ?? data.department ?? data.DepartmentName,
      ),
    };
    return token;
  }

  private async invokeMutation(method: BookingMutationMethod, data: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.authenticated) await this.login();
    const url = new URL(`/api/SystemApi/${method}`, this.baseUrl);
    const response = await this.requestRaw(url.toString(), withAuthorization({
      method: "POST",
      headers: {
        accept: "application/json, text/javascript, */*; q=0.01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        MessageType: 1002,
        MessageID: randomUUID(),
        Data: data,
      }),
    }, this.token), { followRedirects: false });
    if (isRedirect(response.status)) {
      throw new CliError("Booking mutation endpoints are not allowed to redirect.", "UNSAFE_REDIRECT", 1, {
        service: this.name,
        operation: method,
        path: url.pathname,
        status: response.status,
      });
    }
    const text = await response.text();
    if (looksOffCampus(response.status, text)) {
      throw new CliError(
        "Booking blocked the mutation request before it could complete. Verify campus-network access before retrying manually.",
        "NETWORK_RESTRICTED",
        1,
        { service: this.name, operation: method, status: response.status },
      );
    }
    if (!response.ok) {
      throw new CliError("Booking mutation returned an HTTP error.", "SERVICE_HTTP_ERROR", 1, {
        service: this.name,
        operation: method,
        status: response.status,
      });
    }
    let payload: Record<string, unknown>;
    try {
      payload = recordValue(JSON.parse(text));
    } catch (error) {
      throw new CliError("Booking mutation returned invalid JSON.", "SERVICE_PROTOCOL_ERROR", 1, {
        service: this.name,
        operation: method,
        cause: error instanceof Error ? error.message : String(error),
      });
    }
    if (payload.IsSuccess !== true) {
      throw new CliError("Booking mutation was rejected by the upstream service.", "SERVICE_UPSTREAM_ERROR", 1, {
        service: this.name,
        operation: method,
        errorCode: payload.ErrorCode,
        message: stringValue(payload.Message) || "unknown error",
      });
    }
    return recordValue(payload.Data);
  }

  private async requestRaw(
    url: string,
    init: RequestInit = {},
    options: { followRedirects?: boolean } = {},
  ): Promise<Response> {
    let currentUrl = url;
    let method = (init.method ?? "GET").toUpperCase();
    let body = init.body;
    let headers = new Headers(init.headers);
    const signal = init.signal ?? AbortSignal.timeout(this.timeoutMs);
    const followRedirects = options.followRedirects ?? true;

    for (let redirects = 0; redirects < 8; redirects += 1) {
      const parsedUrl = new URL(currentUrl);
      const requestHeaders = new Headers(headers);
      requestHeaders.set("user-agent", USER_AGENT);
      const cookie = this.cookies.header(parsedUrl);
      requestHeaders.delete("cookie");
      if (cookie) requestHeaders.set("cookie", cookie);

      let response: Response;
      try {
        response = await this.fetchImpl(currentUrl, {
          method,
          body,
          headers: requestHeaders,
          redirect: "manual",
          signal,
        });
      } catch (error) {
        const timedOut = signal.aborted;
        throw new CliError(
          timedOut ? "Booking request timed out." : "Could not reach booking.",
          timedOut ? "NETWORK_TIMEOUT" : "NETWORK_ERROR",
          1,
          { service: this.name, cause: error instanceof Error ? error.message : String(error) },
        );
      }
      this.cookies.add(response, currentUrl);

      if (!followRedirects || !isRedirect(response.status)) return response;
      const location = response.headers.get("location");
      if (!location) return response;
      const nextUrl = new URL(location, currentUrl);
      if (!isStandardHttps(nextUrl) || !this.allowedRedirectHosts.has(nextUrl.hostname.toLowerCase())) {
        throw new CliError("Booking/CAS attempted an unsafe redirect.", "UNSAFE_REDIRECT", 1, {
          service: this.name,
          from: parsedUrl.hostname,
          to: nextUrl.hostname,
        });
      }
      const crossOrigin = nextUrl.origin !== parsedUrl.origin;
      if (crossOrigin && (response.status === 307 || response.status === 308) && method !== "GET" && method !== "HEAD") {
        throw new CliError("Booking/CAS refused to forward a request body across origins.", "UNSAFE_REDIRECT", 1, {
          service: this.name,
          from: parsedUrl.hostname,
          to: nextUrl.hostname,
        });
      }
      if (crossOrigin) headers.delete("authorization");
      currentUrl = nextUrl.toString();
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
        method = "GET";
        body = undefined;
        headers = new Headers();
      }
    }
    throw new CliError("Booking/CAS redirected too many times.", "TOO_MANY_REDIRECTS", 1, {
      service: this.name,
    });
  }
}

export function createBookingAuthAdapter(
  credentials: Credentials,
  config: BookingAuthConfig = {},
): ServiceAdapter {
  return new BookingSession(credentials, config).adapter();
}

class CookieJar {
  private readonly cookies = new Map<string, Cookie>();

  public add(response: Response, responseUrl: string): void {
    const headers = response.headers as Headers & { getSetCookie?: () => string[] };
    const values = headers.getSetCookie?.() ?? singleSetCookie(headers);
    const defaultDomain = new URL(responseUrl).hostname;

    for (const raw of values) {
      const [first, ...attributes] = raw.split(";");
      const delimiter = first.indexOf("=");
      if (delimiter <= 0) continue;
      const name = first.slice(0, delimiter).trim();
      const value = first.slice(delimiter + 1).trim();
      let domain = defaultDomain;
      let path = "/";
      for (const attribute of attributes) {
        const marker = attribute.indexOf("=");
        const attributeName = (marker >= 0 ? attribute.slice(0, marker) : attribute).trim().toLowerCase();
        const attributeValue = marker >= 0 ? attribute.slice(marker + 1).trim() : "";
        if (attributeName === "domain" && attributeValue) domain = attributeValue.replace(/^\./, "").toLowerCase();
        if (attributeName === "path" && attributeValue) path = attributeValue;
      }
      if (!validCookieDomain(defaultDomain, domain)) continue;
      this.cookies.set(`${name}|${domain}|${path}`, { name, value, domain, path });
    }
  }

  public header(url: URL): string | undefined {
    const values = [...this.cookies.values()]
      .filter((cookie) => domainMatches(url.hostname, cookie.domain) && url.pathname.startsWith(cookie.path))
      .map((cookie) => `${cookie.name}=${cookie.value}`);
    return values.length > 0 ? values.join("; ") : undefined;
  }

  public clear(): void {
    this.cookies.clear();
  }

  public snapshot(url: URL): Cookie[] {
    // Service-host cookies only; CAS/auth-center cookies are never persisted.
    return [...this.cookies.values()]
      .filter((cookie) => cookie.domain === url.hostname)
      .map((cookie) => ({ name: cookie.name, value: cookie.value, domain: cookie.domain, path: cookie.path }));
  }

  public restore(value: unknown, url: URL): boolean {
    if (!Array.isArray(value) || value.length > 20) return false;
    const restored: Array<[string, Cookie]> = [];
    for (const item of value) {
      if (!isRecord(item)) return false;
      const { name, value: cookieValue, domain, path } = item;
      if (typeof name !== "string" || !/^[!#$%&'*+.^_`|~\w-]+$/.test(name)) return false;
      if (typeof cookieValue !== "string" || /[;\r\n]/.test(cookieValue)) return false;
      if (domain !== url.hostname || typeof path !== "string" || !path.startsWith("/")) return false;
      restored.push([`${name}|${domain}|${path}`, { name, value: cookieValue, domain, path }]);
    }
    this.cookies.clear();
    for (const [key, cookie] of restored) this.cookies.set(key, cookie);
    return true;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function withAuthorization(init: RequestInit, token?: string): RequestInit {
  if (!token) return init;
  const headers = new Headers(init.headers);
  headers.set("authorization", token);
  if (!headers.has("x-requested-with")) headers.set("x-requested-with", "XMLHttpRequest");
  return { ...init, headers };
}

function enforceReadOnly(url: URL, method: string): void {
  const normalizedMethod = method.toUpperCase();
  if (normalizedMethod === "POST" && BOOKING_READ_ONLY_PATHS.has(url.pathname)) return;
  throw new CliError("Booking write endpoints are blocked in the read-only adapter.", "BOOKING_WRITE_BLOCKED", 3, {
    path: url.pathname,
    method: normalizedMethod,
  });
}

function looksOffCampus(status: number, body: string): boolean {
  return status === 403 && body.includes(OFF_CAMPUS_BODY);
}

function isRedirect(status: number): boolean {
  return [301, 302, 303, 307, 308].includes(status);
}

function singleSetCookie(headers: Headers): string[] {
  const value = headers.get("set-cookie");
  return value ? [value] : [];
}

function domainMatches(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function validCookieDomain(responseHost: string, domain: string): boolean {
  return responseHost === domain
    || (domainMatches(responseHost, domain)
      && (domain === "sustech.edu.cn" || domain.endsWith(".sustech.edu.cn")));
}

function httpsUrl(value: string, field: string): URL {
  const url = new URL(value);
  if (!isStandardHttps(url)) {
    throw new CliError(`Booking ${field} must use HTTPS.`, "UNSAFE_SERVICE_URL", 1, {
      field,
      protocol: url.protocol,
    });
  }
  return url;
}

function isStandardHttps(url: URL): boolean {
  return url.protocol === "https:" && !url.username && !url.password && !url.port;
}

function optionalString(value: unknown): string | undefined {
  const normalized = stringValue(value).trim();
  return normalized ? normalized : undefined;
}
