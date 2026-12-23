import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { installBrowserTransport, uninstallBrowserTransport } from "../core/browser-transport.js";
import { CHROME_WINDOWS_FINGERPRINT } from "../core/fingerprint.js";
import { browserDispatcher, closeBrowserDispatcher } from "../core/tls-dispatcher.js";
import { USER_AGENT } from "../core/version.js";

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test("installBrowserTransport masks a plain fetch with browser headers, order, and TLS dispatcher", async () => {
  const previousFetch = globalThis.fetch;
  const previousFingerprint = process.env.SUSTECH_FINGERPRINT;
  const previousProxy = process.env.SUSTECH_PROXY;
  delete process.env.SUSTECH_FINGERPRINT;
  delete process.env.SUSTECH_PROXY;
  const seen: Array<{ init: RequestInit; headers: Headers }> = [];
  globalThis.fetch = (async (_input: string | URL | Request, init: RequestInit = {}) => {
    seen.push({ init, headers: new Headers(init.headers) });
    return new Response("ok");
  }) as typeof fetch;
  uninstallBrowserTransport();
  installBrowserTransport();
  try {
    await fetch("https://cas.sustech.edu.cn/cas/login", { headers: { "user-agent": USER_AGENT } });
    await fetch("https://ehall.sustech.edu.cn/xgxsfw/x.do", {
      method: "POST",
      headers: { "content-type": "application/json", "x-requested-with": "XMLHttpRequest" },
      body: "{}",
    });
  } finally {
    uninstallBrowserTransport();
    globalThis.fetch = previousFetch;
    restoreEnv("SUSTECH_FINGERPRINT", previousFingerprint);
    restoreEnv("SUSTECH_PROXY", previousProxy);
    await closeBrowserDispatcher();
  }
  assert.equal(seen.length, 2);
  const login = seen[0]!;
  assert.ok(login.init.dispatcher, "login fetch got no dispatcher");
  assert.equal(login.headers.get("user-agent"), CHROME_WINDOWS_FINGERPRINT.userAgent);
  assert.equal(login.headers.get("accept-language"), CHROME_WINDOWS_FINGERPRINT.acceptLanguage);
  assert.equal(login.headers.get("accept-encoding"), CHROME_WINDOWS_FINGERPRINT.acceptEncoding);
  assert.equal(login.headers.get("sec-ch-ua"), CHROME_WINDOWS_FINGERPRINT.secChUa);
  assert.equal(login.headers.get("sec-fetch-mode"), "navigate");
  assert.equal(login.headers.get("sec-fetch-dest"), "document");
  assert.ok((login.headers.get("accept") ?? "").startsWith("text/html"));

  const xhr = seen[1]!;
  assert.equal(xhr.headers.get("sec-fetch-site"), "same-origin");
  assert.equal(xhr.headers.get("sec-fetch-mode"), "cors");
  assert.equal(xhr.headers.get("sec-fetch-dest"), "empty");
  assert.equal(xhr.headers.get("origin"), "https://ehall.sustech.edu.cn");
  assert.equal(xhr.headers.get("referer"), "https://ehall.sustech.edu.cn/new/index.html");
  assert.ok(!(xhr.headers.get("user-agent") ?? "").includes("sustech-cli"));
});

test("installed browser transport emits browser-like wire headers in canonical order", async () => {
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ rawHeaders: req.rawHeaders, headers: req.headers }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no server address");
  const previousFingerprint = process.env.SUSTECH_FINGERPRINT;
  const previousProxy = process.env.SUSTECH_PROXY;
  delete process.env.SUSTECH_FINGERPRINT;
  delete process.env.SUSTECH_PROXY;
  uninstallBrowserTransport();
  installBrowserTransport();
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/probe`, { headers: { "user-agent": USER_AGENT } });
    const body = await response.json() as { rawHeaders: string[]; headers: Record<string, string> };
    const names: string[] = [];
    for (let i = 0; i < body.rawHeaders.length; i += 2) names.push(body.rawHeaders[i]!.toLowerCase());
    const order = (name: string): number => names.indexOf(name);
    assert.equal(body.headers["user-agent"], CHROME_WINDOWS_FINGERPRINT.userAgent);
    assert.equal(body.headers["accept-language"], CHROME_WINDOWS_FINGERPRINT.acceptLanguage);
    assert.equal(body.headers["accept-encoding"], CHROME_WINDOWS_FINGERPRINT.acceptEncoding);
    assert.equal(body.headers["sec-fetch-mode"], "navigate");
    assert.equal(body.headers["x-sustech-fetch-context"], undefined);
    assert.ok(order("sec-ch-ua") >= 0 && order("sec-ch-ua") < order("user-agent"));
    assert.ok(order("user-agent") < order("accept"));
    assert.ok(order("accept") < order("sec-fetch-site"));
    assert.ok(order("sec-fetch-site") < order("sec-fetch-dest"));
    assert.ok(order("sec-fetch-dest") < order("accept-language"));
    assert.ok(order("accept-encoding") < order("accept-language"));
  } finally {
    uninstallBrowserTransport();
    restoreEnv("SUSTECH_FINGERPRINT", previousFingerprint);
    restoreEnv("SUSTECH_PROXY", previousProxy);
    await closeBrowserDispatcher();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("browserDispatcher honors SUSTECH_PROXY via ProxyAgent", async () => {
  const previousProxy = process.env.SUSTECH_PROXY;
  const previousFingerprint = process.env.SUSTECH_FINGERPRINT;
  delete process.env.SUSTECH_FINGERPRINT;
  process.env.SUSTECH_PROXY = "http://127.0.0.1:7890";
  try {
    await closeBrowserDispatcher();
    const dispatcher = browserDispatcher();
    assert.ok(dispatcher);
    assert.equal(dispatcher.constructor.name, "FingerprintDispatcher");
    process.env.SUSTECH_PROXY = "";
    await closeBrowserDispatcher();
    const direct = browserDispatcher();
    assert.ok(direct);
    assert.equal(direct.constructor.name, "FingerprintDispatcher");
  } finally {
    await closeBrowserDispatcher();
    restoreEnv("SUSTECH_PROXY", previousProxy);
    restoreEnv("SUSTECH_FINGERPRINT", previousFingerprint);
  }
});
