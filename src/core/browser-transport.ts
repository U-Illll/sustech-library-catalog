import { activeFingerprint, applyBrowserHeaders } from "./fingerprint.js";
import { browserDispatcher, isFingerprintDispatcher, NAVIGATION_CONTEXT_HEADER } from "./tls-dispatcher.js";

let installed = false;
let originalFetch: typeof fetch | undefined;

function requestUrl(input: string | URL | Request): string | undefined {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  if (typeof Request !== "undefined" && input instanceof Request) return input.url;
  return undefined;
}

function mergedHeaders(input: string | URL | Request, init: RequestInit): Headers {
  const headers = new Headers();
  if (typeof Request !== "undefined" && input instanceof Request) {
    for (const [name, value] of input.headers.entries()) headers.set(name, value);
  }
  if (init.headers) {
    for (const [name, value] of new Headers(init.headers).entries()) headers.set(name, value);
  }
  return headers;
}

/**
 * Process-wide default transport disguise: every global fetch call in the CLI gets
 * the Chrome-like header set/order and TLS/HTTP2 dispatcher unless the caller supplied
 * its own dispatcher or `SUSTECH_FINGERPRINT=cli|0` disables masking.
 */
export function installBrowserTransport(): void {
  if (installed || !activeFingerprint()) return;
  installed = true;
  originalFetch = globalThis.fetch;
  const baseFetch = originalFetch;
  globalThis.fetch = async function browserFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const requestInit = (init ?? {}) as RequestInit;
    const rawUrl = requestUrl(input);
    if (!rawUrl) return baseFetch(input, init);
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return baseFetch(input, init);
    }
    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") return baseFetch(input, init);
    const method = String(requestInit.method ?? (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET")).toUpperCase();
    const headers = mergedHeaders(input, requestInit);
    applyBrowserHeaders(headers, parsedUrl, method);
    const callerDispatcher = requestInit.dispatcher;
    const dispatcher = callerDispatcher ?? browserDispatcher();
    if (dispatcher && headers.get("sec-fetch-dest") === "document" && (!callerDispatcher || isFingerprintDispatcher(callerDispatcher))) {
      headers.set(NAVIGATION_CONTEXT_HEADER, "navigate");
    }
    const nextInit: RequestInit = { ...requestInit, method, headers };
    if (dispatcher) nextInit.dispatcher = dispatcher;
    return baseFetch.call(globalThis, input, nextInit);
  };
}

/** Restores the original global fetch (used by tests and embedders). */
export function uninstallBrowserTransport(): void {
  if (!installed) return;
  if (originalFetch) globalThis.fetch = originalFetch;
  originalFetch = undefined;
  installed = false;
}
