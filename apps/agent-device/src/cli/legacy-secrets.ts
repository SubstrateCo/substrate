import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { z } from "zod";

const response = z.object({ plaintext: z.string().max(1024 * 1024) });

/** Only the verified Electron parent can open safeStorage values. No secrets go to logs. */
export function legacySecretExchange(
  input: Readable = process.stdin,
  output: Writable = process.stdout,
) {
  const lines = createInterface({ input, crlfDelay: Infinity });
  const replies = lines[Symbol.asyncIterator]();
  return {
    decrypt: async (ciphertext: string) => {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        output.write(JSON.stringify({ decrypt: ciphertext }) + "\n");
        const reply = await Promise.race([
          replies.next(),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error("Legacy decryption timed out.")), 30_000);
          }),
        ]);
        if (reply.done || reply.value.length > 2 * 1024 * 1024)
          throw new Error("Missing legacy decryption reply.");
        return response.parse(JSON.parse(reply.value)).plaintext;
      } catch {
        throw new Error("Legacy secret decryption failed.");
      } finally {
        clearTimeout(timeout);
      }
    },
    close: () => lines.close(),
  };
}
