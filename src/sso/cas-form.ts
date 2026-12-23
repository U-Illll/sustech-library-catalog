export interface CasLoginFormOptions {
  username: string;
  password: string;
  execution: string;
  captchaVerification?: string;
  /** Fallback submit control when the page has no recognizable submit button (tests or unusual pages). */
  fallbackSubmitName?: string | null;
  fallbackSubmitValue?: string;
}

function attrOf(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  if (!match) return undefined;
  return match[1] ?? match[2] ?? match[3] ?? "";
}

function formSegment(page: string): string {
  const match = /<form\b[^>]*\bid\s*=\s*["']fm1["'][^>]*>([\s\S]*?)<\/form>/i.exec(page);
  return match ? match[1]! : page;
}

export function extractCasExecution(page: string): string | undefined {
  const segment = formSegment(page);
  const inputs = segment.match(/<input\b[^>]*>/gi) ?? [];
  for (const input of inputs) {
    if (attrOf(input, "name") === "execution") {
      const value = attrOf(input, "value");
      if (value) return value;
    }
  }
  return undefined;
}

interface SubmitControl {
  name: string;
  value: string;
}

function findSubmitControl(segment: string): SubmitControl | undefined {
  for (const tag of segment.match(/<(?:button|input)\b[^>]*>/gi) ?? []) {
    const type = (attrOf(tag, "type") ?? "").toLowerCase();
    const isButton = /^<button\b/i.test(tag);
    if (isButton && type !== "submit") continue;
    if (!isButton && type !== "submit") continue;
    const name = attrOf(tag, "name");
    if (!name) continue;
    return { name, value: attrOf(tag, "value") ?? "" };
  }
  return undefined;
}

/**
 * Builds a CAS login POST body that mirrors the controls the browser would submit:
 * hidden form inputs (`execution`, `_eventId`, `geolocation`, ...), credentials,
 * optional slider `g-recaptcha-response`, and the page's actual submit control
 * (`submitBtn` on the plain page, `submit=Login3` on the slider page).
 */
export function buildCasLoginForm(page: string, options: CasLoginFormOptions): URLSearchParams {
  const segment = formSegment(page);
  const form = new URLSearchParams();
  form.set("username", options.username);
  form.set("password", options.password);

  const seen = new Set<string>(["username", "password"]);
  for (const tag of segment.match(/<input\b[^>]*>/gi) ?? []) {
    const type = (attrOf(tag, "type") ?? "").toLowerCase();
    if (type !== "" && type !== "hidden") continue;
    const name = attrOf(tag, "name");
    if (!name) continue;
    if (!seen.has(name)) {
      seen.add(name);
      form.set(name, name === "execution" ? options.execution : (attrOf(tag, "value") ?? ""));
    }
  }
  if (!form.has("execution")) form.set("execution", options.execution);
  if (!form.has("_eventId")) {
    const eventInput = /<input\b[^>]*name\s*=\s*["']_eventId["'][^>]*>/i.exec(segment);
    form.set("_eventId", (eventInput && attrOf(eventInput[0], "value")) || "submit");
  }
  if (!form.has("geolocation")) form.set("geolocation", "");
  if (options.captchaVerification) form.set("g-recaptcha-response", options.captchaVerification);

  const submit = findSubmitControl(segment);
  if (submit) {
    form.set(submit.name, submit.value);
  } else if (options.fallbackSubmitName !== null) {
    form.set(options.fallbackSubmitName ?? "submit", options.fallbackSubmitValue ?? "");
  }
  return form;
}
