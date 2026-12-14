import { meetingRingStates } from "@substrate/contracts/meetings";

import { runNotification } from "../work.ts";
import { Effect, Exit, Scope } from "effect";
import { z } from "zod";

export type IncomingCall = {
  id: string;
  expiresAt: number;
};

/** The ring inbox response, parsed where it arrives. */
export const ringInbox = z.object({
  success: z.literal(true),
  data: z.object({
    rings: z.array(
      z.object({
        id: z.uuid(),
        state: z.enum(meetingRingStates),
        expiresAt: z.iso.datetime(),
      }),
    ),
    serverNow: z.iso.datetime(),
  }),
});

/**
 * The pending ring `ringId` from an inbox response, with its expiry on the local clock: the ring
 * keeps the lifetime it had at the server's `serverNow`, counted from `receivedAt`. A local clock
 * ahead of the server would otherwise drop a 30 s ring at once.
 */
export function incomingCallFromInbox(
  { data: { rings, serverNow } }: z.output<typeof ringInbox>,
  ringId: string,
  receivedAt = Date.now(),
): IncomingCall | null {
  const ring = rings.find((ring) => ring.id === ringId && ring.state === "pending");
  if (!ring) return null;
  return {
    id: ring.id,
    expiresAt: Date.parse(ring.expiresAt) + receivedAt - Date.parse(serverNow),
  };
}

export function createIncomingCallAlert(options: {
  read(
    input: { organizationId: string; ringId: string },
    signal: AbortSignal,
  ): Promise<IncomingCall | null>;
  show(call: IncomingCall): () => void;
  onClear?(): void;
  now?: () => number;
}) {
  let scope: Scope.Closeable | undefined;
  let call: IncomingCall | null = null;
  let dismiss: (() => void) | undefined;
  const now = options.now ?? Date.now;
  function clear() {
    const previous = scope;
    scope = undefined;
    if (previous) Effect.runFork(Scope.close(previous, Exit.void));
    options.onClear?.();
    call = null;
    dismiss?.();
    dismiss = undefined;
  }
  return {
    clear,
    notify() {
      if (call && call.expiresAt > now() && !dismiss) dismiss = options.show(call);
    },
    async set(input: { organizationId: string; ringId: string } | null) {
      clear();
      if (!input) return;
      const owner = (scope = Scope.makeUnsafe());
      const next = await runNotification(
        owner,
        Effect.promise((signal) => options.read(input, signal)),
      );
      if (scope !== owner || !next || next.expiresAt <= now()) return;
      call = next;
      Effect.runSync(
        Effect.forkIn(Effect.delay(Effect.sync(clear), next.expiresAt - now()), owner, {
          startImmediately: true,
        }),
      );
      return true;
    },
  };
}
