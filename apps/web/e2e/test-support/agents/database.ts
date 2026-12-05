import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

/**
 * Seeds agent work in the E2E database. `clone` adds `count` older copies of a finished turn to
 * its agent's history. `fire` then runs these routines now through the server's scheduler step, as
 * its timer would at their due time.
 */
export async function seedAgentWork(seed: {
  clone?: { turnId: string; count: number }[];
  fire?: string[];
}) {
  await promisify(execFile)(
    "bun",
    [fileURLToPath(new URL("./seed-agent-work-script.ts", import.meta.url)), JSON.stringify(seed)],
    { env: { ...process.env, NODE_ENV: "test" }, timeout: 30_000 },
  );
}
