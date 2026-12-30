import type { HarnessError } from "../errors.ts";
import { NativeLifecycleError } from "../native.ts";
import { SessionCancellation } from "./cancellation.ts";
import { SessionChildren } from "./children.ts";
import type { AcpDiagnosticLog } from "./connection/diagnostics.ts";
import type { AcpDriverHandlers, AcpPromptResult, AcpSessionSetup } from "./driver.ts";
import { ChildProgress } from "./events.ts";
import { requestError } from "./requests/request-errors.ts";
import type { NewSessionRequest } from "@agentclientprotocol/sdk/unstable";
import { Effect } from "effect";

export const bounded = (signal: AbortSignal) => ({
  cancellationSignal: signal,
  stopWaitingOnCancel: true,
});

export function capabilitiesWithUrl<T extends { elicitation?: object | null }>(
  capabilities: T,
  handlers: AcpDriverHandlers,
): T {
  return handlers.urlRequest
    ? { ...capabilities, elicitation: { ...capabilities.elicitation, url: {} } }
    : capabilities;
}

export function sessionParameters({ cwd, additionalDirectories, systemPrompt }: AcpSessionSetup) {
  const params: Pick<NewSessionRequest, "cwd" | "additionalDirectories" | "systemPrompt"> = { cwd };
  if (additionalDirectories?.length) params.additionalDirectories = additionalDirectories;
  if (systemPrompt)
    params.systemPrompt = { mode: "append", content: [{ type: "text", text: systemPrompt }] };
  return params;
}

/** Route setup notifications only after the agent confirms the root session ID. */
export abstract class DriverSessions<
  Update,
  Entry extends { turns: { fail(error: Error): void } },
> {
  protected readonly entries = new Map<string, Entry>();
  readonly associations = new SessionChildren();
  readonly cancellation;
  protected readonly progress = new ChildProgress();
  private early: { sessionId: string; update: Update; association: boolean }[] = [];
  private opening = 0;

  constructor(protected readonly handlers: AcpDriverHandlers) {
    this.cancellation = new SessionCancellation(this.associations, (target) =>
      handlers.diagnostic?.("acp.cancel.failed", { level: "warn", ...target }),
    );
  }

  abstract update(sessionId: string, update: Update): void;
  protected abstract makeEntry(log: AcpDiagnosticLog): Entry;

  get(sessionId: string) {
    let entry = this.entries.get(sessionId);
    if (!entry) {
      entry = this.makeEntry((event, fields) =>
        this.handlers.diagnostic?.(event, { ...fields, nativeSessionId: sessionId }),
      );
      this.entries.set(sessionId, entry);
    }
    return entry;
  }

  drop(sessionId: string, error: Error) {
    this.cancellation.drop(sessionId);
    this.associations.drop(sessionId);
    this.entries.get(sessionId)?.turns.fail(error);
    this.entries.delete(sessionId);
  }

  failAll(error: Error) {
    this.cancellation.clear();
    this.associations.clear();
    for (const entry of this.entries.values()) entry.turns.fail(error);
    this.entries.clear();
  }

  run(
    sessionId: string,
    closed: AbortSignal,
    prompt: (entry: Entry) => Effect.Effect<AcpPromptResult, HarnessError>,
  ) {
    return this.associations
      .run(
        sessionId,
        Effect.suspend(() => {
          this.cancellation.start(sessionId);
          return prompt(this.get(sessionId));
        }),
      )
      .pipe(
        Effect.mapError(
          (error) => new NativeLifecycleError({ cause: requestError(error, undefined, closed) }),
        ),
      );
  }

  protected buffer(sessionId: string, update: Update, association = false) {
    if (!this.opening) return;
    this.early.push({ sessionId, update, association });
  }

  protected associate(parent: string, child: string, update: Update) {
    if (!this.associations.ownedRoot(parent)) {
      this.buffer(parent, update, true);
      return;
    }
    return this.associations.associate(parent, child);
  }

  async create<T extends { sessionId: string }>(send: () => Promise<T>) {
    this.opening++;
    try {
      const created = await send();
      this.associations.open(created.sessionId);
      this.handlers.opened?.(created.sessionId);
      const early = this.early;
      this.early = [];
      for (const entry of early) {
        // Only announcements follow confirmed ownership. Never replay child content.
        if (
          entry.sessionId === created.sessionId ||
          (entry.association && this.associations.ownedRoot(entry.sessionId) === created.sessionId)
        )
          this.update(entry.sessionId, entry.update);
        else this.early.push(entry);
      }
      return created;
    } finally {
      if (--this.opening === 0) this.early = [];
    }
  }
}
