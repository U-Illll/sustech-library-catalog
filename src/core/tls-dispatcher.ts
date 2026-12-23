import { Agent, Dispatcher, ProxyAgent } from "undici";
import { activeFingerprint, CHROME_HEADER_ORDER, type BrowserFingerprint } from "./fingerprint.js";

let cachedProfile: BrowserFingerprint | undefined;
let cachedProxy: string | undefined;
let cachedDispatcher: FingerprintDispatcher | undefined;
let warningFilterInstalled = false;

/** Internal marker removed by the dispatcher and converted into a navigation fetch-mode. */
export const NAVIGATION_CONTEXT_HEADER = "x-sustech-fetch-context";

/** undici prints an experimental warning when its HTTP/2 client first loads; keep CLI stderr clean. */
function installH2WarningFilter(): void {
  if (warningFilterInstalled) return;
  warningFilterInstalled = true;
  const original = process.emitWarning.bind(process);
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === "string" ? warning : warning?.message ?? "";
    if (text.includes("H2 support is experimental")) return;
    (original as (...args: unknown[]) => void)(warning, ...rest);
  }) as typeof process.emitWarning;
}

type nonNullableConnectOptions = NonNullable<ConstructorParameters<typeof Agent>[0]>["connect"];
type proxyOptions = NonNullable<ConstructorParameters<typeof ProxyAgent>[0]>;
type nonNullableRequestTls = proxyOptions extends { requestTls?: infer R } ? R : never;

function tlsConnectOptions(profile: BrowserFingerprint): nonNullableConnectOptions {
  const tls = profile.tls;
  return {
    ciphers: tls.ciphers,
    sigalgs: tls.sigalgs,
    ecdhCurve: tls.ecdhCurve,
    minVersion: tls.minVersion,
    maxVersion: tls.maxVersion,
  } as nonNullableConnectOptions;
}

function headerEntries(headers: unknown): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  if (!headers) return entries;
  if (Array.isArray(headers)) {
    // undici accepts either [name, value, name, value] or [[name, value], ...].
    if (headers.length > 0 && Array.isArray(headers[0])) {
      for (const pair of headers) entries.push([String(pair[0]).toLowerCase(), String(pair[1])]);
    } else {
      for (let index = 0; index + 1 < headers.length; index += 2) {
        entries.push([String(headers[index]).toLowerCase(), String(headers[index + 1])]);
      }
    }
    return entries;
  }
  if (typeof headers === "string") {
    for (const line of headers.split(/\r?\n/)) {
      const index = line.indexOf(":");
      if (index > 0) entries.push([line.slice(0, index).trim().toLowerCase(), line.slice(index + 1).trim()]);
    }
    return entries;
  }
  if (typeof headers === "object") {
    for (const [name, value] of Object.entries(headers as Record<string, unknown>)) {
      entries.push([name.toLowerCase(), Array.isArray(value) ? value.join(", ") : String(value)]);
    }
  }
  return entries;
}

