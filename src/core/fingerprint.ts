import { USER_AGENT } from "./version.js";

/** Chrome-like TLS ClientHello parameters that Node's OpenSSL stack can still express. */
export interface TlsFingerprintOptions {
  ciphers: string;
  sigalgs: string;
  ecdhCurve: string;
  minVersion: "TLSv1.2" | "TLSv1.3";
  maxVersion: "TLSv1.2" | "TLSv1.3";
  allowH2: boolean;
}

export interface BrowserFingerprint {
  userAgent: string;
  acceptLanguage: string;
  acceptEncoding: string;
  secChUa: string;
  secChUaMobile: string;
  secChUaPlatform: string;
  tls: TlsFingerprintOptions;
}

/** Headers emitted in a deterministic desktop-Chrome-like order (wire order follows insertion order in undici). */
export const CHROME_HEADER_ORDER: readonly string[] = [
  "sec-ch-ua",
  "sec-ch-ua-mobile",
  "sec-ch-ua-platform",
  "upgrade-insecure-requests",
  "user-agent",
  "accept",
  "sec-fetch-site",
  "sec-fetch-mode",
  "sec-fetch-user",
  "sec-fetch-dest",
  "accept-encoding",
  "accept-language",
  "content-type",
  "origin",
  "referer",
  "x-requested-with",
  "cookie",
];

/**
 * Stable Chrome/Windows profile used for SUSTech-facing and default HTTP(S) requests.
 *
 * The TLS block mirrors the TLS 1.2/1.3 cipher order, signature algorithms, curves and ALPN
 * (h2 + http/1.1 via undici allowH2) of a desktop Chrome session as far as Node's OpenSSL
 * ClientHello allows. Extension order / GREASE are owned by OpenSSL and are not controllable
 * from Node, so exact JA3/JA4 equality still needs an external uTLS-style sidecar; HTTP/2
 * SETTINGS frames come from undici's h2 stack and are similarly best-effort.
 */
export const CHROME_WINDOWS_FINGERPRINT: BrowserFingerprint = {
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  acceptLanguage: "zh-CN,zh;q=0.9,en;q=0.8",
  acceptEncoding: "gzip, deflate, br",
  secChUa: '"Chromium";v="141", "Not?A_Brand";v="24", "Google Chrome";v="141"',
  secChUaMobile: "?0",
  secChUaPlatform: '"Windows"',
  tls: {
    ciphers:
      "TLS_AES_128_GCM_SHA256:TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256"
      + ":ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256"
      + ":ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384"
      + ":ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-RSA-CHACHA20-POLY1305"
      + ":ECDHE-RSA-AES128-SHA:ECDHE-RSA-AES256-SHA"
      + ":AES128-GCM-SHA256:AES256-GCM-SHA384:AES128-SHA:AES256-SHA",
    sigalgs:
      "ECDSA+SHA256:ECDSA+SHA384:ECDSA+SHA512:ECDSA+SHA1"
      + ":RSA-PSS+SHA256:RSA-PSS+SHA384:RSA-PSS+SHA512"
      + ":RSA+SHA256:RSA+SHA384:RSA+SHA512:RSA+SHA1",
    ecdhCurve: "X25519:P-256:P-384:P-521",
    minVersion: "TLSv1.2",
    maxVersion: "TLSv1.3",
    allowH2: true,
  },
};

/** `SUSTECH_FINGERPRINT=0|false|off|cli` restores the plain sustech-cli user agent and Node TLS. */
export function fingerprintEnabled(): boolean {
  const value = process.env.SUSTECH_FINGERPRINT?.trim().toLowerCase();
  return value !== "0" && value !== "false" && value !== "off" && value !== "cli";
}

export function activeFingerprint(): BrowserFingerprint | undefined {
  if (!fingerprintEnabled()) return undefined;
  const override = process.env.SUSTECH_USER_AGENT?.trim();
  return override ? { ...CHROME_WINDOWS_FINGERPRINT, userAgent: override } : CHROME_WINDOWS_FINGERPRINT;
}

export function browserTlsOptions(): TlsFingerprintOptions | undefined {
  return activeFingerprint()?.tls;
}

function defaultReferer(url: URL): string {
  if (url.hostname === "cas.sustech.edu.cn") return `${url.origin}/cas/login`;
  if (url.hostname === "ehall.sustech.edu.cn") return `${url.origin}/new/index.html`;
  if (url.hostname === "pms.sustech.edu.cn") return `${url.origin}/client/new/cprintPc/`;
  return `${url.origin}/`;
}

