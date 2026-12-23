import assert from "node:assert/strict";
import test from "node:test";
import { buildCasLoginForm, extractCasExecution } from "../sso/cas-form.js";

const NORMAL_PAGE = `
<form method="post" id="fm1" action="login">
  <input type="text" id="username" name="username" value=""/>
  <input type="password" id="password" name="password" value=""/>
  <input type="hidden" name="execution" value="exec-normal"/>
  <input type="hidden" name="_eventId" value="submit"/>
  <input type="hidden" name="geolocation"/>
  <button class="mdc-button" name="submitBtn" type="submit">登录</button>
</form>`;

const SLIDER_PAGE = `
<form method="post" id="fm1" action="login">
  <input type="hidden" name="execution" value="exec-slider"/>
  <input type="hidden" name="_eventId" value="submit"/>
  <input type="hidden" name="geolocation"/>
  <input type="hidden" id="g-recaptcha-response" name="g-recaptcha-response" required/>
  <div id="su-recaptcha"></div>
  <button class="mdc-button" name="submit" id="submit" type="submit" value="Login3">登录</button>
</form>`;

test("CAS login form mirrors normal page hidden controls and submitBtn", () => {
  const form = buildCasLoginForm(NORMAL_PAGE, {
    username: "12345678",
    password: "secret",
    execution: extractCasExecution(NORMAL_PAGE) ?? "",
    fallbackSubmitName: "submit",
    fallbackSubmitValue: "提交",
  });
  assert.equal(form.get("username"), "12345678");
  assert.equal(form.get("password"), "secret");
  assert.equal(form.get("execution"), "exec-normal");
  assert.equal(form.get("_eventId"), "submit");
  assert.equal(form.get("geolocation"), "");
  assert.equal(form.get("submitBtn"), "");
  assert.equal(form.get("submit"), null);
  assert.equal(form.get("g-recaptcha-response"), null);
});

test("CAS login form mirrors slider page submit=Login3 and captchaVerification", () => {
  const form = buildCasLoginForm(SLIDER_PAGE, {
    username: "12345678",
    password: "secret",
    execution: extractCasExecution(SLIDER_PAGE) ?? "",
    captchaVerification: "captcha-verification",
  });
  assert.equal(form.get("execution"), "exec-slider");
  assert.equal(form.get("geolocation"), "");
  assert.equal(form.get("g-recaptcha-response"), "captcha-verification");
  assert.equal(form.get("submit"), "Login3");
  assert.equal(form.get("submitBtn"), null);
});

test("CAS login form keeps legacy submit fallback when the page has no submit control", () => {
  const page = '<input name="execution" value="e1">';
  const booking = buildCasLoginForm(page, {
    username: "u",
    password: "p",
    execution: "e1",
    fallbackSubmitName: "submit",
    fallbackSubmitValue: "提交",
  });
  assert.equal(booking.get("submit"), "提交");
  assert.equal(booking.get("geolocation"), "");
  const libraryBooking = buildCasLoginForm(page, {
    username: "u",
    password: "p",
    execution: "e1",
    fallbackSubmitName: "submit",
    fallbackSubmitValue: "",
  });
  assert.equal(libraryBooking.get("submit"), "");
  const ehall = buildCasLoginForm(page, {
    username: "u",
    password: "p",
    execution: "e1",
    fallbackSubmitName: null,
  });
  assert.equal(ehall.get("submit"), null);
});
