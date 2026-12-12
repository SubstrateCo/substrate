import { NativeLifecycleError, runLifecycle } from "../native.ts";
import { Effect } from "effect";
import type { Server } from "node:http";
import { z } from "zod";

const tcpAddress = z.object({ port: z.number() });

/** Starts the server on 127.0.0.1 and returns its port. Port 0 picks a free port. */
export const listen = Effect.fnUntraced(function* (server: Server, port: number, failure: string) {
  yield* Effect.callback<void, Error>((resume) => {
    const reject = (error: Error) => resume(Effect.fail(error));
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resume(Effect.void);
    });
  }).pipe(Effect.mapError((cause) => new NativeLifecycleError({ cause })));
  // A TCP listener reports an AddressInfo; a pipe path or a closed server does not.
  const address = tcpAddress.safeParse(server.address());
  if (!address.success) throw new Error(failure);
  return address.data.port;
});

/** Drops open connections and resolves once the server has stopped. */
export const shutdown = Effect.fnUntraced(function* (server: Server) {
  server.closeAllConnections();
  yield* Effect.callback<void, Error>((resume) => {
    server.close((error) => resume(error ? Effect.fail(error) : Effect.void));
  }).pipe(Effect.mapError((cause) => new NativeLifecycleError({ cause })));
});

export function listenOnLoopback(...args: Parameters<typeof listen>) {
  return runLifecycle(listen(...args));
}
export function closeServer(server: Server) {
  return runLifecycle(shutdown(server));
}