function rebuildHeadersInChromeOrder(headers: Headers, values: Map<string, string>): void {
  const ordered: Array<[string, string]> = [];
  const emitted = new Set<string>();
  for (const key of CHROME_HEADER_ORDER) {
    if (!values.has(key)) continue;
    ordered.push([key, values.get(key)!]);
    emitted.add(key);
  }
  for (const [key, value] of values) {
    if (!emitted.has(key)) ordered.push([key, value]);
  }
  for (const key of [...headers.keys()]) headers.delete(key);
  for (const [key, value] of ordered) headers.set(key, value);
}

/**
 * Applies browser-consistent headers (UA, Client Hints, Accept/Encoding/Language, Fetch metadata,
 * Origin/Referer) and rebuilds the header table in a deterministic Chrome-like order while
 * preserving caller-supplied overrides.
 */
export function applyBrowserHeaders(headers: Headers, url: URL, method: string): void {
  const profile = activeFingerprint();
  if (!profile) {
    headers.set("user-agent", USER_AGENT);
    return;
  }
  const values = new Map<string, string>();
  for (const [name, value] of headers.entries()) values.set(name.toLowerCase(), value);

  const existingAgent = values.get("user-agent");
  if (!existingAgent || existingAgent === USER_AGENT || /^sustech-cli(?:\/|$)/i.test(existingAgent)) {
    values.set("user-agent", profile.userAgent);
  }
  const existingLanguage = values.get("accept-language");
  if (!existingLanguage || existingLanguage.trim() === "*") values.set("accept-language", profile.acceptLanguage);
  if (!values.has("accept-encoding")) values.set("accept-encoding", profile.acceptEncoding);

  const methodUpper = method.toUpperCase();
  const contentType = (values.get("content-type") ?? "").toLowerCase();
  const hasXhrHeader = values.has("x-requested-with");
  const isFormNavigation = !hasXhrHeader && methodUpper === "POST" && contentType.startsWith("application/x-www-form-urlencoded");
  const isNavigation = methodUpper === "GET" || methodUpper === "HEAD" || isFormNavigation;

  if (!values.has("accept")) {
    values.set(
      "accept",
      hasXhrHeader
        ? "application/json, text/javascript, */*; q=0.01"
        : isNavigation
          ? "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7"
          : "application/json, text/plain, */*",
    );
  }
  if (!values.has("sec-ch-ua")) values.set("sec-ch-ua", profile.secChUa);
  if (!values.has("sec-ch-ua-mobile")) values.set("sec-ch-ua-mobile", profile.secChUaMobile);
  if (!values.has("sec-ch-ua-platform")) values.set("sec-ch-ua-platform", profile.secChUaPlatform);

  if (isFormNavigation) {
    if (!values.has("upgrade-insecure-requests")) values.set("upgrade-insecure-requests", "1");
    if (!values.has("sec-fetch-site")) values.set("sec-fetch-site", "same-origin");
    if (!values.has("sec-fetch-mode")) values.set("sec-fetch-mode", "navigate");
    if (!values.has("sec-fetch-user")) values.set("sec-fetch-user", "?1");
    if (!values.has("sec-fetch-dest")) values.set("sec-fetch-dest", "document");
  } else if (isNavigation) {
    if (!values.has("upgrade-insecure-requests")) values.set("upgrade-insecure-requests", "1");
    if (!values.has("sec-fetch-site")) {
      values.set("sec-fetch-site", url.hostname.endsWith("sustech.edu.cn") ? "same-site" : "none");
    }
    if (!values.has("sec-fetch-mode")) values.set("sec-fetch-mode", "navigate");
    if (!values.has("sec-fetch-user") && methodUpper === "GET") values.set("sec-fetch-user", "?1");
    if (!values.has("sec-fetch-dest")) values.set("sec-fetch-dest", "document");
  } else {
    if (!values.has("sec-fetch-site")) values.set("sec-fetch-site", "same-origin");
    if (!values.has("sec-fetch-mode")) values.set("sec-fetch-mode", "cors");
    if (!values.has("sec-fetch-dest")) values.set("sec-fetch-dest", "empty");
  }
  if (methodUpper !== "GET" && methodUpper !== "HEAD") {
    if (!values.has("origin")) values.set("origin", url.origin);
    if (!values.has("referer")) values.set("referer", defaultReferer(url));
  }
  rebuildHeadersInChromeOrder(headers, values);
}
