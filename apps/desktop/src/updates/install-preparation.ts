import { randomUUID } from "node:crypto";

export class DraftCheckTimeout extends Error {}

/** No reply, stale replies, and renderer failure must never authorize an install. */
export function createInstallPreparation(options: {
  send: (request: { id: string }) => void;
  timeoutMs?: number;
}) {
  let pending:
    | {
        id: string;
        resolve: () => void;
        reject: (error: Error) => void;
      }
    | undefined;
  function cancel() {
    pending?.reject(new Error("Renderer could not prepare drafts for the update."));
  }
  return {
    cancel,
    prepared(input: { id: string; ready: boolean }) {
      if (input.id !== pending?.id) return;
      if (input.ready) pending.resolve();
      else cancel();
    },
    async prepare() {
      if (pending) throw new Error("Update preparation is already pending.");
      const result = Promise.withResolvers<void>();
      const id = randomUUID();
      pending = { id, resolve: () => result.resolve(), reject: result.reject };
      const timer = setTimeout(
        () =>
          result.reject(new DraftCheckTimeout("Renderer could not prepare drafts for the update.")),
        options.timeoutMs ?? 30_000,
      );
      try {
        options.send({ id });
        await result.promise;
      } finally {
        clearTimeout(timer);
        pending = undefined;
      }
    },
  };
}
