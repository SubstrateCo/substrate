import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Past this size the log drops its older half. */
const maxBytes = 256 * 1024;

type DiagnosticFields = Record<string, string | number | boolean | null>;

/**
 * Bounded JSON-line diagnostics. A failed write never reaches the app.
 */
export function createDiagnosticLog(path: string, now = () => Date.now()) {
  return (event: string, fields: DiagnosticFields = {}) => {
    try {
      // A first launch writes before Electron creates the profile folder.
      const file = statSync(path, { throwIfNoEntry: false });
      if (!file) mkdirSync(dirname(path), { recursive: true });
      else if (file.size > maxBytes) {
        const lines = readFileSync(path, "utf8").split("\n");
        writeFileSync(path, lines.slice(Math.floor(lines.length / 2)).join("\n"));
      }
      appendFileSync(
        path,
        `${JSON.stringify({ at: new Date(now()).toISOString(), event, ...fields })}\n`,
      );
    } catch (error) {
      console.warn("Could not write the diagnostic log.", error);
    }
  };
}

export type DiagnosticLog = ReturnType<typeof createDiagnosticLog>;
