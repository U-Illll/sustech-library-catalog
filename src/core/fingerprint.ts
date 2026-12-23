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
  secChUa: string;
  secChUaMobile: string;
  secChUaPlatform: string;
  tls: TlsFingerprintOptions;
}

/**
 * Stable Chrome/Windows profile used for ehall-facing requests.
 *
 * The TLS block mirrors the TLS 1.2/1.3 cipher order, signature algorithms, curves and ALPN
 * (h2 + http/1.1 via undici allowH2) of a desktop Chrome session as far as Node's OpenSSL
 * ClientHello allows. Extension order / GREASE are owned by OpenSSL and are not controllable
 * from Node, so exact JA3/JA4 equality still needs an external uTLS-style sidecar.
 */
export const CHROME_WINDOWS_FINGERPRINT: BrowserFingerprint = {
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  acceptLanguage: "zh-CN,zh;q=0.9,en;q=0.8",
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

/**
 * Applies browser-consistent headers (UA, Accept-Language, Client Hints, Accept, and
 * same-origin XHR/Origin/Referer hints) while preserving caller-supplied overrides.
 */
export function applyBrowserHeaders(headers: Headers, url: URL, method: string): void {
  const profile = activeFingerprint();
  if (!profile) {
    headers.set("user-agent", USER_AGENT);
    return;
  }
  const existingAgent = headers.get("user-agent");
  if (!existingAgent || existingAgent === USER_AGENT) headers.set("user-agent", profile.userAgent);
  if (!headers.has("accept-language")) headers.set("accept-language", profile.acceptLanguage);
  if (!headers.has("accept")) {
    headers.set(
      "accept",
      headers.has("x-requested-with")
        ? "application/json, text/javascript, */*; q=0.01"
        : "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
    );
  }
  if (!headers.has("sec-ch-ua")) headers.set("sec-ch-ua", profile.secChUa);
  if (!headers.has("sec-ch-ua-mobile")) headers.set("sec-ch-ua-mobile", profile.secChUaMobile);
  if (!headers.has("sec-ch-ua-platform")) headers.set("sec-ch-ua-platform", profile.secChUaPlatform);
  if (headers.has("x-requested-with")) {
    if (!headers.has("sec-fetch-site")) headers.set("sec-fetch-site", "same-origin");
    if (!headers.has("sec-fetch-mode")) headers.set("sec-fetch-mode", "cors");
    if (!headers.has("sec-fetch-dest")) headers.set("sec-fetch-dest", "empty");
  } else if (!headers.has("sec-fetch-mode")) {
    headers.set("sec-fetch-mode", "navigate");
    headers.set("sec-fetch-dest", "document");
    headers.set("sec-fetch-site", url.hostname.endsWith("sustech.edu.cn") ? "same-site" : "none");
  }
  if (method !== "GET" && method !== "HEAD") {
    if (!headers.has("origin")) headers.set("origin", url.origin);
    if (!headers.has("referer")) {
      headers.set("referer", url.hostname === "cas.sustech.edu.cn" ? `${url.origin}/cas/login` : `${url.origin}/new/index.html`);
    }
  }
}
