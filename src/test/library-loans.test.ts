import assert from "node:assert/strict";
import test from "node:test";
import {
  formatLibraryInside,
  formatLibraryLoans,
  parseLibraryCounters,
  parseLibraryInside,
  parseLibraryLoans,
} from "../library/loans.js";

test("parseLibraryInside reads the headcount, per-building counts and hours, ignoring commented rows", () => {
  const html = `
    <span class="infoh">在馆人数：<span class="num">1777</span></span>
    <ul class="infot clearfix">
      <li><span class="name">一丹</span><span class="num2">865</span></li>
      <li><span class="name">琳恩</span><span class="num2">780</span></li>
      <!-- <li><span class="name">涵泳</span><span class="num2">132</span></li> -->
    </ul>
    <span class="num">8:00 - 22:00</span>`;
  const inside = parseLibraryInside(html);
  assert.equal(inside.total, 1777);
  assert.deepEqual(inside.places, [
    { name: "一丹", people: 865 },
    { name: "琳恩", people: 780 },
  ]);
  assert.equal(inside.hours, "8:00 - 22:00");
  assert.match(formatLibraryInside(inside), /馆内人数 1777/);
  assert.match(formatLibraryInside(inside), /一丹: 865/);
});

test("parseLibraryCounters maps the Primo listofactions block", () => {
  const counters = parseLibraryCounters({
    listofactions: {
      action: [
        { type: "Fines", value: "0.00" },
        { type: "Loans", value: "2" },
        { type: "HistoryLoans", value: "14" },
        { type: "Requests", value: "1" },
        { type: "Deposits", value: "0.00" },
      ],
    },
  });
  assert.deepEqual(counters, { fines: "0.00", loans: 2, historyLoans: 14, requests: 1, deposits: "0.00" });
});

test("parseLibraryLoans maps the Kotlin field names and formats a loan line", () => {
  const loans = parseLibraryLoans({
    loans: {
      loan: [
        {
          loanid: "12345",
          title: "Linear Algebra Done Right",
          author: "Axler, Sheldon",
          year: "2015",
          itembarcode: "B001",
          loandate: "20261201",
          duedate: "20261229",
          returndate: "",
          renew: "1",
          callnumber: "QA184.2 A95 2015",
          mainlocationname: "琳恩图书馆",
          secondarylocationname: "二楼书架",
          itemcategoryname: "Book",
        },
      ],
    },
  });
  assert.equal(loans.length, 1);
  assert.equal(loans[0]?.loanId, "12345");
  assert.equal(loans[0]?.dueDate, "20261229");
  const text = formatLibraryLoans(loans, "active");
  assert.match(text, /Linear Algebra Done Right/);
  assert.match(text, /到期 20261229/);
  assert.match(text, /续借 1/);
});
