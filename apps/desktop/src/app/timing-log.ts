import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Past this size the log drops its older half. */
const maxBytes = 256 * 1024;

type TimingFields = Record<string, string | number | boolean | null>;

/**
 * Appends one JSON line per launch, quit, shutdown and update step, so slow restarts and updates
 * can be measured on a real install. The log is diagnostic: a failed write never reaches the app.
 */
export function createTimingLog(path: string, now = () => Date.now()) {
  return (event: string, fields: TimingFields = {}) => {
    try {
      // A first launch writes before Electron creates the profile folder.
      mkdirSync(dirname(path), { recursive: true });
      if ((statSync(path, { throwIfNoEntry: false })?.size ?? 0) > maxBytes) {
        const lines = readFileSync(path, "utf8").split("\n");
        writeFileSync(path, lines.slice(Math.floor(lines.length / 2)).join("\n"));
      }
      appendFileSync(
        path,
        `${JSON.stringify({ at: new Date(now()).toISOString(), event, ...fields })}\n`,
      );
    } catch (error) {
      console.warn("Could not write the timing log.", error);
    }
  };
}

export type TimingLog = ReturnType<typeof createTimingLog>;
