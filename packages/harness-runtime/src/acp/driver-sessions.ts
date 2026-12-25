import { SessionCancellation } from "./cancellation.ts";
import { SessionChildren } from "./children.ts";
import type { AcpDriverHandlers, AcpSessionSetup } from "./driver.ts";
import { ChildProgress } from "./events.ts";
import type { NewSessionRequest } from "@agentclientprotocol/sdk/unstable";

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
export abstract class DriverSessions<Update> {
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
