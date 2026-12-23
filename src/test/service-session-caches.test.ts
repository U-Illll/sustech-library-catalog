import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Credentials } from "../core/credentials.js";
import { casServiceConfig } from "../core/auth-check.js";
import { CasSession } from "../sso/cas.js";
import { BookingSession } from "../services/booking-auth.js";
import { LibraryBookingSession } from "../services/library-booking-auth.js";
import { PmsSession } from "../services/pms-auth.js";
import { TisSession } from "../tis/auth.js";

const credentials: Credentials = {
  sid: "12200000",
  password: "secret-pass",
  source: "environment",
  profile: "test",
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function htmlResponse(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });
}

function redirectResponse(location: string, status = 302, setCookie?: string): Response {
  return new Response(null, {
    status,
    headers: {
      location,
      ...(setCookie ? { "set-cookie": setCookie } : {}),
    },
  });
}

function responseAt(response: Response, url: string): Response {
  Object.defineProperty(response, "url", { value: url });
  return response;
}

async function readAllFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.isFile()) {
      files.push(await readFile(join(entry.parentPath, entry.name), "utf8"));
    }
  }
  return files;
}

function assertEncryptedAtRest(contents: string[], secretFragment: string): void {
  assert.equal(contents.length > 0, true);
  for (const raw of contents) {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    assert.equal(parsed.version, 1);
    assert.equal(typeof parsed.encrypted, "string");
    assert.equal(Buffer.from(String(parsed.iv), "base64").length, 12);
    assert.equal(Buffer.from(String(parsed.tag), "base64").length, 16);
    assert.equal(raw.includes(secretFragment), false);
  }
}

test("TIS reuses its AES-256-GCM encrypted CAS session cache and revalidates /user/me identity", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sustech-tis-cache-"));
  const original = globalThis.fetch;
  let passwordPosts = 0;
  let probeUser = credentials.sid;
  const tiSessionCookie = "JSESSIONID=tis-secret-cookie; Path=/; Secure";
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.startsWith("https://cas.sustech.edu.cn/cas/login?")) {
      if (method === "GET") return responseAt(htmlResponse('<input name="execution" value="e1">'), url);
      passwordPosts += 1;
      return responseAt(redirectResponse("https://tis.sustech.edu.cn/cas"), url);
    }
    if (url === "https://tis.sustech.edu.cn/cas") {
      return responseAt(htmlResponse("ok", 200, { "set-cookie": tiSessionCookie }), url);
    }
    if (url === "https://tis.sustech.edu.cn/user/me") {
      const cookie = new Headers(init?.headers).get("cookie") ?? "";
      if (!cookie.includes("JSESSIONID=tis-secret-cookie")) {
        return responseAt(redirectResponse("https://cas.sustech.edu.cn/cas/login?service=x"), url);
      }
      return responseAt(jsonResponse({ username: probeUser, yhdm: probeUser, xm: "Test Student" }), url);
    }
    throw new Error(`Unexpected URL ${url}`);
  };
  try {
    const first = new TisSession(credentials, { sessionCache: { configDir: directory } });
    const me = await first.getJson("/user/me") as Record<string, unknown>;
    assert.equal(me.username, credentials.sid);
    assert.equal(passwordPosts, 1);

    const second = new TisSession(credentials, { sessionCache: { configDir: directory } });
    await second.getJson("/user/me");
    assert.equal(passwordPosts, 1, "second session must reuse the cached TIS cookies");

    probeUser = "different-account";
    const third = new TisSession(credentials, { sessionCache: { configDir: directory } });
    await third.getJson("/user/me");
    assert.equal(passwordPosts, 2, "a cached session whose /user/me identity differs must sign in again");

    assertEncryptedAtRest(await readAllFiles(join(directory, "sessions")), "tis-secret-cookie");
  } finally {
    globalThis.fetch = original;
    await rm(directory, { recursive: true, force: true });
  }
});

