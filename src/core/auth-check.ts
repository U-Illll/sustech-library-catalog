import { type Credentials } from "./credentials.js";
import { CliError } from "./errors.js";
import { BookingSession } from "../services/booking-auth.js";
import {
  createBlackboardBrowserAdapter,
  PlaywrightBlackboardBrowserRuntime,
  type BlackboardBrowserOptions,
  type BlackboardBrowserRuntime,
  type BlackboardBrowserSession,
} from "../services/blackboard-browser.js";
import { getBlackboardUser } from "../services/blackboard.js";
import { type ServiceAdapter } from "../services/base.js";
import { LibraryBookingSession } from "../services/library-booking-auth.js";
import { getLibraryBookingUser } from "../services/library.js";
import { PmsSession } from "../services/pms-auth.js";
import { type CasServiceConfig, CasSession } from "../sso/cas.js";
import { TisSession } from "../tis/auth.js";

export type AuthService = "tis" | "bb" | "ws" | "booking" | "lib-booking" | "pms";

export interface BlackboardBrowserAuthOptions extends BlackboardBrowserOptions {
  runtime?: BlackboardBrowserRuntime;
  fetchImpl?: typeof fetch;
  credentials?: Credentials;
}

export async function authenticateCredentials(
  credentials: Credentials,
  service: AuthService,
): Promise<{ authenticated: true; credentialSource: string; identity?: string }> {
  if (service === "tis") {
    await new TisSession(credentials, { sessionCache: {} }).login();
    return { authenticated: true, credentialSource: credentials.source };
  }
  if (service === "bb") {
    const session = new CasSession(credentials, casServiceConfig("bb"));
    await session.login();
    const user = await getBlackboardUser(casSessionAdapter("bb", session));
    return {
      authenticated: true,
      credentialSource: credentials.source,
      ...((user.displayName || user.userName) ? { identity: user.displayName || user.userName } : {}),
    };
  }
  if (service === "ws") {
    await new CasSession(credentials, casServiceConfig("ws")).login();
    return { authenticated: true, credentialSource: credentials.source };
  }
  if (service === "booking") {
    const session = new BookingSession(credentials, { sessionCache: {} });
    await session.login();
    return {
      authenticated: true,
      credentialSource: credentials.source,
      ...(session.userProfile?.name ? { identity: session.userProfile.name } : {}),
    };
  }
  if (service === "lib-booking") {
    const session = new LibraryBookingSession(credentials, { sessionCache: {} });
    await session.login();
    const user = await getLibraryBookingUser(session);
    return {
      authenticated: true,
      credentialSource: credentials.source,
      ...((user.trueName || user.logonName) ? { identity: user.trueName || user.logonName } : {}),
    };
  }
  const session = new PmsSession(
    { username: credentials.sid, password: credentials.password, profile: credentials.profile },
    { sessionCache: {} },
  );
  await session.login();
  const check = await session.check();
  if (!check.authenticated) {
    throw new CliError("PMS login completed but the session check failed.", "AUTHENTICATION_FAILED", 2, {
      service: "pms",
    });
  }
  return {
    authenticated: true,
    credentialSource: credentials.source,
    ...(check.displayName ? { identity: check.displayName } : {}),
  };
}

export async function authenticateBlackboardBrowserSession(
  options: BlackboardBrowserAuthOptions = {},
): Promise<{ authenticated: true; credentialSource: string; identity?: string; sessionCached?: boolean }> {
  let browserSession: BlackboardBrowserSession | undefined;
  const { runtime = new PlaywrightBlackboardBrowserRuntime(), fetchImpl, credentials, ...browserOptions } = options;
  const adapter = await createBlackboardBrowserAdapter(
    browserOptions,
    { async authenticate(browserOptions) {
      browserSession = await runtime.authenticate(browserOptions);
      return browserSession;
    } },
    fetchImpl,
  );
  const user = await getBlackboardUser(adapter);
  let sessionCached: boolean | undefined;
  if (credentials && browserSession) {
    if (user.userName !== credentials.sid) {
      throw new CliError("The browser login does not match the selected credential profile.", "AUTHENTICATION_FAILED", 2);
    }
    const session = new CasSession(credentials, casServiceConfig("bb"));
    sessionCached = await session.saveBrowserSession(browserSession.cookies.map((cookie) => ({
      name: cookie.name, value: cookie.value, domain: cookie.domain, path: cookie.path, secure: cookie.secure,
      hostOnly: true,
      ...(cookie.expires === undefined ? {} : { expiresAt: cookie.expires * 1000 }),
    })), user.userName!);
  }
  return {
    authenticated: true,
    credentialSource: "browser-session",
    ...(sessionCached === undefined ? {} : { sessionCached }),
    ...((user.displayName || user.userName) ? { identity: user.displayName || user.userName } : {}),
  };
}

export function casServiceConfig(service: "bb" | "ws"): CasServiceConfig {
  if (service === "bb") {
    return {
      name: "Blackboard",
      baseUrl: "https://bb.sustech.edu.cn",
      serviceUrl: "https://bb.sustech.edu.cn/webapps/bb-sso-BBLEARN/index.jsp",
      sessionCache: { validationPath: "/learn/api/public/v1/users/me" },
    };
  }
  return {
    name: "SUSTech Global",
    baseUrl: "https://ws.sustech.edu.cn",
    serviceUrl: "https://ws.sustech.edu.cn/SUSTechHome.aspx",
    sessionCache: {
      validationPath: "/Main/GetSmartLeftMenuTData.do",
      validate: isWsMenuPayload,
    },
  };
}

/** The SUSTech Global menu endpoint answers with a JSON array even though nginx labels it text/html. */
export function isWsMenuPayload(payload: unknown): boolean {
  return Array.isArray(payload) && payload.length > 0 && payload.every((item) => {
    if (typeof item !== "object" || item === null) return false;
    const record = item as Record<string, unknown>;
    return Array.isArray(record.FunctionList) || typeof record.Fname === "string";
  });
}

function casSessionAdapter(name: "bb" | "ws", session: CasSession): ServiceAdapter {
  return {
    name,
    fetch(input: string, init?: RequestInit): Promise<Response> {
      return session.fetch(input, init);
    },
  };
}
