import assert from "node:assert/strict";
import { createDecipheriv } from "node:crypto";
import test from "node:test";
import { deflateSync } from "node:zlib";
import { crc32, decodePng, type RgbaImage } from "../sso/png.js";
import { aes128EcbBase64, sliderPointPayload, solveSliderPuzzle } from "../sso/cas-slider.js";
import { CasSession } from "../sso/cas.js";
import { EhallSession } from "../leave/auth.js";

const credentials = { sid: "12345678", password: "secret", source: "environment" as const };
const SECRET_KEY = "0123456789abcdef";
const TOKEN = "captcha-token-1";

test("pure TypeScript PNG decoder + slider solver locate the jigsaw piece", () => {
  const width = 310;
  const height = 155;
  const pieceWidth = 47;
  const trueX = 185;
  const background = syntheticBackground(width, height);
  const backgroundPng = encodePng(background);
  const jigsawPng = encodePng(syntheticJigsaw(background, pieceWidth, trueX));
  const decoded = decodePng(backgroundPng);
  assert.equal(decoded.width, width);
  assert.equal(decoded.height, height);
  const puzzle = solveSliderPuzzle(decoded, decodePng(jigsawPng));
  assert.equal(puzzle.x, trueX);
  assert.equal(puzzle.y, 5);
  assert.ok(puzzle.score > 0.9, `expected a confident match, got ${puzzle.score}`);
  assert.ok(puzzle.second < puzzle.score - 0.3, `expected an unambiguous match, second=${puzzle.second}`);
});

test("PNG decoder rejects a corrupt checksum", () => {
  const png = encodePng(syntheticBackground(8, 8));
  png[png.length - 20] ^= 0xff;
  assert.throws(() => decodePng(png), /checksum|Truncated|Incomplete|chunk/);
});

test("slider payload encrypts the solved point with AES-128-ECB", () => {
  const { pointJson, captchaVerification } = sliderPointPayload(SECRET_KEY, TOKEN, 185, 5);
  assert.equal(decrypt(pointJson, SECRET_KEY), '{"x":185,"y":5}');
  assert.equal(decrypt(captchaVerification, SECRET_KEY), `${TOKEN}---{"x":185,"y":5}`);
  assert.equal(aes128EcbBase64("abc", SECRET_KEY), aes128EcbBase64("abc", SECRET_KEY));
});

test("CAS session solves the slider captcha and submits captchaVerification", async () => {
  const originalFetch = globalThis.fetch;
  const background = syntheticBackground(310, 155);
  const piece = syntheticJigsaw(background, 47, 185);
  const serviceUrl = "https://bb.sustech.edu.cn/webapps/bb-sso-BBLEARN/index.jsp";
  const seen: Array<{ url: string; method: string; body: string; cookie: string }> = [];
  let checkPayload = "";
  let loginBody = "";

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === "string" ? init.body : "";
    seen.push({ url, method, body, cookie: headers.get("cookie") ?? "" });
    if (url.startsWith("https://cas.sustech.edu.cn/cas/login?") && method === "GET") {
      return responseWithUrl(`
        <form>
          <input name="execution" value="e1">
          <input name="g-recaptcha-response" required>
          <div id="su-recaptcha"></div>
          <script>document.querySelector('#su-recaptcha').slideVerify({});</script>
        </form>
      `, 200, url, { "set-cookie": "JSESSIONID=abc123; Path=/; Domain=cas.sustech.edu.cn" });
    }
    if (url === "https://cas.sustech.edu.cn/captcha/api/get") {
      return jsonResponse({
        success: true,
        repData: {
          projectCode: "sustech_cas",
          secretKey: SECRET_KEY,
          token: TOKEN,
          originalImageBase64: encodePng(background).toString("base64"),
          jigsawImageBase64: encodePng(piece).toString("base64"),
        },
      }, url);
    }
    if (url === "https://cas.sustech.edu.cn/captcha/api/check") {
      checkPayload = body;
      return jsonResponse({ success: true, repMsg: "验证通过" }, url);
    }
    if (url.startsWith("https://cas.sustech.edu.cn/cas/login?") && method === "POST") {
      loginBody = body;
      return responseWithUrl(null, 302, url, { location: serviceUrl });
    }
    if (url === serviceUrl) return responseWithUrl("signed in", 200, url);
    throw new Error(`Unexpected request ${method} ${url}`);
  };

  try {
    const session = new CasSession(credentials, {
      name: "Blackboard",
      baseUrl: "https://bb.sustech.edu.cn",
      serviceUrl,
    });
    await session.login();
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.deepEqual(seen.slice(0, 3).map((entry) => `${entry.method} ${entry.url}`), [
    "GET https://cas.sustech.edu.cn/cas/login?service=https%3A%2F%2Fbb.sustech.edu.cn%2Fwebapps%2Fbb-sso-BBLEARN%2Findex.jsp",
    "POST https://cas.sustech.edu.cn/captcha/api/get",
    "POST https://cas.sustech.edu.cn/captcha/api/check",
  ]);
  // The captcha endpoints must reuse the login cookie jar.
  assert.match(seen[1]!.cookie, /JSESSIONID=abc123/);
  const check = JSON.parse(checkPayload) as { pointJson: string; token: string; projectCode: string };
  assert.equal(check.token, TOKEN);
  assert.equal(check.projectCode, "sustech_cas");
  assert.equal(decrypt(check.pointJson, SECRET_KEY), '{"x":185,"y":5}');
  const form = new URLSearchParams(loginBody);
  assert.equal(decrypt(form.get("g-recaptcha-response") ?? "", SECRET_KEY), `${TOKEN}---{"x":185,"y":5}`);
  assert.equal(form.get("username"), credentials.sid);
});