function normalizeDispatchHeaders(rawHeaders: unknown, url: URL | undefined, method: string, profile: BrowserFingerprint): Record<string, string> {
  const values = new Map<string, string>();
  for (const [name, value] of headerEntries(rawHeaders)) values.set(name, value);
  const navigationContext = values.get(NAVIGATION_CONTEXT_HEADER);
  values.delete(NAVIGATION_CONTEXT_HEADER);

  const agent = values.get("user-agent");
  if (!agent || agent === "node" || /^sustech-cli(?:\/|$)/i.test(agent)) values.set("user-agent", profile.userAgent);
  const language = values.get("accept-language");
  if (!language || language.trim() === "*") values.set("accept-language", profile.acceptLanguage);
  const encoding = values.get("accept-encoding");
  if (!encoding || encoding.trim() === "gzip, deflate") values.set("accept-encoding", profile.acceptEncoding);
  if (!values.has("sec-ch-ua")) values.set("sec-ch-ua", profile.secChUa);
  if (!values.has("sec-ch-ua-mobile")) values.set("sec-ch-ua-mobile", profile.secChUaMobile);
  if (!values.has("sec-ch-ua-platform")) values.set("sec-ch-ua-platform", profile.secChUaPlatform);

  const methodUpper = method.toUpperCase();
  if (navigationContext === "navigate") {
    values.set("sec-fetch-mode", "navigate");
  } else if (methodUpper !== "GET" && methodUpper !== "HEAD" && values.has("accept") && values.has("content-type")
    && (values.get("content-type") ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    values.set("sec-fetch-mode", "navigate");
  } else if (!values.has("sec-fetch-mode")) {
    values.set("sec-fetch-mode", "cors");
  }
  if (url) {
    if (!values.has("sec-fetch-site")) values.set("sec-fetch-site", "same-origin");
    if (!values.has("sec-fetch-dest")) values.set("sec-fetch-dest", values.get("sec-fetch-mode") === "navigate" ? "document" : "empty");
  }

  const ordered: Record<string, string> = {};
  for (const key of CHROME_HEADER_ORDER) {
    if (values.has(key)) ordered[key] = values.get(key)!;
  }
  for (const [key, value] of values) {
    if (!(key in ordered)) ordered[key] = value;
  }
  return ordered;
}

/**
 * Wraps an undici Agent/ProxyAgent and rewrites the outgoing dispatch headers so that
 * fetch()-controlled headers (sec-fetch-mode, header order, default accept-language/encoding)
 * match the browser profile on the wire. Needed because undici's fetch forces
 * `sec-fetch-mode: cors` and adds `accept-language: *` / `accept-encoding: gzip, deflate`.
 */
export class FingerprintDispatcher extends Dispatcher {
  public constructor(private readonly inner: Agent | ProxyAgent, private readonly profile: BrowserFingerprint) {
    super();
  }

  public dispatch(options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandlers): boolean {
    const opts = options as Dispatcher.DispatchOptions & { headers?: unknown; method?: string; origin?: string | URL; path?: string };
    let url: URL | undefined;
    try {
      if (opts.origin) url = new URL(String(opts.path ?? "/"), String(opts.origin));
    } catch { /* ignore URL reconstruction failure */ }
    const headers = normalizeDispatchHeaders(opts.headers, url, opts.method ?? "GET", this.profile);
    return this.inner.dispatch({ ...opts, headers } as Dispatcher.DispatchOptions, handler);
  }

  public close(): Promise<void>;
  public close(callback: () => void): void;
  public close(callback?: () => void): Promise<void> | void {
    if (callback) return this.inner.close(callback);
    return this.inner.close();
  }

  public destroy(): Promise<void>;
  public destroy(err: Error | null): Promise<void>;
  public destroy(callback: () => void): void;
  public destroy(err: Error | null, callback: () => void): void;
  public destroy(...args: unknown[]): Promise<void> | void {
    return (this.inner.destroy as (...innerArgs: unknown[]) => Promise<void> | void)(...args);
  }
}

export function isFingerprintDispatcher(value: unknown): value is FingerprintDispatcher {
  return value instanceof FingerprintDispatcher;
}

/**
 * Shared undici dispatcher that applies Chrome-like TLS ClientHello parameters
 * (cipher order, signature algorithms, curves, TLS versions, ALPN h2+http/1.1)
 * plus wire-level header normalization. Honors `SUSTECH_PROXY` via a ProxyAgent
 * CONNECT tunnel with the same requestTls options.
 * Returns undefined when fingerprinting is disabled, leaving Node's default fetch.
 */
export function browserDispatcher(): FingerprintDispatcher | undefined {
  const profile = activeFingerprint();
  if (!profile) return undefined;
  const proxy = process.env.SUSTECH_PROXY?.trim() || "";
  if (cachedDispatcher && cachedProfile === profile && cachedProxy === proxy) return cachedDispatcher;
  if (cachedDispatcher) void cachedDispatcher.close().catch(() => undefined);
  installH2WarningFilter();
  const connect = tlsConnectOptions(profile);
  cachedProfile = profile;
  cachedProxy = proxy;
  const inner = proxy
    ? new ProxyAgent({
      uri: proxy,
      requestTls: { ...(connect as object), allowH2: profile.tls.allowH2 } as nonNullableRequestTls,
      allowH2: profile.tls.allowH2,
    } as ConstructorParameters<typeof ProxyAgent>[0])
    : new Agent({
      allowH2: profile.tls.allowH2,
      connect: { ...(connect as object), allowH2: profile.tls.allowH2 } as nonNullableConnectOptions,
    });
  cachedDispatcher = new FingerprintDispatcher(inner, profile);
  return cachedDispatcher;
}

/** Closes the cached dispatcher (tests/teardown). */
export async function closeBrowserDispatcher(): Promise<void> {
  const dispatcher = cachedDispatcher;
  cachedDispatcher = undefined;
  cachedProfile = undefined;
  cachedProxy = undefined;
  if (dispatcher) await dispatcher.close().catch(() => undefined);
}
