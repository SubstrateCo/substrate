import { HarnessError } from "../../errors.ts";
import { launch, stopProcess } from "../../process/process.ts";
import { homedir } from "node:os";
import { z } from "zod";

const credentialDocument = z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]);

/** Read a CLI credential export in memory. Never log its output or copy its database. */
export async function exportCredentials(command: string, args: string[]): Promise<string> {
  const child = launch(command, args, homedir());
  let output = "";
  child.stderr.resume();
  child.stdin.on("error", () => {});
  child.stdin.end();
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => finish(), 30_000);
    function finish(value?: string) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void stopProcess(child).then(
        () =>
          value === undefined
            ? reject(
                new HarnessError(
                  "native-auth-required",
                  "Cannot read the native CLI credentials. Sign in with the CLI and try again.",
                ),
              )
            : resolve(value),
        reject,
      );
    }
    child.on("error", () => finish());
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (output.length > 2 * 1024 * 1024) {
        finish();
        return;
      }
      try {
        if (credentialDocument.safeParse(JSON.parse(output)).success) finish(output);
      } catch {
        // A credential document can span pipe reads.
      }
    });
    child.on("exit", () => {
      if (!settled) finish();
    });
  });
}