test("CAS session completes the 认证警告 proceed page after the password POST", async () => {
  const originalFetch = globalThis.fetch;
  const serviceUrl = "https://bb.sustech.edu.cn/webapps/bb-sso-BBLEARN/index.jsp";
  const seen: Array<{ url: string; method: string; body: string }> = [];

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : "";
    seen.push({ url, method, body });
    if (url.startsWith("https://cas.sustech.edu.cn/cas/login?") && method === "GET") {
      return responseWithUrl('<input name="execution" value="e1">', 200, url);
    }
    if (url.startsWith("https://cas.sustech.edu.cn/cas/login?") && method === "POST") {
      const form = new URLSearchParams(body);
      if (form.get("_eventId") === "submit") {
        return responseWithUrl(`
          <form>
            <input type="hidden" name="execution" value="e2">
            <input type="hidden" name="_eventId" value="proceed" />
            <button name="continue" value="继续" type="submit">继续</button>
          </form>
        `, 200, url);
      }
      if (form.get("_eventId") === "proceed" && form.get("continue") === "继续") {
        return responseWithUrl(null, 302, url, { location: serviceUrl });
      }
      throw new Error(`Unexpected login POST body ${body}`);
    }
    if (url === serviceUrl) return responseWithUrl("signed in", 200, url);
    throw new Error(`Unexpected request ${method} ${url}`);
  };

  try {
    const session = new CasSession(credentials, {
      name: "Blackboard",
      baseUrl: "https://bb.sustech.edu.cn",
      serviceUrl,
    });
    await session.login();
  } finally {
    globalThis.fetch = originalFetch;
  }

  const posts = seen.filter((entry) => entry.method === "POST");
  assert.equal(posts.length, 2);
  const proceed = new URLSearchParams(posts[1]!.body);
  assert.equal(proceed.get("_eventId"), "proceed");
  assert.equal(proceed.get("execution"), "e2");
  assert.equal(proceed.get("continue"), "继续");
});

