import assert from "node:assert/strict";
import test from "node:test";
import { ClubClient, clubCompleteness, describeMissing, type ClubRecord } from "../club/client.js";
import { maskEmail, maskPhone, maskSid } from "../club/text.js";
import { EhallSession } from "../leave/auth.js";

test("club completeness flags missing advisor, members, and charter on a bare record", () => {
  const club: ClubRecord = { WID: "WID-1", STMC: "SVcode 氛围编程社", STJC: "SVcode", STYWM: "SVcode", STQH: "980133038", STEMAIL: "x@example.com", STLOGO: "17" };
  const completeness = clubCompleteness(club, 0, 0, 0);
  const missing = describeMissing(completeness);
  assert.equal(completeness.hasAdvisors, false);
  assert.equal(completeness.hasMembers, false);
  assert.equal(completeness.hasCharter, false);
  assert.equal(completeness.hasEnglishName, true);
  assert.ok(missing.includes("advisor"));
  assert.ok(missing.includes("members"));
  assert.ok(missing.includes("charter"));
  const full = clubCompleteness({ ...club, STZC: "<p>章程</p>", STBH: "2026-3-0001", STXJ: "3", STJJ: "intro", FZRXH: "12612911" }, 20, 1, 1);
  assert.deepEqual(describeMissing(full).includes("advisor"), false);
  assert.deepEqual(describeMissing(full).includes("members"), false);
});

test("club contact masking helpers hide identifiers but keep domain hints", () => {
  assert.equal(maskSid("12612911"), "12****11");
  assert.equal(maskSid(""), "—");
  assert.equal(maskEmail("haoq@sustech.edu.cn"), "ha***@sustech.edu.cn");
  assert.equal(maskPhone("18664957027"), "186****7027");
  assert.equal(maskPhone(""), "—");
});

const CAS_LOGIN_URL = "https://cas.sustech.edu.cn/cas/login?service=https%3A%2F%2Fehall.sustech.edu.cn%2Famp-auth-adapter%2Fcallback%3FsessionToken%3Dabc";

interface FakeFixtures {
  clubsPage1: ClubRecord[];
  clubsPage2?: ClubRecord[];
  members?: Record<string, { totalSize: number; rows: Record<string, unknown>[] }>;
  advisors?: Record<string, Record<string, unknown>[]>;
  reviews?: Record<string, unknown>[];
  managed?: ClubRecord[];
}