test("SUSTech Global (ws) caches CAS cookies and accepts its text/html-labelled JSON menu probe", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sustech-ws-cache-"));
  const original = globalThis.fetch;
  const base = casServiceConfig("ws");
  const config = { ...base, sessionCache: { ...base.sessionCache!, configDir: directory } };
  let passwordPosts = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.startsWith("https://cas.sustech.edu.cn/cas/login?")) {
      if (method === "GET") return responseAt(htmlResponse('<input name="execution" value="e1">'), url);
      passwordPosts += 1;
      return responseAt(redirectResponse("https://ws.sustech.edu.cn/SUSTechHome.aspx"), url);
    }
    if (url === "https://ws.sustech.edu.cn/SUSTechHome.aspx") {
      return responseAt(htmlResponse("ok", 200, { "set-cookie": "WSROUTER=ws-secret-cookie; Path=/; Secure" }), url);
    }
    if (url === "https://ws.sustech.edu.cn/Main/GetSmartLeftMenuTData.do") {
      const cookie = new Headers(init?.headers).get("cookie") ?? "";
      assert.match(cookie, /WSROUTER=ws-secret-cookie/);
      // Live endpoint returns JSON array but labels it text/html.
      return responseAt(htmlResponse(JSON.stringify([{ Fname: "国际交流管理事务", FunctionList: [] }])), url);
    }
    throw new Error(`Unexpected URL ${url}`);
  };
  try {
    const first = new CasSession(credentials, config);
    await first.login();
    assert.equal(passwordPosts, 1);

    const second = new CasSession(credentials, config);
    const response = await second.get("/Main/GetSmartLeftMenuTData.do");
    assert.equal(response.status, 200);
    assert.equal(passwordPosts, 1, "ws must reuse cached CAS cookies");
    assert.deepEqual(await response.json(), [{ Fname: "国际交流管理事务", FunctionList: [] }]);

    assertEncryptedAtRest(await readAllFiles(join(directory, "sessions")), "ws-secret-cookie");
  } finally {
    globalThis.fetch = original;
    await rm(directory, { recursive: true, force: true });
  }
});

