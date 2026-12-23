import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { EhallSession } from "../leave/auth.js";

const CAS_LOGIN_URL = "https://cas.sustech.edu.cn/cas/login?service=https%3A%2F%2Fehall.sustech.edu.cn%2Famp-auth-adapter%2Fcallback%3FsessionToken%3Dabc";

interface CacheFakeState {
  sessionValid: boolean;
  casPosts: number;
  probeCookies: string[];
  fetchCalls: string[];
}

function fakeEhall(state: CacheFakeState): (url: string, init?: RequestInit) => Promise<Response> {
  return async (url, init) => {
    const method = init?.method ?? "GET";
    state.fetchCalls.push(`${method} ${url}`);
    if (url.includes("amp-auth-adapter/loginSuccess")) {
      return responseWithUrl(null, 302, url, {
        location: "https://ehall.sustech.edu.cn/login",
        "set-cookie": "JSESSIONID=abc123; Path=/",
      });
    }
    if (url.includes("amp-auth-adapter/login?")) return responseWithUrl(null, 302, url, { location: CAS_LOGIN_URL });
    if (url.includes("cas.sustech.edu.cn/cas/login") && method === "GET") {
      return responseWithUrl('<html><input type="hidden" name="execution" value="exec-1" /></html>', 200, url, { "content-type": "text/html" });
    }
    if (url.includes("cas.sustech.edu.cn/cas/login") && method === "POST") {
      state.casPosts += 1;
      state.sessionValid = true;
      return responseWithUrl(null, 302, url, {
        location: "https://ehall.sustech.edu.cn/amp-auth-adapter/loginSuccess?sessionToken=abc",
      });
    }
    if (url.includes("ehall.sustech.edu.cn/login")) {
      return responseWithUrl("ok", 200, url, { "content-type": "text/html" });
    }
    if (url.includes("getConfigUserInfo")) {
      state.probeCookies.push(new Headers(init?.headers).get("cookie") ?? "");
      if (state.sessionValid) {
        return new Response('{"returnCode":"#E000000000000","data":["12612911","Test","树仁书院"]}', {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("<html>login required</html>", { status: 200, headers: { "content-type": "text/html" } });
    }
    if (url.includes("serviceCenterData.json")) {
      return new Response(JSON.stringify({ hasLogin: state.sessionValid }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    throw new Error(`Unexpected fetch in ehall cache test: ${method} ${url}`);
  };
}

function responseWithUrl(body: string | null, status: number, url: string, headers?: Record<string, string>): Response {
  const response = new Response(body, { status, headers });
  Object.defineProperty(response, "url", { value: url });
  return response;
}

async function withFetch(
  implementation: (url: string, init?: RequestInit) => Promise<Response>,
  action: () => Promise<void>,
): Promise<void> {
  const original = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
    implementation(String(input), init)) as typeof fetch;
  try {
    await action();
  } finally {
    globalThis.fetch = original;
  }
}

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await listFiles(path));
    else out.push(path);
  }
  return out;
}

test("EhallSession reuses encrypted cached cookies and re-authenticates when the cache is stale", async () => {
  const configDir = await mkdtemp(join(tmpdir(), "sustech-ehall-cache-"));
  const state: CacheFakeState = { sessionValid: false, casPosts: 0, probeCookies: [], fetchCalls: [] };
  const credentials = { sid: "12612911", password: "secret", source: "environment" as const, profile: "test-profile" };
  try {
    await withFetch(fakeEhall(state), async () => {
      const first = new EhallSession(credentials, { sessionCache: { configDir } });
      await first.login();
      assert.equal(state.casPosts, 1);
      const files = await listFiles(join(configDir, "sessions"));
      assert.equal(files.length, 1);
      const raw = await readFile(files[0]!, "utf8");
      const entry = JSON.parse(raw) as { version: number; encrypted: string; salt: string };
      assert.equal(entry.version, 1);
      assert.ok(!raw.includes("abc123"), "cookie values must not be stored in plaintext");

      state.probeCookies = [];
      const second = new EhallSession(credentials, { sessionCache: { configDir } });
      await second.login();
      assert.equal(state.casPosts, 1, "cached session must skip the CAS password login");
      assert.ok(state.probeCookies.some((cookie) => cookie.includes("JSESSIONID=abc123")));

      state.sessionValid = false;
      const third = new EhallSession(credentials, { sessionCache: { configDir } });
      await third.login();
      assert.equal(state.casPosts, 2, "stale cache must fall back to a fresh CAS login");
      const filesAfter = await listFiles(join(configDir, "sessions"));
      assert.equal(filesAfter.length, 1);
    });
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});
