import type {
  FakeAgentRecord,
  FakeAgentScript,
  FakeRecordChanged,
  FakeStep,
} from "./fake-agent.ts";

interface FakeAuthClient {
  request(
    method: "elicitation/create",
    params: NonNullable<FakeAgentScript["authUrl"]> & {
      mode: "url";
      requestId: string | number | null;
    },
    options: { cancellationSignal: AbortSignal },
  ): Promise<FakeAgentRecord["elicitations"][number]>;
  notify(method: "elicitation/complete", params: { elicitationId: string }): Promise<void>;
  notify(
    method: "auth/status_update",
    params: { state: string; accounts: FakeAgentScript["authAccounts"] },
  ): Promise<void>;
}

export function fakeAuth(
  script: FakeAgentScript,
  record: FakeAgentRecord,
  changed: FakeRecordChanged,
  authRequired: () => Error,
) {
  let authed = !script.requireAuth;
  return {
    require: () => {
      if (!authed) throw authRequired();
    },
    login: async (
      client: FakeAuthClient,
      requestId: string | number | null,
      signal: AbortSignal,
    ) => {
      if (script.authUrl) {
        const answer = await client.request(
          "elicitation/create",
          { mode: "url", requestId, ...script.authUrl },
          { cancellationSignal: signal },
        );
        record.elicitations.push(answer);
        changed();
        if (answer.action !== "accept") throw authRequired();
        await client.notify("elicitation/complete", {
          elicitationId: script.authUrl.elicitationId,
        });
      }
      authed = true;
      if (script.authAccounts)
        await client.notify("auth/status_update", {
          state: "authenticated",
          accounts: script.authAccounts,
        });
      return {};
    },
    logout: () => {
      authed = !script.requireAuth;
      return {};
    },
    status: () => ({
      state: script.authState ?? (authed ? "authenticated" : "unauthenticated"),
      accounts: script.authAccounts,
    }),
  };
}

/** Writers that add to a fake agent's record and wake the tests waiting on it. */
export function fakeRecorder(record: FakeAgentRecord, changed: FakeRecordChanged) {
  return {
    log: <Params extends object>(method: string, params: Params) => {
      record.calls.push({ method, params });
      changed();
    },
    wait: (step: FakeAgentRecord["waits"][number]) => {
      record.waits.push(step);
      changed();
    },
  };
}

export function promptText(prompt: { type: string; text?: string }[]) {
  return prompt.map((block) => (block.type === "text" ? (block.text ?? "") : "")).join("");
}

export function fakeSteps(script: FakeAgentScript, text: string): FakeStep[] {
  return text === "/compact" && script.commands?.includes("compact") && !script.turns?.[text]
    ? [{ compaction: "in_progress" }, { compaction: "completed" }]
    : (script.turns?.[text] ?? script.defaultTurn ?? [{ text: "ok" }]);
}

export function fakeAcpServers<S>(
  isAcp: (server: S) => server is S & { name: string; serverId: string },
) {
  const servers = new Map<string, Map<string, string>>();
  return {
    declare(sessionId: string, list: readonly S[] | undefined) {
      servers.set(
        sessionId,
        new Map(
          (list ?? []).flatMap((server) =>
            isAcp(server) ? [[server.name, server.serverId] as const] : [],
          ),
        ),
      );
    },
    resolve(sessionId: string, name: string) {
      return servers.get(sessionId)?.get(name) ?? name;
    },
  };
}

export function updateSelectOption<T extends { type: string }>(
  options: T[],
  matches: (option: T) => boolean,
  currentValue: string,
): T[] {
  return options.map((option) =>
    option.type === "select" && matches(option) ? { ...option, currentValue } : option,
  );
}

export function fakeNewSession<Config>(
  script: FakeAgentScript,
  log: ReturnType<typeof fakeRecorder>["log"],
  requireAuth: () => void,
  configure: (value: Config) => void,
) {
  let sessions = 0;
  return <Params extends { configOptions?: Config[] }>(params: Params) => {
    log("session/new", params);
    requireAuth();
    if (!script.ignoreConfigChanges)
      for (const value of params.configOptions ?? []) configure(value);
    return `fake-session-${++sessions}`;
  };
}
