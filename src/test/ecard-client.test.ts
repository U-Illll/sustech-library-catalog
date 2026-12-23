import assert from "node:assert/strict";
import test from "node:test";
import {
  ECARD_SPA_BASE,
  ECARD_WECHAT_GATEWAY,
  ecardRechargeUrl,
  parseAccountCells,
  parseAmount,
  parseBills,
} from "../ecard/client.js";

test("parseAccountCells reads 姓名/学工号/账户余额 from the weui cell pairs", () => {
  const html = `
    <div class="weui-cell">
      <div class="weui-cell__bd">
        <p>姓名</p>
      </div>
      <div class="weui-cell__ft">示例同学</div>
    </div>
    <div class="weui-cell">
      <div class="weui-cell__bd">
        <p>学工号</p>
      </div>
      <div class="weui-cell__ft">12210000</div>
    </div>
    <div class="weui-cell">
      <div class="weui-cell__bd"><p>账户余额</p></div>
      <div class="weui-cell__ft">39.4</div>
    </div>`;
  const cells = parseAccountCells(html);
  assert.equal(cells.get("姓名"), "示例同学");
  assert.equal(cells.get("学工号"), "12210000");
  assert.equal(cells.get("账户余额"), "39.4");
  assert.equal(parseAmount(cells.get("账户余额") ?? ""), 39.4);
});

test("parseBills mirrors the Android card splitter and keeps time/type/amount/status", () => {
  const html = `
    <div class="weui-media-box weui-media-box_text">
      <h4 class="weui-media-box__title"><div>食堂消费</div><div>-12.50</div></h4>
      <div style="color:#999;flex: 1">2026-12-23 12:00:00</div>
      <span class="label label-primary">成功</span>
    </div>
    <div class="weui-media-box weui-media-box_text">
      <h4 class="weui-media-box__title"><div>充值</div><div>50.00</div></h4>
      <div style="color:#999;flex: 1">2026-12-22 09:00:00</div>
      <span class="label label-success">成功</span>
    </div>`;
  const bills = parseBills(html);
  assert.equal(bills.length, 2);
  assert.deepEqual(bills[0], {
    type: "食堂消费",
    amount: "-12.50",
    amountValue: -12.5,
    time: "2026-12-23 12:00:00",
    status: "成功",
  });
  assert.equal(bills[1]?.amountValue, 50);
});

test("parseBills ignores blocks without a title payload", () => {
  assert.deepEqual(parseBills("<div class=\"weui-media-box weui-media-box_text\"></div>"), []);
});

test("parseBills ignores class names inside script templates", () => {
  const html = `<script>html += 'weui-media-box weui-media-box_text'; html += '<h4 class="weui-media-box__title"><div>x</div><div>1</div></h4>';</script>`;
  assert.deepEqual(parseBills(html), []);
});

test("ecardRechargeUrl builds the WeChat-only link with an optional preset amount", () => {
  assert.equal(
    ecardRechargeUrl(50),
    `${ECARD_WECHAT_GATEWAY}?businessUrl=${encodeURIComponent(`${ECARD_SPA_BASE}?pay_money=50`)}`,
  );
  assert.equal(
    ecardRechargeUrl(0),
    `${ECARD_WECHAT_GATEWAY}?businessUrl=${encodeURIComponent(ECARD_SPA_BASE)}`,
  );
});