function fakeEhall(fixtures: FakeFixtures, seen: string[]): (url: string, init?: RequestInit) => Promise<Response> {
  return async (url, init) => {
    const method = init?.method ?? "GET";
    seen.push(`${method} ${url}`);
    if (url.includes("amp-auth-adapter/loginSuccess")) return redirectResponse("https://ehall.sustech.edu.cn/login");
    if (url.includes("amp-auth-adapter/login?")) return redirectResponse(CAS_LOGIN_URL);
    if (url.includes("cas.sustech.edu.cn/cas/login") && method === "GET") {
      return new Response('<html><input type="hidden" name="execution" value="exec-1" /></html>', { status: 200, headers: { "content-type": "text/html" } });
    }
    if (url.includes("cas.sustech.edu.cn/cas/login") && method === "POST") {
      return redirectResponse("https://ehall.sustech.edu.cn/amp-auth-adapter/loginSuccess?sessionToken=abc");
    }
    if (url.includes("ehall.sustech.edu.cn/login")) {
      return new Response("ok", { status: 200, headers: { "content-type": "text/html" } });
    }
    if (url.includes("getConfigUserInfo")) {
      return jsonResponse({ returnCode: "#E000000000000", data: ["12612911", "Test", "树仁书院"] });
    }
    if (url.includes("getAppConfig")) {
      return jsonResponse({ HEADER: { dropMenu: [{ id: "20150808183545465", active: true }] } });
    }
    if (url.includes("changeAppRole")) return jsonResponse({ success: true });
    if (url.includes("setXgCommonAppRole")) return jsonResponse({ returnCode: "#E000000000000" });

    const body = typeof init?.body === "string" ? new URLSearchParams(init.body) : new URLSearchParams();
    if (url.includes("T_XG_NKD_STGL_STXX_QUERY.do")) {
      const page = Number(body.get("pageNumber") ?? "1");
      const rows = page >= 2 ? (fixtures.clubsPage2 ?? []) : fixtures.clubsPage1;
      return jsonResponse({ datas: { T_XG_NKD_STGL_STXX_QUERY: { totalSize: fixtures.clubsPage1.length + (fixtures.clubsPage2 ?? []).length, rows } }, code: "0" });
    }
    if (url.includes("T_XG_NKD_STGL_STCY_QUERY.do")) {
      const record = fixtures.members?.[body.get("STID") ?? ""] ?? { totalSize: 0, rows: [] };
      return jsonResponse({ datas: { T_XG_NKD_STGL_STCY_QUERY: record }, code: "0" });
    }
    if (url.includes("T_XG_NKD_STGL_STZDLS_QUERY.do")) {
      const rows = fixtures.advisors?.[body.get("STID") ?? ""] ?? [];
      return jsonResponse({ datas: { T_XG_NKD_STGL_STZDLS_QUERY: { totalSize: rows.length, rows } }, code: "0" });
    }
    if (url.includes("T_XG_NKD_STGL_STNS_QUERY.do")) {
      return jsonResponse({ datas: { T_XG_NKD_STGL_STNS_QUERY: { totalSize: (fixtures.reviews ?? []).length, rows: fixtures.reviews ?? [] } }, code: "0" });
    }
    if (url.includes("T_XG_NKD_STGL_STMANAGE_QUERY.do")) {
      const rows = fixtures.managed ?? [];
      return jsonResponse({ datas: { T_XG_NKD_STGL_STMANAGE_QUERY: { totalSize: rows.length, rows } }, code: "0" });
    }
    if (url.includes("sqst_cxdtjstsj.do")) {
      return jsonResponse({ datas: { sqst_cxdtjstsj: { totalSize: 0, rows: [] } }, code: "0" });
    }
    throw new Error(`Unexpected fetch in club test: ${method} ${url}`);
  };
}

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
}

