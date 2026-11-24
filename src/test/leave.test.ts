import assert from "node:assert/strict";
import test from "node:test";
import { LeaveClient } from "../leave/client.js";
import { EhallSession } from "../leave/auth.js";
import { computeAffectedCourses, dayDelta, inclusiveDayCount, toLeaveTimestamp } from "../leave/courses.js";
import { buildLeavePlan, normaliseLeaveType } from "../leave/submit.js";

test("leave timestamp matches the server contract (hours are not zero-padded)", () => {
  assert.equal(toLeaveTimestamp("2026-10-10"), "2026-10-10 0:00:00");
  assert.equal(toLeaveTimestamp("2026-09-07"), "2026-09-07 0:00:00");
});

test("leave type normalisation accepts English keys and Chinese labels", () => {
  assert.equal(normaliseLeaveType("sick"), "sick");
  assert.equal(normaliseLeaveType("病假"), "sick");
  assert.equal(normaliseLeaveType("personal"), "personal");
  assert.equal(normaliseLeaveType("事假"), "personal");
  assert.equal(normaliseLeaveType("affair"), "personal");
  assert.equal(normaliseLeaveType("other"), "other");
  assert.equal(normaliseLeaveType("其它"), "other");
  assert.throws(() => normaliseLeaveType("holiday"));
});

test("day count helpers are inclusive and signed", () => {
  assert.equal(inclusiveDayCount("2026-10-10", "2026-10-10"), 1);
  assert.equal(inclusiveDayCount("2026-10-10", "2026-10-12"), 3);
  assert.equal(dayDelta("2026-10-09", "2026-10-10"), 1);
  assert.equal(dayDelta("2026-10-10", "2026-10-10"), 0);
  assert.equal(dayDelta("2026-10-11", "2026-10-10"), -1);
});

test("affected courses replicate the make-up-day override and double-space KCRQ rule", () => {
  // Real-shape fixture for 2026-10-10 (a Saturday make-up day teaching the Wednesday timetable).
  const courses = [
    { KCMC: "体育I", KCSJ: "30102", KKZCMX: "5", JSXM: "董伦红", JX0404ID: "2026-2027-1-GE131-022" },
    { KCMC: "高等数学（上）", KCSJ: "30506", KKZCMX: "5", JSXM: "苏耀峰", JX0404ID: "2026-2027-1-MA117-011" },
    { KCMC: "大学英语", KCSJ: "20102", KKZCMX: "5", JSXM: "某老师", JX0404ID: "2026-2027-1-X-001" },
  ];
  const result = computeAffectedCourses({
    courses,
    from: "2026-10-10",
    to: "2026-10-10",
    semesterBeginDate: "2026-09-07",
    startWeekRaw: 5,
    endWeekRaw: 5,
    now: new Date("2026-10-09T12:00:00"),
  });
  assert.equal(result.error, undefined);
  assert.deepEqual(
    result.affected.map((course) => `${course.KCMC}|${course.KCRQ}|${course.RKLS}`),
    [
      // The make-up override remaps the Wednesday course (week 5) onto 10/10 with the historical
      // double-space separator retained from the front-end's split/join behaviour.
      "体育I|2026/10/10-  第 0102 节|董伦红",
      "高等数学（上）|2026/10/10-  第 0506 节|苏耀峰",
    ],
  );
});

test("an interval fully inside the National Day break is void", () => {
  const result = computeAffectedCourses({
    courses: [{ KCMC: "X", KCSJ: "30102", KKZCMX: "5", JSXM: "T", JX0404ID: "x" }],
    from: "2026-10-02",
    to: "2026-10-06",
    semesterBeginDate: "2026-09-07",
    startWeekRaw: 5,
    endWeekRaw: 5,
    now: new Date("2026-10-09T12:00:00"),
  });
  assert.match(result.error ?? "", /National Day/u);
});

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

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
}

function redirectResponse(location: string): Response {
  return new Response(null, { status: 302, headers: { location } });
}

const CAS_LOGIN_URL = "https://cas.sustech.edu.cn/cas/login?service=https%3A%2F%2Fehall.sustech.edu.cn%2Famp-auth-adapter%2Fcallback%3FsessionToken%3Dabc";

