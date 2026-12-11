import { acpAuthRequired, type AcpLaunch, type AcpPeer } from "../acp/api.ts";
import { HarnessError } from "../errors.ts";
import { discoverAcpModels } from "./discover.ts";
import { describe, expect, test } from "bun:test";

const launch: AcpLaunch = { harness: "claude", command: "agent", args: [], version: "1.0.0" };

const modelOptions = [
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select" as const,
    currentValue: "sonnet",
    values: [{ value: "sonnet", name: "Sonnet" }],
  },
];

const signInMethods = {
  methods: [{ id: "login", name: "Log in", type: "terminal" as const }],
  signOut: true,
};

function agents(probe: AcpPeer["probeConfigOptions"], status?: AcpPeer["authStatus"]) {
  const peer: AcpPeer = {
    launch,
    protocolVersion: 1,
    capabilities: {
      loadSession: false,
      resume: false,
      close: false,
      delete: false,
      sessionOptions: false,
      additionalDirectories: false,
      systemPrompt: { append: false, override: false },
      mcp: { http: false, sse: false, stdio: false, acp: false },
      steering: "none",
      logout: true,
      authStatus: status !== undefined,
    },
    authMethods: [
      {
        id: "login",
        name: "Log in",
        type: "terminal",
        args: ["/login"],
        env: { CLAUDE_CONFIG_DIR: "/home/me/.claude" },
      },
    ],
    probeConfigOptions: probe,
    authStatus: status ?? (async () => expect.unreachable("auth/status is not advertised")),
    authenticate: async () => {},
    logout: async () => {},
    close: async () => {},
  };
  return { openPeer: async () => peer, requireAgent: async () => launch };
}

const discover = (deps: ReturnType<typeof agents>) =>
  discoverAcpModels("claude", ".", AbortSignal.timeout(1000), deps);

describe("ACP model discovery", () => {
  test("a launch resolved by readiness starts ACP without a second CLI detection", async () => {
    const deps = agents(async () => modelOptions);
    let detections = 0;
    let opens = 0;
    const result = await discoverAcpModels(
      "claude",
      ".",
      AbortSignal.timeout(1000),
      {
        ...deps,
        requireAgent: async () => {
          detections++;
          return launch;
        },
        openPeer: async (resolved) => {
          opens++;
          expect(resolved).toEqual(launch);
          return deps.openPeer();
        },
      },
      launch,
    );
    expect(result.status).toBe("ready");
    expect(detections).toBe(0);
    expect(opens).toBe(1);
  });
  test("passes account display data through the desktop model catalog", async () => {
    const accounts = [{ label: "Claude Max", email: "me@example.com", active: true }];
    const catalog = await discover(
      agents(
        async () => modelOptions,
        async () => ({
          state: "authenticated",
          accounts,
        }),
      ),
    );
    expect(catalog.auth).toEqual({ ...signInMethods, accounts });
  });

  test("auth_required during session setup reports sign-in with the advertised methods", async () => {
    const catalog = await discover(
      agents(async () => {
        throw new HarnessError(acpAuthRequired, "Sign in first.");
      }),
    );
    expect(catalog).toEqual({ status: "sign-in", models: [], auth: signInMethods });
  });

  test("other setup failures are not reported as sign-in", async () => {
    expect(
      discover(
        agents(async () => {
          throw new HarnessError("process-exit", "Exited.");
        }),
      ),
    ).rejects.toThrow("Exited.");
  });

  test("an unauthenticated auth/status reports sign-in even though model options load", async () => {
    const catalog = await discover(
      agents(
        async () => modelOptions,
        async () => ({ state: "unauthenticated" }),
      ),
    );
    expect(catalog).toEqual({ status: "sign-in", models: [], auth: signInMethods });
  });

  test("an authenticated auth/status reports ready with the models", async () => {
    const catalog = await discover(
      agents(
        async () => modelOptions,
        async () => ({ state: "authenticated" }),
      ),
    );
    expect(catalog).toEqual({
      status: "ready",
      models: [{ id: "sonnet", name: "Sonnet", isDefault: true }],
      auth: signInMethods,
    });
  });

  test("authenticated credentials that setup rejects still report sign-in", async () => {
    const catalog = await discover(
      agents(
        async () => {
          throw new HarnessError(acpAuthRequired, "Expired.");
        },
        async () => ({ state: "authenticated" }),
      ),
    );
    expect(catalog.status).toBe("sign-in");
  });

  test("not_required reports ready with no account controls", async () => {
    const catalog = await discover(
      agents(
        async () => modelOptions,
        async () => ({ state: "not_required" }),
      ),
    );
    expect(catalog).toEqual({
      status: "ready",
      models: [{ id: "sonnet", name: "Sonnet", isDefault: true }],
    });
  });

  test("an unknown or failed auth/status falls back to the setup error", async () => {
    const authRequired = async () => {
      throw new HarnessError(acpAuthRequired, "Sign in first.");
    };
    const unknown = await discover(agents(authRequired, async () => ({ state: "unknown" })));
    const failed = await discover(
      agents(authRequired, async () => {
        throw new HarnessError("invalid-protocol", "Bad answer.");
      }),
    );
    expect(unknown.status).toBe("sign-in");
    expect(failed.status).toBe("sign-in");
  });
});