function redirectResponse(location: string): Response {
  return new Response(null, { status: 302, headers: { location } });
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

const CLUBS: ClubRecord[] = [
  {
    WID: "12413021_SVCODE-WID",
    STMC: "SVcode 氛围编程社",
    STJC: "SVcode",
    STYWM: "SVcode - SUSTech Vibe Coding",
    STXZ_DISPLAY: "创新创业类",
    STLX_DISPLAY: "大众型",
    STQH: "980133038",
    STEMAIL: "sustechvcoders@outlook.com",
    STLOGO: "1789472932009221",
    FZRXH: "12345678",
    STCLRQ: "2026-08-16",
    STJJ: "Hello, SUSTech Vibe Coders!",
    CREATE_DATE: "2026-09-15 21:02:13",
  },
  {
    WID: "12011423_CSRA-WID",
    STMC: "计算机研究协会",
    STJC: "计算机研究协会",
    STXZ_DISPLAY: "学术科技类",
    STLX_DISPLAY: "大众型",
    STYWM: "CSRA",
  },
];

test("club client activates the xgstgl role, paginates clubs, and resolves names", async () => {
  const seen: string[] = [];
  await withFetch(fakeEhall({ clubsPage1: [CLUBS[0]!], clubsPage2: [CLUBS[1]!] }, seen), async () => {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    const client = new ClubClient(session);
    await client.ensureRole();
    const clubs = await client.listClubs();
    assert.equal(clubs.length, 2);
    assert.equal((await client.resolveClub("svcode")).WID, "12413021_SVCODE-WID");
    assert.equal((await client.resolveClub("12413021_svcode-wid")).WID, "12413021_SVCODE-WID");
    assert.equal((await client.resolveClub("计算机")).WID, "12011423_CSRA-WID");
    await assert.rejects(client.resolveClub("无人知晓"), (error: unknown) => (error as { code?: string }).code === "CLUB_NOT_FOUND");
  });
  assert.ok(seen.some((entry) => entry.includes("getAppConfig.do?appId=5952947137384213&appName=xgstgl")));
  assert.ok(seen.some((entry) => entry.includes("changeAppRole/xgstgl/20150808183545465.do")));
  assert.ok(seen.some((entry) => entry.includes("setXgCommonAppRole.do")));
});

test("club client reports ambiguous name matches instead of guessing", async () => {
  const seen: string[] = [];
  const ambiguous: ClubRecord[] = [
    { WID: "W1", STMC: "科创社A", STJC: "科创A" },
    { WID: "W2", STMC: "科创社B", STJC: "科创B" },
  ];
  await withFetch(fakeEhall({ clubsPage1: ambiguous }, seen), async () => {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    const client = new ClubClient(session);
    await assert.rejects(client.resolveClub("科创"), (error: unknown) => {
      const typed = error as { code?: string; details?: { candidates?: unknown[] } };
      assert.equal(typed.code, "CLUB_AMBIGUOUS");
      assert.equal(typed.details?.candidates?.length, 2);
      return true;
    });
  });
});

test("club detail exposes zero members, zero advisors, and no charter for the SVcode shape", async () => {
  const seen: string[] = [];
  await withFetch(fakeEhall({ clubsPage1: CLUBS, reviews: [] }, seen), async () => {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    const client = new ClubClient(session);
    await client.ensureRole();
    const detail = await client.detail("SVcode");
    assert.equal(detail.members.total, 0);
    assert.equal(detail.advisors.length, 0);
    assert.equal(detail.annualReviews.length, 0);
    assert.equal(detail.completeness.hasAdvisors, false);
    assert.equal(detail.completeness.hasCharter, false);
    assert.ok(detail.missing.includes("advisor"));
    assert.ok(detail.missing.includes("members"));
    assert.ok(detail.missing.includes("charter"));
  });
});

test("club detail joins advisors and annual reviews and mine() reads STMANAGE DQZT=0", async () => {
  const seen: string[] = [];
  const advisor = {
    WID: "ADV-1",
    STID: "12011423_CSRA-WID",
    ZDLSGH: "34000000",
    ZDLSDW_DISPLAY: "计算机科学与工程系",
    DQZT_DISPLAY: "在任",
    ZDLSYX: "advisor@sustech.edu.cn",
    ZDLSDH: "13800000000",
  };
  const review = { STMC: "计算机研究协会", YEAR: 2024, STXJ_DISPLAY: "★★★", STBH: "2022-3-0068" };
  await withFetch(
    fakeEhall(
      {
        clubsPage1: CLUBS,
        members: { "12011423_CSRA-WID": { totalSize: 45, rows: [] } },
        advisors: { "12011423_CSRA-WID": [advisor] },
        reviews: [review],
        managed: [{ ...CLUBS[1], DQZT_DISPLAY: "在任" } as ClubRecord],
      },
      seen,
    ),
    async () => {
      const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
      const client = new ClubClient(session);
      await client.ensureRole();
      const detail = await client.detail("计算机研究协会");
      assert.equal(detail.members.total, 45);
      assert.equal(detail.advisors.length, 1);
      assert.equal(detail.annualReviews.length, 1);
      assert.equal(detail.completeness.hasAdvisors, true);
      assert.equal(detail.completeness.hasMembers, true);
      assert.equal(detail.completeness.hasAnnualReview, true);
      const mine = await client.mine();
      assert.equal(mine.managed.length, 1);
      assert.equal(mine.pendingApplication.length, 0);
    },
  );
  assert.ok(seen.some((entry) => entry.includes("T_XG_NKD_STGL_STMANAGE_QUERY.do")));
});
