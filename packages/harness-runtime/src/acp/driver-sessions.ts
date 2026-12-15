import { SessionCancellation } from "./cancellation.ts";
import { SessionChildren } from "./children.ts";
import type { AcpDriverHandlers, AcpSessionSetup } from "./driver.ts";
import { ChildProgress } from "./events.ts";
import type { NewSessionRequest } from "@agentclientprotocol/sdk/unstable";

export const bounded = (signal: AbortSignal) => ({
  cancellationSignal: signal,
  stopWaitingOnCancel: true,
});

export function sessionParameters({ cwd, additionalDirectories, systemPrompt }: AcpSessionSetup) {
  const params: Pick<NewSessionRequest, "cwd" | "additionalDirectories" | "systemPrompt"> = { cwd };
  if (additionalDirectories?.length) params.additionalDirectories = additionalDirectories;
  if (systemPrompt)
    params.systemPrompt = { mode: "append", content: [{ type: "text", text: systemPrompt }] };
  return params;
}

/** Route setup notifications only after the agent confirms the root session ID. */
export abstract class DriverSessions<Update> {
  readonly associations = new SessionChildren();
  readonly cancellation;
  protected readonly progress = new ChildProgress();
  private readonly early = new Map<string, Update[]>();
  private opening = 0;

  constructor(protected readonly handlers: AcpDriverHandlers) {
    this.cancellation = new SessionCancellation(this.associations, (target) =>
      handlers.diagnostic?.("acp.cancel.failed", { level: "warn", ...target }),
    );
  }

  abstract update(sessionId: string, update: Update): void;

  protected buffer(sessionId: string, update: Update) {
    if (!this.opening) return;
    const early = this.early.get(sessionId) ?? [];
    early.push(update);
    this.early.set(sessionId, early);
  }

  async create<T extends { sessionId: string }>(send: () => Promise<T>) {
    this.opening++;
    try {
      const created = await send();
      this.associations.open(created.sessionId);
      this.handlers.opened?.(created.sessionId);
      const early = this.early.get(created.sessionId) ?? [];
      this.early.delete(created.sessionId);
      for (const update of early) this.update(created.sessionId, update);
      return created;
    } finally {
      if (--this.opening === 0) this.early.clear();
    }
  }
}
