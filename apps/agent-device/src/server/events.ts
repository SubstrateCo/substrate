import { deviceEvent, type DeviceEvent } from "@substrate/contracts/device-api";

import type { ClientSession } from "./sessions.ts";
import { Effect, PubSub, Scope, Exit } from "effect";

export function createDeviceEvents() {
  const bus = Effect.runSync(PubSub.dropping<DeviceEvent>(256));
  const clients = new Set<AbortController>();
  return {
    publish(event: DeviceEvent) {
      const accepted = Effect.runSync(PubSub.publish(bus, deviceEvent.parse(event)));
      if (!accepted) for (const client of clients) client.abort();
    },
    stream(session: ClientSession, request: AbortSignal) {
      const scope = Scope.makeUnsafe();
      const subscription = Effect.runSync(PubSub.subscribe(bus).pipe(Scope.provide(scope)));
      const abort = new AbortController();
      clients.add(abort);
      const signal = AbortSignal.any([abort.signal, session.abort.signal, request]);
      const encoder = new TextEncoder();
      let finish: (closeStream?: boolean) => void = () => {};
      const onAbort = () => finish();
      return new ReadableStream<Uint8Array>({
        start(controller) {
          let closed = false;
          finish = (closeStream = true) => {
            if (closed) return;
            closed = true;
            signal.removeEventListener("abort", onAbort);
            clients.delete(abort);
            if (closeStream) controller.close();
            Effect.runFork(Scope.close(scope, Exit.void));
          };
          signal.addEventListener("abort", onAbort, { once: true });
          if (signal.aborted) {
            finish();
            return;
          }
          controller.enqueue(encoder.encode(": connected\n\n"));
          Effect.runFork(
            Effect.forever(
              Effect.gen(function* () {
                const event = yield* PubSub.take(subscription);
                if ((controller.desiredSize ?? 0) < -256) {
                  finish();
                  return;
                }
                if (session.organizationIds.includes(event.organizationId) && !closed)
                  controller.enqueue(
                    encoder.encode(
                      `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
                    ),
                  );
              }),
            ).pipe(Effect.forkIn(scope)),
          );
        },
        cancel() {
          finish(false);
        },
      });
    },
    close() {
      for (const client of clients) client.abort();
      Effect.runSync(PubSub.shutdown(bus));
    },
  };
}
export type DeviceEvents = ReturnType<typeof createDeviceEvents>;
