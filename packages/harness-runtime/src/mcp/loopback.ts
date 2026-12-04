import type { Server } from "node:http";
import { z } from "zod";

const tcpAddress = z.object({ port: z.number() });

/** Starts the server on 127.0.0.1 and returns its port. Port 0 picks a free port. */
export async function listenOnLoopback(server: Server, port: number, failure: string) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  // A TCP listener reports an AddressInfo; a pipe path or a closed server does not.
  const address = tcpAddress.safeParse(server.address());
  if (!address.success) throw new Error(failure);
  return address.data.port;
}

/** Drops open connections and resolves once the server has stopped. */
export async function closeServer(server: Server) {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