test("BookingSession caches cookies + token, handles the CAS proceed page, and revalidates via GetMyMeetings", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sustech-booking-cache-"));
  let passwordPosts = 0;
  let tokenVersion = 1;
  let validToken = "TOKEN-1";
  let validationCalls = 0;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    if (url === "https://cas.sustech.edu.cn/cas/login?service=https%3A%2F%2Fbooking.sustech.edu.cn%2Fredirect" && method === "GET") {
      return htmlResponse('<input name="execution" value="exec-1">');
    }
    if (url.startsWith("https://cas.sustech.edu.cn/cas/login?") && method === "POST") {
      const form = new URLSearchParams(String(init?.body));
      if (form.get("_eventId") === "submit") {
        passwordPosts += 1;
        return responseAt(htmlResponse('<form><input name="execution" value="exec-2"><input name="_eventId" value="proceed"></form>', 200), url);
      }
      assert.equal(form.get("execution"), "exec-2");
      assert.equal(form.get("_eventId"), "proceed");
      return responseAt(redirectResponse("https://booking.sustech.edu.cn/redirect?ticket=ST-1"), url);
    }
    if (url === "https://booking.sustech.edu.cn/redirect?ticket=ST-1") {
      // Real booking calls authenticate with the bearer token; no booking-host cookie is issued.
      return responseAt(redirectResponse("https://booking.sustech.edu.cn/home"), url);
    }
    if (url === "https://booking.sustech.edu.cn/home") return responseAt(htmlResponse("ok"), url);
    if (url === "https://booking.sustech.edu.cn/api/SystemApi/GetUserProfile") {
      return jsonResponse({
        IsSuccess: true,
        Data: { Token: `TOKEN-${tokenVersion}`, UserInfoModel: { XM: "Test Student", YHM: credentials.sid } },
      });
    }
    if (url === "https://booking.sustech.edu.cn/api/SystemApi/GetMyMeetings") {
      const auth = headers.get("authorization") ?? "";
      const payload = JSON.parse(String(init?.body ?? "{}")) as { Data?: { rows?: number } };
      if (payload.Data?.rows === 1) validationCalls += 1;
      if (!validToken || auth !== validToken) {
        return jsonResponse({ IsSuccess: false, Message: "Authorization is invalid" }, 200);
      }
      return jsonResponse({ IsSuccess: true, Data: { rows: [] } });
    }
    throw new Error(`Unexpected URL ${method} ${url}`);
  };

  const callMeetings = (session: BookingSession) => session.fetch("https://booking.sustech.edu.cn/api/SystemApi/GetMyMeetings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ MessageType: 1002, MessageID: "00000000-0000-0000-0000-000000000000", Data: { page: 1, rows: 5 } }),
  });

  try {
    const first = new BookingSession(credentials, { fetchImpl, sessionCache: { configDir: directory } });
    await first.login();
    assert.equal(passwordPosts, 1);

    const second = new BookingSession(credentials, { fetchImpl, sessionCache: { configDir: directory } });
    const response = await callMeetings(second);
    assert.equal(response.status, 200);
    assert.equal(passwordPosts, 1, "cached booking session must skip CAS");
    assert.equal(validationCalls, 1, "cached booking session must be revalidated");

    // A rejected token invalidates the cache and signs in again.
    validToken = "INVALIDATED";
    tokenVersion = 2;
    validToken = "TOKEN-2";
    const third = new BookingSession(credentials, { fetchImpl, sessionCache: { configDir: directory } });
    const retry = await third.fetch("https://booking.sustech.edu.cn/api/SystemApi/GetMyMeetings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ MessageType: 1002, MessageID: "00000000-0000-0000-0000-000000000001", Data: { page: 1, rows: 5 } }),
    });
    assert.equal(retry.status, 200);
    assert.equal(passwordPosts, 2);

    const raw = await readAllFiles(join(directory, "sessions"));
    const joined = raw.join("\n");
    assert.equal(joined.includes("TOKEN-2"), false);
    assert.equal(joined.includes("TGC"), false);
    assertEncryptedAtRest(raw, "TOKEN-2");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("LibraryBookingSession caches ic-cookie, handles the CAS proceed page, and revalidates userInfo", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sustech-libbooking-cache-"));
  const serviceUrl = "https://booking.lib.sustech.edu.cn/authcenter/doAuth/338844332ed94776bf4ae4889dd1b0ba";
  const casLoginUrl = `https://cas.sustech.edu.cn/cas/login?service=${encodeURIComponent(serviceUrl)}`;
  let authAddressCalls = 0;
  let passwordPosts = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.startsWith("https://booking.lib.sustech.edu.cn/ic-web/auth/address?")) {
      authAddressCalls += 1;
      return jsonResponse({
        code: 0,
        message: "ok",
        data: "https://booking.lib.sustech.edu.cn/authcenter/toLoginPage?redirectUrl=%2Fic%2Fhome&typeCode=16",
      });
    }
    if (url === "https://booking.lib.sustech.edu.cn/authcenter/toLoginPage?redirectUrl=%2Fic%2Fhome&typeCode=16") {
      return redirectResponse(casLoginUrl);
    }
    if (url === casLoginUrl && method === "GET") return htmlResponse('<input name="execution" value="e1">');
    if (url === casLoginUrl && method === "POST") {
      const form = new URLSearchParams(String(init?.body));
      if (form.get("_eventId") === "submit") {
        passwordPosts += 1;
        return htmlResponse('<form><input name="execution" value="e2"><input name="_eventId" value="proceed"></form>', 200);
      }
      assert.equal(form.get("_eventId"), "proceed");
      return redirectResponse(`${serviceUrl}?ticket=ST-1`);
    }
    if (url === `${serviceUrl}?ticket=ST-1`) {
      return redirectResponse("https://booking.lib.sustech.edu.cn/ic/home", 302,
        "ic-cookie=ic-secret-cookie; Domain=booking.lib.sustech.edu.cn; Path=/");
    }
    if (url === "https://booking.lib.sustech.edu.cn/ic/home") return htmlResponse("ok");
    if (url === "https://booking.lib.sustech.edu.cn/ic-web/auth/userInfo") {
      const cookie = new Headers(init?.headers).get("cookie") ?? "";
      if (!cookie.includes("ic-cookie=ic-secret-cookie")) return redirectResponse(casLoginUrl);
      return jsonResponse({
        code: 0,
        message: "ok",
        data: { accNo: 12200000, pid: credentials.sid, logonName: credentials.sid, trueName: "Test Student" },
      });
    }
    throw new Error(`Unexpected URL ${method} ${url}`);
  };
  try {
    const first = new LibraryBookingSession(credentials, { fetchImpl, sessionCache: { configDir: directory } });
    const whoami = await first.fetch("https://booking.lib.sustech.edu.cn/ic-web/auth/userInfo");
    assert.equal(whoami.status, 200);
    assert.equal(authAddressCalls, 1);
    assert.equal(passwordPosts, 1);

    const second = new LibraryBookingSession(credentials, { fetchImpl, sessionCache: { configDir: directory } });
    const again = await second.fetch("https://booking.lib.sustech.edu.cn/ic-web/auth/userInfo");
    assert.equal(again.status, 200);
    assert.equal(authAddressCalls, 1, "cached library booking session must skip auth/address + CAS");
    assert.equal(passwordPosts, 1);

    assertEncryptedAtRest(await readAllFiles(join(directory, "sessions")), "ic-secret-cookie");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("PmsSession caches OSESSIONID with the shared AES-256-GCM cache and revalidates Auth/Check", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sustech-pms-cache-"));
  const { publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 1024,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const rawPublicKey = publicKey
    .replace("-----BEGIN PUBLIC KEY-----", "")
    .replace("-----END PUBLIC KEY-----", "")
    .replace(/\s+/g, "");
  let loginCalls = 0;
  let checkCalls = 0;
  let valid = true;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    if (url === "https://pms.sustech.edu.cn/api/client/Auth/GetAuthToken") {
      return jsonResponse({ code: 0, szToken: "TOKEN-X" });
    }
    if (url === "https://pms.sustech.edu.cn/api/client/Auth/PublicKey") {
      return jsonResponse({ code: 0, result: { publicKey: rawPublicKey, nonceStr: "NONCE" } });
    }
    if (url === "https://pms.sustech.edu.cn/api/client/Auth/Login") {
      loginCalls += 1;
      return jsonResponse({ code: 0, result: { szTrueName: "Test Student" } }, 200, {
        "set-cookie": "OSESSIONID=pms-secret-cookie; Path=/; Secure; HttpOnly",
      });
    }
    if (url === "https://pms.sustech.edu.cn/api/client/Auth/Check") {
      checkCalls += 1;
      assert.equal(method, "POST");
      const cookie = headers.get("cookie") ?? "";
      if (!valid || !cookie.includes("OSESSIONID=pms-secret-cookie")) {
        return jsonResponse({ code: 401, message: "Not authenticated" });
      }
      return jsonResponse({ code: 0, result: { szTrueName: "Test Student" } });
    }
    throw new Error(`Unexpected URL ${method} ${url}`);
  };
  try {
    const first = new PmsSession(
      { username: credentials.sid, password: credentials.password, profile: "test" },
      { fetchImpl, sessionCache: { configDir: directory } },
    );
    const login = await first.login();
    assert.equal(login.authenticated, true);
    assert.equal(loginCalls, 1);

    const second = new PmsSession(
      { username: credentials.sid, password: credentials.password, profile: "test" },
      { fetchImpl, sessionCache: { configDir: directory } },
    );
    const cached = await second.login();
    assert.equal(cached.authenticated, true);
    assert.equal(loginCalls, 1, "cached PMS OSESSIONID must skip the RSA login");
    assert.equal(checkCalls, 1);

    valid = false;
    const third = new PmsSession(
      { username: credentials.sid, password: credentials.password, profile: "test" },
      { fetchImpl, sessionCache: { configDir: directory } },
    );
    await third.login();
    assert.equal(loginCalls, 2, "an Auth/Check rejection must force a fresh login");

    assertEncryptedAtRest(await readAllFiles(join(directory, "sessions")), "pms-secret-cookie");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
