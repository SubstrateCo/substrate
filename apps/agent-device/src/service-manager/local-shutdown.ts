import { StorageError } from "../errors.ts";
import type { ServiceConfiguration } from "./templates.ts";
import { Effect, Schedule } from "effect";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/** Scheduled Task termination is not a signal on Windows. Drain the owned service first. */
export async function stopLocalService(config: ServiceConfiguration) {
  if (!config.localBootstrapFile) return;
  const runtime = await readFile(join(config.dataDir, "runtime.json"), "utf8").catch((error) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  });
  if (!runtime) return;
  const { url } = z.object({ url: z.url() }).parse(JSON.parse(runtime));
  const endpoint = new URL(url);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname);
  if (!loopback || endpoint.protocol !== "http:" || endpoint.origin !== url)
    throw new Error("Local service control requires a loopback origin.");
  const token = (await readFile(config.localBootstrapFile, "utf8")).trim();
  const response = await fetch(`${url}/v1/local/shutdown`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(3000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (!response.ok) throw new Error("Could not shut down the local service.");
  await Effect.runPromise(
    Effect.tryPromise({
      try: async () => {
        const locked = await stat(join(config.dataDir, "daemon.lock")).then(
          () => true,
          (error) => {
            if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
            throw error;
          },
        );
        if (locked) throw new StorageError({ cause: "Local service is still stopping." });
      },
      catch: (cause) => new StorageError({ cause }),
    }).pipe(
      Effect.retry(
        Schedule.recurs(50).pipe(Schedule.addDelay(() => Effect.succeed("100 millis" as const))),
      ),
    ),
  );
}
