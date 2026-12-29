import { randomUUID } from "node:crypto";

export class DraftCheckTimeout extends Error {}

const failureMessage = "Renderer could not prepare drafts for the update.";

export function createInstallPreparation(options: {
  send: (request: { id: string }) => void;
  timeoutMs?: number;
}) {
  let pending: (ReturnType<typeof Promise.withResolvers<void>> & { id: string }) | undefined;
  function cancel() {
    pending?.reject(new Error(failureMessage));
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
      const id = randomUUID();
      const result = { id, ...Promise.withResolvers<void>() };
      pending = result;
      const timer = setTimeout(
        () => result.reject(new DraftCheckTimeout(failureMessage)),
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