function fakeEhall(seen: string[]): (url: string, init?: RequestInit) => Promise<Response> {
  return async (url, init) => {
    seen.push(`${init?.method ?? "GET"} ${url}`);
    if (url.includes("amp-auth-adapter/loginSuccess")) return redirectResponse("https://ehall.sustech.edu.cn/login");
    if (url.includes("amp-auth-adapter/login?")) return redirectResponse(CAS_LOGIN_URL);
    if (url.includes("cas.sustech.edu.cn/cas/login") && (init?.method ?? "GET") === "GET") {
      return new Response('<html><input type="hidden" name="execution" value="exec-1" /></html>', {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    if (url.includes("cas.sustech.edu.cn/cas/login") && init?.method === "POST") {
      const body = String(init.body ?? "");
      if (body.includes("_eventId=proceed")) {
        return redirectResponse("https://ehall.sustech.edu.cn/amp-auth-adapter/loginSuccess?sessionToken=abc");
      }
      // The account without security questions first receives the "authentication warning" page.
      return new Response(
        '<html><form><input type="hidden" name="execution" value="exec-2" /><input type="hidden" name="_eventId" value="proceed" /></form></html>',
        { status: 200, headers: { "content-type": "text/html" } },
      );
    }
    if (url.includes("ehall.sustech.edu.cn/login") || url.endsWith("/new/index.html")) {
      return new Response("ok", { status: 200, headers: { "content-type": "text/html" } });
    }
    if (url.includes("getConfigUserInfo")) {
      return jsonResponse({ returnCode: "#E000000000000", data: ["12612911", "汪子恒", "树仁书院"] });
    }
    if (url.includes("getAppConfig")) {
      return jsonResponse({ HEADER: { dropMenu: [{ id: "20150808183545465", active: true }] } });
    }
    if (url.includes("changeAppRole")) return jsonResponse({ success: true });
    if (url.includes("setXgCommonAppRole")) return jsonResponse({ returnCode: "#E000000000000" });
    if (url.includes("cxxsbrjbxx")) {
      return jsonResponse({
        datas: { cxxsbrjbxx: { rows: [{ XH: "12612911", XM: "汪子恒", DWJC: "树仁书院", BJMC: "26级29班" }] } },
        code: "0",
      });
    }
    if (url.includes("getNewSemester")) {
      return jsonResponse({ datas: { pageAction: { rows: [{ XNXQH: "2026-2027-1", QSRQ: "2026-09-07" }] } }, code: "0" });
    }
    if (url.includes("getAllCourseInfo")) {
      return jsonResponse({
        returnCode: "#E000000000000",
        data: [
          { KCMC: "体育I", KCSJ: "30102", KKZCMX: "5", JSXM: "董伦红", JX0404ID: "2026-2027-1-GE131-022" },
          { KCMC: "高等数学（上）", KCSJ: "30506", KKZCMX: "5", JSXM: "苏耀峰", JX0404ID: "2026-2027-1-MA117-011" },
        ],
      });
    }
    if (url.includes("getSelectWeek")) {
      return jsonResponse({ datas: { pageAction: { rows: [{ ZC: 5 }] } }, code: "0" });
    }
    if (url.includes("getStuHolidayInfoWhenView")) {
      return jsonResponse({ countTime: 0, countDay: 0, thingDay: 0, sickDay: 0, otherDay: 0 });
    }
    if (url.includes("cxxssfywxjsj")) {
      return jsonResponse({ datas: { cxxssfywxjsj: { rows: [{ num: "0" }] } }, code: "0" });
    }
    throw new Error(`Unexpected fetch in leave test: ${init?.method ?? "GET"} ${url}`);
  };
}

test("buildLeavePlan composes the exact server payload end to end", async () => {
  const seen: string[] = [];
  await withFetch(fakeEhall(seen), async () => {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    const client = new LeaveClient(session);
    const plan = await buildLeavePlan(
      client,
      {
        from: "2026-10-10",
        to: "2026-10-10",
        type: "personal",
        reason: "参加树仁书院党总支党建活动",
        contactName: "时振国",
        contactPhone: "13339333955",
      },
      new Date("2026-10-09T12:00:00"),
    );
    assert.equal(plan.fields.QJKSSJ, "2026-10-10 0:00:00");
    assert.equal(plan.fields.QJJSSJ, "2026-10-10 0:00:00");
    assert.equal(plan.fields.QJLX, "1");
    assert.equal(plan.fields.QJLCLX, 1);
    assert.equal(plan.fields.PJZT, "20");
    assert.equal(plan.fields.LJQJTS, 0);
    assert.equal(plan.fields.QJTS, "1 天 ");
    assert.match(plan.fields.WID, /^[0-9a-f]{32}$/u);
    const courseStr = JSON.parse(plan.fields.courseStr) as { QJID: string; KCRQ: string }[];
    assert.equal(courseStr.length, 2);
    assert.equal(courseStr[0]?.QJID, plan.fields.WID);
    assert.deepEqual(
      courseStr.map((entry) => entry.KCRQ),
      ["2026/10/10-  第 0102 节", "2026/10/10-  第 0506 节"],
    );
    // The proceed page must have been exercised, i.e. CAS was posted to twice.
    const casPosts = seen.filter((entry) => entry.startsWith("POST") && entry.includes("cas.sustech.edu.cn")).length;
    assert.equal(casPosts, 2);
  });
});

test("personal leave starting today is rejected before any submission", async () => {
  const seen: string[] = [];
  await withFetch(fakeEhall(seen), async () => {
    const session = new EhallSession({ sid: "12612911", password: "secret", source: "environment" });
    const client = new LeaveClient(session);
    await assert.rejects(
      buildLeavePlan(
        client,
        {
          from: "2026-10-09",
          to: "2026-10-09",
          type: "personal",
          reason: "x",
          contactName: "y",
          contactPhone: "13339333955",
        },
        new Date("2026-10-09T12:00:00"),
      ),
      /at least one day in advance/u,
    );
  });
});
