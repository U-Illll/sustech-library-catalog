import { Agent } from "undici";
import { activeFingerprint, type BrowserFingerprint } from "./fingerprint.js";

let cachedProfile: BrowserFingerprint | undefined;
let cachedAgent: Agent | undefined;
let warningFilterInstalled = false;

/** undici prints an experimental warning when its HTTP/2 client first loads; keep CLI stderr clean. */
function installH2WarningFilter(): void {
  if (warningFilterInstalled) return;
  warningFilterInstalled = true;
  const original = process.emitWarning.bind(process);
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === "string" ? warning : warning?.message ?? "";
    if (text.includes("H2 support is experimental")) return;
    (original as (...args: unknown[]) => void)(warning, ...rest);
  }) as typeof process.emitWarning;
}

/**
 * Shared undici dispatcher that applies the Chrome-like TLS ClientHello parameters
 * (cipher order, signature algorithms, curves, TLS versions, ALPN h2+http/1.1).
 * Returns undefined when fingerprinting is disabled, leaving Node's default fetch.
 */
export function browserDispatcher(): Agent | undefined {
  const profile = activeFingerprint();
  if (!profile) return undefined;
  if (cachedAgent && cachedProfile === profile) return cachedAgent;
  if (cachedAgent) void cachedAgent.close().catch(() => undefined);
  installH2WarningFilter();
  const tls = profile.tls;
  cachedProfile = profile;
  cachedAgent = new Agent({
    allowH2: tls.allowH2,
    connect: {
      ciphers: tls.ciphers,
      sigalgs: tls.sigalgs,
      ecdhCurve: tls.ecdhCurve,
      minVersion: tls.minVersion,
      maxVersion: tls.maxVersion,
    } as nonNullableConnectOptions,
  });
  return cachedAgent;
}

type nonNullableConnectOptions = NonNullable<ConstructorParameters<typeof Agent>[0]>["connect"];

/** Closes the cached dispatcher (tests/teardown). */
export async function closeBrowserDispatcher(): Promise<void> {
  const agent = cachedAgent;
  cachedAgent = undefined;
  cachedProfile = undefined;
  if (agent) await agent.close().catch(() => undefined);
}