function decrypt(base64: string, key: string): string {
  const decipher = createDecipheriv("aes-128-ecb", Buffer.from(key, "utf8"), null);
  return Buffer.concat([
    decipher.update(Buffer.from(base64, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

function syntheticBackground(width: number, height: number): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = (x * 37 + y * 17 + ((x * y) % 13) * 9 + ((x + y) % 7) * 23) & 0xff;
      const target = (y * width + x) * 4;
      data[target] = value;
      data[target + 1] = (value * 3 + 11) & 0xff;
      data[target + 2] = (value * 7 + 29) & 0xff;
      data[target + 3] = 255;
    }
  }
  return { width, height, data };
}

function syntheticJigsaw(background: RgbaImage, pieceWidth: number, offsetX: number): RgbaImage {
  const data = new Uint8Array(pieceWidth * background.height * 4);
  for (let y = 34; y <= 75; y += 1) {
    for (let x = 0; x < pieceWidth; x += 1) {
      const source = (y * background.width + offsetX + x) * 4;
      const target = (y * pieceWidth + x) * 4;
      data[target] = background.data[source]!;
      data[target + 1] = background.data[source + 1]!;
      data[target + 2] = background.data[source + 2]!;
      data[target + 3] = 255;
    }
  }
  return { width: pieceWidth, height: background.height, data };
}

function encodePng(image: RgbaImage): Buffer {
  const stride = image.width * 4;
  const raw = Buffer.alloc((stride + 1) * image.height);
  for (let y = 0; y < image.height; y += 1) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(image.data.buffer, image.data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(image.width, 0);
  header.writeUInt32BE(image.height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, checksum]);
}

function jsonResponse(payload: unknown, url: string): Response {
  return responseWithUrl(JSON.stringify(payload), 200, url, { "content-type": "application/json" });
}

function responseWithUrl(
  body: string | null,
  status: number,
  url: string,
  headers?: Record<string, string>,
): Response {
  const response = new Response(body, { status, headers });
  Object.defineProperty(response, "url", { value: url });
  return response;
}

test("EhallSession solves the CAS slider on an ehall sign-in challenge", async () => {
  const originalFetch = globalThis.fetch;
  const background = syntheticBackground(310, 155);
  const piece = syntheticJigsaw(background, 47, 185);
  const casLoginUrl = "https://cas.sustech.edu.cn/cas/login?service=https%3A%2F%2Fehall.sustech.edu.cn%2Famp-auth-adapter%2FloginSuccess%3FsessionToken%3Dabc";
  const seen: string[] = [];
  let loginBody = "";

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : "";
    seen.push(`${method} ${url}`);
    if (url.includes("amp-auth-adapter/login?")) return responseWithUrl(null, 302, url, { location: casLoginUrl });
    if (url.includes("amp-auth-adapter/loginSuccess")) return responseWithUrl(null, 302, url, { location: "https://ehall.sustech.edu.cn/login" });
    if (url.endsWith("/login")) return responseWithUrl("ok", 200, url);
    if (url.startsWith("https://cas.sustech.edu.cn/cas/login") && method === "GET") {
      return responseWithUrl(`
        <form>
          <input name="execution" value="e1">
          <input name="g-recaptcha-response">
          <div id="su-recaptcha"></div>
          <script>document.querySelector('#su-recaptcha').slideVerify({});</script>
        </form>
      `, 200, url);
    }
    if (url === "https://cas.sustech.edu.cn/captcha/api/get") {
      return jsonResponse({
        success: true,
        repData: {
          secretKey: SECRET_KEY,
          token: TOKEN,
          originalImageBase64: encodePng(background).toString("base64"),
          jigsawImageBase64: encodePng(piece).toString("base64"),
        },
      }, url);
    }
    if (url === "https://cas.sustech.edu.cn/captcha/api/check") {
      const payload = JSON.parse(body) as { pointJson: string };
      assert.equal(decrypt(payload.pointJson, SECRET_KEY), '{"x":185,"y":5}');
      return jsonResponse({ success: true }, url);
    }
    if (url.startsWith("https://cas.sustech.edu.cn/cas/login") && method === "POST") {
      loginBody = body;
      return responseWithUrl(null, 302, url, {
        location: "https://ehall.sustech.edu.cn/amp-auth-adapter/loginSuccess?sessionToken=abc",
      });
    }
    if (url.includes("getConfigUserInfo")) {
      return jsonResponse({ returnCode: "#E000000000000", data: ["12612911", "Test", "树仁书院"] }, url);
    }
    throw new Error(`Unexpected request ${method} ${url}`);
  };

  try {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    await session.login();
  } finally {
    globalThis.fetch = originalFetch;
  }

  const form = new URLSearchParams(loginBody);
  assert.equal(decrypt(form.get("g-recaptcha-response") ?? "", SECRET_KEY), `${TOKEN}---{"x":185,"y":5}`);
  assert.ok(seen.some((entry) => entry === "POST https://cas.sustech.edu.cn/captcha/api/get"));
  assert.ok(seen.some((entry) => entry === "POST https://cas.sustech.edu.cn/captcha/api/check"));
});
