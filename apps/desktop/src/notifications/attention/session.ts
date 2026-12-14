import { runNotification } from "../work.ts";
import { Effect, Exit, Scope } from "effect";

type Identity = { userId: string; verified: boolean };

export function createAttentionSession({
  apply,
  token,
  readIdentity,
}: {
  apply: (count: number) => void;
  token: () => string;
  readIdentity: (signal: AbortSignal) => Promise<Identity | null>;
}) {
  let pending: Scope.Closeable | undefined;
  let suspended = false;
  function cancel() {
    if (pending) Effect.runFork(Scope.close(pending, Exit.void));
    pending = undefined;
  }
  const clear = () => {
    cancel();
    apply(0);
  };
  return {
    clear,
    suspend() {
      suspended = true;
      clear();
    },
    resume() {
      suspended = false;
    },
    async set({ userId, count }: { userId: string; count: number }) {
      if (suspended) return;
      cancel();
      pending = Scope.makeUnsafe();
      const cookie = token();
      await runNotification(
        pending,
        Effect.gen(function* () {
          const identity = yield* Effect.promise(readIdentity);
          if (cookie === token() && identity?.verified && identity.userId === userId) apply(count);
        }),
      );
    },
  };
}
