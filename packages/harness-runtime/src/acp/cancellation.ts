import type { HarnessCancellationTarget } from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import type { SessionChildren } from "./children.ts";

interface Entry {
  target: HarnessCancellationTarget;
  cancellable: boolean;
  active: boolean;
  sent: boolean;
}

type SendCancellation = (target: HarnessCancellationTarget, signal: AbortSignal) => Promise<void>;

function key(target: HarnessCancellationTarget) {
  let id: string | null = null;
  if (target.type === "tool_call") id = target.toolCallId;
  else if (target.type === "terminal") id = target.terminalId;
  return JSON.stringify([target.type, target.sessionId, id]);
}

/** Cancellation acceptance is not completion. Only native updates settle work. */
export class SessionCancellation {
  private readonly entries = new Map<string, Entry>();
  private readonly interrupted = new Map<string, SendCancellation>();
  private readonly listed = new Map<string, Set<string>>();

  constructor(
    private readonly associations: SessionChildren,
    private readonly failed: (target: HarnessCancellationTarget) => void,
  ) {}

  update(
    target: HarnessCancellationTarget,
    capabilities: { cancel?: object | null } | null | undefined,
    active?: boolean,
  ) {
    if (!this.associations.ownedRoot(target.sessionId)) return;
    const id = key(target);
    if (active === false && target.type !== "subagent") {
      this.entries.delete(id);
      this.listed.get(target.sessionId)?.delete(id);
      return;
    }
    let entry = this.entries.get(id);
    if (!entry) {
      entry = { target, cancellable: false, active: false, sent: false };
      this.entries.set(id, entry);
    }
    if (capabilities !== undefined) entry.cancellable = capabilities?.cancel != null;
    if (active !== undefined) {
      if (active && !entry.active) entry.sent = false;
      entry.active = active;
    }
    const root = this.associations.ownedRoot(target.sessionId);
    const send = root ? this.interrupted.get(root) : undefined;
    if (root && send && this.isBackground(target)) void this.bestEffort(root, target, send);
  }

  private isBackground(target: HarnessCancellationTarget) {
    return target.type === "subagent" || this.listed.get(target.sessionId)?.has(key(target));
  }

  private available(root: string, target: HarnessCancellationTarget, live: boolean) {
    const entry = this.entries.get(key(target));
    if (!entry || !entry.active || !entry.cancellable) return;
    if (entry.sent || this.associations.ownedRoot(target.sessionId) !== root) return;
    if (live && this.associations.root(target.sessionId) !== root) return;
    if (!this.isBackground(target)) return;
    if (target.type === "subagent") {
      if (this.associations.isRoot(target.sessionId)) return;
    }
    return entry;
  }

  cancellable(root: string) {
    return [...this.entries.values()].flatMap(({ target }) =>
      this.available(root, target, true) ? [{ ...target }] : [],
    );
  }

  /** Selective cancellation never retires the enclosing turn. */
  async cancel(root: string, target: HarnessCancellationTarget, send: SendCancellation) {
    const entry = this.available(root, target, true);
    if (!entry)
      throw new HarnessError("unsupported-capability", "This work cannot currently be cancelled.");
    await this.send(entry, send);
  }

  private async bestEffort(
    root: string,
    target: HarnessCancellationTarget,
    send: SendCancellation,
  ) {
    const entry = this.available(root, target, false);
    if (!entry) return;
    try {
      await this.send(entry, send);
    } catch {
      this.failed(target);
    }
  }

  private async send(entry: Entry, send: SendCancellation) {
    const { target } = entry;
    entry.sent = true;
    const signal = AbortSignal.timeout(runtimeLimits.acp.closeTimeoutMs);
    let aborted: (() => void) | undefined;
    try {
      await Promise.race([
        send(target, signal),
        new Promise<never>((_, reject) => {
          aborted = () => reject(signal.reason);
          signal.addEventListener("abort", aborted, { once: true });
        }),
      ]);
    } catch (error) {
      entry.sent = false;
      throw error;
    } finally {
      if (aborted) signal.removeEventListener("abort", aborted);
    }
  }

  snapshot(sessionId: string, targets: HarnessCancellationTarget[]) {
    if (!this.associations.ownedRoot(sessionId)) return;
    this.listed.set(sessionId, new Set(targets.map(key)));
    for (const target of targets) this.update(target, undefined, true);
  }

  interrupt(root: string, send: SendCancellation) {
    if (!this.associations.isRoot(root)) return Promise.resolve([]);
    this.interrupted.set(root, send);
    return Promise.all(
      [...this.entries.values()].flatMap((entry) =>
        this.isBackground(entry.target) ? [this.bestEffort(root, entry.target, send)] : [],
      ),
    );
  }

  start(root: string) {
    this.interrupted.delete(root);
    for (const entry of this.entries.values()) {
      if (this.associations.ownedRoot(entry.target.sessionId) !== root) continue;
      entry.sent = false;
      entry.active = false;
    }
    for (const sessionId of this.listed.keys())
      if (this.associations.ownedRoot(sessionId) === root) this.listed.delete(sessionId);
  }

  drop(root: string) {
    this.interrupted.delete(root);
    for (const [id, entry] of this.entries)
      if (this.associations.ownedRoot(entry.target.sessionId) === root) this.entries.delete(id);
    for (const sessionId of this.listed.keys())
      if (this.associations.ownedRoot(sessionId) === root) this.listed.delete(sessionId);
  }

  clear() {
    this.entries.clear();
    this.interrupted.clear();
    this.listed.clear();
  }
}
