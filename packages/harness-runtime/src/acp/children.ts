import { HarnessError } from "../errors.ts";
import type { AcpClientRequest, AcpDriverHandlers } from "./driver.ts";
import { Effect } from "effect";

interface ChildOwner {
  root: string;
  parent: string;
}

interface ChildTurn {
  abort: AbortController;
  children: Set<string>;
}

/** Ownership comes only from subagent_update on an open root or an announced parent. */
export class SessionChildren {
  private readonly roots = new Set<string>();
  private readonly owners = new Map<string, ChildOwner>();
  private readonly turns = new Map<string, ChildTurn>();

  open(sessionId: string) {
    if (this.owners.has(sessionId))
      throw new HarnessError("invalid-protocol", "A child cannot also be a root session.");
    this.roots.add(sessionId);
  }

  isRoot(sessionId: string) {
    return this.roots.has(sessionId);
  }

  ownedRoot(sessionId: string) {
    if (this.roots.has(sessionId)) return sessionId;
    const owner = this.owners.get(sessionId);
    if (owner && this.roots.has(owner.root)) return owner.root;
  }

  root(sessionId: string | undefined) {
    if (sessionId === undefined) return;
    if (this.turns.has(sessionId)) return sessionId;
    const owner = this.owners.get(sessionId);
    if (owner && this.turns.get(owner.root)?.children.has(sessionId)) return owner.root;
  }

  associate(parent: string, child: string) {
    const root = this.ownedRoot(parent);
    if (!root || child === parent || this.roots.has(child)) return;
    if (parent !== root && this.turns.has(root) && !this.root(parent)) return;
    const owner = this.owners.get(child);
    // Association patches cannot transfer ownership or change the immediate parent.
    if (owner && (owner.root !== root || owner.parent !== parent)) return;
    this.owners.set(child, { root, parent });
    this.turns.get(root)?.children.add(child);
    return root;
  }

  isNested(sessionId: string) {
    const owner = this.owners.get(sessionId);
    return owner !== undefined && owner.parent !== owner.root;
  }

  run<A, R>(sessionId: string, effect: Effect.Effect<A, HarnessError, R>) {
    return Effect.suspend(() => {
      if (!this.roots.has(sessionId))
        return Effect.fail(new HarnessError("invalid-protocol", "The ACP session is not open."));
      if (this.turns.has(sessionId))
        return Effect.fail(new HarnessError("turn-active", "A turn is already running."));
      const turn: ChildTurn = { abort: new AbortController(), children: new Set() };
      this.turns.set(sessionId, turn);
      return effect.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (this.turns.get(sessionId) === turn) this.turns.delete(sessionId);
            turn.abort.abort();
          }),
        ),
      );
    });
  }

  async request<R>(
    request: AcpClientRequest<R>,
    signal: AbortSignal,
    handlers: AcpDriverHandlers,
  ): Promise<R> {
    if (signal.aborted) return request.cancelled();
    const root = this.root(request.sessionId);
    const turn = root ? this.turns.get(root) : undefined;
    if (!root || !turn) return request.deny();
    const requestSignal = AbortSignal.any([signal, turn.abort.signal]);
    const response = await handlers.request({ ...request, sessionId: root }, requestSignal);
    return this.turns.get(root) === turn && !requestSignal.aborted ? response : request.cancelled();
  }

  drop(sessionId: string) {
    this.turns.get(sessionId)?.abort.abort();
    this.turns.delete(sessionId);
    this.roots.delete(sessionId);
    for (const [child, owner] of this.owners)
      if (owner.root === sessionId) this.owners.delete(child);
  }

  clear() {
    for (const root of this.roots) this.drop(root);
  }
}
