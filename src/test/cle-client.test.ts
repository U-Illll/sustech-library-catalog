import assert from "node:assert/strict";
import test from "node:test";
import {
  parseCleQuotaPayload,
  parseCleReservationsPayload,
} from "../cle/client.js";
import { formatCleQuota, formatCleReservations } from "../cle/text.js";

test("parseCleReservationsPayload maps the CLE model rows", () => {
  const rows = parseCleReservationsPayload({
    code: "0",
    datas: {
      T_NKD_YYZX_XSYY_QUERY: {
        totalSize: 1,
        rows: [{
          WID: "yy-1",
          JSXM: "王老师",
          FWZYMXMC: "英语口语",
          JYDD: "语言中心 302",
          YYRQ: "2026-12-24",
          YYSJ: "14:00-15:00",
          YYSM: "口语练习",
          YYZT_DISPLAY: "已确认",
        }],
      },
    },
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.id, "yy-1");
  assert.equal(rows[0]?.teacher, "王老师");
  assert.equal(rows[0]?.serviceType, "英语口语");
  assert.equal(rows[0]?.room, "语言中心 302");
  assert.equal(rows[0]?.date, "2026-12-24");
  assert.equal(rows[0]?.time, "14:00-15:00");
  assert.equal(rows[0]?.status, "已确认");
});

test("parseCleQuotaPayload reads ZDYYCS as a number and keeps the window", () => {
  const quota = parseCleQuotaPayload({
    code: "0",
    datas: {
      T_NKD_YYZX_FWPZ_QUERY: {
        totalSize: 1,
        rows: [{
          ZDYYCS: 3.0,
          YQPJ_DISPLAY: "是",
          YQPJ: "1",
          PZMC: "2026-2027学年  第一学期",
          FWKSRQ: "2026-09-04 09:00:00",
          FWJSRQ: "2026-12-25 18:00:00",
        }],
      },
    },
  });
  assert.equal(quota.allowedPerSemester, 3);
  assert.equal(quota.openForReservation, "是");
  assert.equal(quota.semester, "2026-2027学年  第一学期");
  assert.equal(quota.windowStart, "2026-09-04 09:00:00");
  assert.equal(quota.windowEnd, "2026-12-25 18:00:00");
  assert.equal(quota.rows, 1);
});

test("CLE text formatters survive an empty reservation list", () => {
  const quota = { allowedPerSemester: 3, openForReservation: "是", semester: "2026-2027-1", windowStart: "", windowEnd: "", rows: 1 };
  assert.match(formatCleQuota(quota), /每学期可约 3 次/);
  const text = formatCleReservations([], quota);
  assert.match(text, /我的预约 · 0 \/ 可约 3/);
  assert.match(text, /no reservations/);
});
