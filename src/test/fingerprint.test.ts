import assert from "node:assert/strict";
import test from "node:test";
import { activeFingerprint, applyBrowserHeaders, browserTlsOptions, CHROME_WINDOWS_FINGERPRINT } from "../core/fingerprint.js";
import { USER_AGENT } from "../core/version.js";
import { EhallSession } from "../leave/auth.js";

function withEnv(values: Record<string, string | undefined>, action: () => void): void {
  const previous = new Map<string, string | undefined>();
  for (const key of Object.keys(values)) previous.set(key, process.env[key]);
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    action();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("browser fingerprint profile exposes a Chrome user agent and Chrome-like TLS hello parameters", () => {
  withEnv({ SUSTECH_FINGERPRINT: undefined, SUSTECH_USER_AGENT: undefined }, () => {
    const profile = activeFingerprint();
    assert.ok(profile);
    assert.ok(profile.userAgent.includes("Chrome/141"));
    const tls = browserTlsOptions();
    assert.ok(tls);
    assert.ok(tls.ciphers.startsWith("TLS_AES_128_GCM_SHA256:TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256"));
    assert.ok(tls.ciphers.includes("ECDHE-ECDSA-AES128-GCM-SHA256"));
    assert.ok(tls.sigalgs.startsWith("ECDSA+SHA256"));
    assert.equal(tls.ecdhCurve, "X25519:P-256:P-384:P-521");
    assert.equal(tls.allowH2, true);
    assert.equal(CHROME_WINDOWS_FINGERPRINT.tls.maxVersion, "TLSv1.3");
  });
});

test("applyBrowserHeaders adds UA, Client Hints, Accept-Language and XHR fetch metadata", () => {
  withEnv({ SUSTECH_FINGERPRINT: undefined, SUSTECH_USER_AGENT: undefined }, () => {
    const headers = new Headers({ "x-requested-with": "XMLHttpRequest", "content-type": "application/x-www-form-urlencoded" });
    const url = new URL("https://ehall.sustech.edu.cn/xgxsfw/sys/xgstgl/modules/sqclst/T_XG_NKD_STGL_STXX_QUERY.do");
    applyBrowserHeaders(headers, url, "POST");
    assert.ok((headers.get("user-agent") ?? "").includes("Chrome/141"));
    assert.equal(headers.get("accept-language"), "zh-CN,zh;q=0.9,en;q=0.8");
    assert.equal(headers.get("accept"), "application/json, text/javascript, */*; q=0.01");
    assert.ok((headers.get("sec-ch-ua") ?? "").includes("Chromium"));
    assert.equal(headers.get("sec-ch-ua-mobile"), "?0");
    assert.equal(headers.get("sec-ch-ua-platform"), '"Windows"');
    assert.equal(headers.get("sec-fetch-site"), "same-origin");
    assert.equal(headers.get("sec-fetch-mode"), "cors");
    assert.equal(headers.get("sec-fetch-dest"), "empty");
    assert.equal(headers.get("origin"), "https://ehall.sustech.edu.cn");
    assert.equal(headers.get("referer"), "https://ehall.sustech.edu.cn/new/index.html");

    const navigation = new Headers();
    applyBrowserHeaders(navigation, new URL("https://cas.sustech.edu.cn/cas/login?service=x"), "GET");
    assert.ok((navigation.get("accept") ?? "").startsWith("text/html"));
    assert.equal(navigation.get("sec-fetch-mode"), "navigate");
    assert.equal(navigation.get("sec-fetch-site"), "same-site");

    const explicit = new Headers({ "user-agent": "Custom/1.0", accept: "x/custom" });
    applyBrowserHeaders(explicit, url, "GET");
    assert.equal(explicit.get("user-agent"), "Custom/1.0");
    assert.equal(explicit.get("accept"), "x/custom");
  });
});

test("SUSTECH_FINGERPRINT=cli restores the plain sustech-cli user agent and no browser hints", () => {
  withEnv({ SUSTECH_FINGERPRINT: "cli", SUSTECH_USER_AGENT: undefined }, () => {
    assert.equal(activeFingerprint(), undefined);
    const headers = new Headers();
    applyBrowserHeaders(headers, new URL("https://ehall.sustech.edu.cn/xgxsfw/x"), "GET");
    assert.equal(headers.get("user-agent"), USER_AGENT);
    assert.equal(headers.has("sec-ch-ua"), false);
    assert.equal(headers.get("accept-language"), null);
    assert.equal(headers.get("origin"), null);
  });
});

test("SUSTECH_USER_AGENT overrides only the user agent string", () => {
  withEnv({ SUSTECH_FINGERPRINT: undefined, SUSTECH_USER_AGENT: "Mozilla/5.0 Custom" }, () => {
    const profile = activeFingerprint();
    assert.equal(profile?.userAgent, "Mozilla/5.0 Custom");
    assert.ok((profile?.secChUa ?? "").includes("Chromium"));
  });
});

test("EhallSession sends browser headers and a TLS dispatcher when masking is enabled", async () => {
  const captured: Array<{ url: string; headers: Headers; dispatcher: unknown }> = [];
  const originalFetch = globalThis.fetch;
  const previousFingerprint = process.env.SUSTECH_FINGERPRINT;
  const previousUserAgent = process.env.SUSTECH_USER_AGENT;
  delete process.env.SUSTECH_FINGERPRINT;
  delete process.env.SUSTECH_USER_AGENT;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    captured.push({ url, headers, dispatcher: (init as { dispatcher?: unknown } | undefined)?.dispatcher });
    if (url.includes("amp-auth-adapter/loginSuccess")) {
      return new Response(null, { status: 302, headers: { location: "https://ehall.sustech.edu.cn/login" } });
    }
    if (url.includes("amp-auth-adapter/login?")) {
      return new Response(null, { status: 302, headers: { location: "https://cas.sustech.edu.cn/cas/login?service=x" } });
    }
    if (url.includes("cas.sustech.edu.cn/cas/login") && method === "GET") {
      return new Response('<html><input name="execution" value="e1"></html>', { status: 200, headers: { "content-type": "text/html" } });
    }
    if (url.includes("cas.sustech.edu.cn/cas/login") && method === "POST") {
      return new Response(null, { status: 302, headers: { location: "https://ehall.sustech.edu.cn/amp-auth-adapter/loginSuccess?sessionToken=abc" } });
    }
    if (url === "https://ehall.sustech.edu.cn/login") {
      return new Response("ok", { status: 200, headers: { "content-type": "text/html" } });
    }
    if (url.includes("getConfigUserInfo")) {
      return new Response('{"data":["12612911","Test","树仁书院"]}', { status: 200, headers: { "content-type": "application/json" } });
    }
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  try {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    await session.login();
  } finally {
    globalThis.fetch = originalFetch;
    if (previousFingerprint === undefined) delete process.env.SUSTECH_FINGERPRINT;
    else process.env.SUSTECH_FINGERPRINT = previousFingerprint;
    if (previousUserAgent === undefined) delete process.env.SUSTECH_USER_AGENT;
    else process.env.SUSTECH_USER_AGENT = previousUserAgent;
  }
  assert.ok(captured.length > 0);
  for (const entry of captured) {
    assert.ok((entry.headers.get("user-agent") ?? "").includes("Chrome/141"), `UA leaked on ${entry.url}`);
    assert.ok(!(entry.headers.get("user-agent") ?? "").includes("sustech-cli"), `CLI UA leaked on ${entry.url}`);
    assert.equal(entry.headers.get("sec-ch-ua-platform"), '"Windows"');
    assert.ok((entry.headers.get("accept-language") ?? "").startsWith("zh-CN"));
    assert.ok(entry.dispatcher, `missing TLS dispatcher on ${entry.url}`);
  }
});
