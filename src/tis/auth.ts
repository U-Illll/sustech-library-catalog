import type { Credentials } from "../core/credentials.js";
import { CasSession } from "../sso/cas.js";

export interface TisSessionOptions {
  /** Opt-in encrypted ehall-style cookie cache for `tis.sustech.edu.cn` (mirrors the Blackboard CAS cache). */
  sessionCache?: { configDir?: string };
}

export class TisSession extends CasSession {
  public constructor(credentials: Credentials, options: TisSessionOptions = {}) {
    super(credentials, {
      name: "TIS",
      baseUrl: "https://tis.sustech.edu.cn",
      serviceUrl: "https://tis.sustech.edu.cn/cas",
      submitValue: null,
      ...(options.sessionCache === undefined
        ? {}
        : {
          sessionCache: {
            validationPath: "/user/me",
            ...(options.sessionCache.configDir ? { configDir: options.sessionCache.configDir } : {}),
            validate: (payload: unknown) => tisUserPayloadMatches(payload, credentials.sid),
          },
        }),
    });
  }
}

/** TIS `/user/me` exposes the account name under `username` or `yhdm`; never the internal `id` fields. */
export function tisUserPayloadMatches(payload: unknown, sid: string): boolean {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return ["username", "yhdm", "sid", "studentId"].some((key) => {
    const value = record[key];
    return typeof value === "string" && value.trim() === sid;
  });
}
