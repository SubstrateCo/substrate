import type { ToolProgress } from "@substrate/contracts/harness-runtime";

import type { EventScope } from "./types.ts";
import { isAbsolute, resolve } from "node:path";
import { z } from "zod";

export interface ExecutionMatch {
  itemId: string;
  matched: boolean;
  status?: ToolProgress;
}

/** Opt-in, in-memory matching only. Observations never contain command input or paths. */
export interface ExecutionProbe {
  command: readonly string[];
  cwd: string;
  observe(match: ExecutionMatch, scope: EventScope): void;
}

export const executionInput = z.object({
  command: z.union([
    z
      .string()
      .min(1)
      .transform((command) => command.trim().split(/[ \t]+/)),
    z.array(z.string()).min(1),
  ]),
  cwd: z.string().min(1).optional(),
  workdir: z.string().min(1).optional(),
  working_directory: z.string().min(1).optional(),
});

export function matchesExecution(
  input: z.output<typeof executionInput>,
  probe: Pick<ExecutionProbe, "command" | "cwd">,
): boolean {
  const directories = [input.cwd, input.workdir, input.working_directory].filter(
    (value) => value !== undefined,
  );
  const cwd = directories[0];
  if (!cwd || !isAbsolute(cwd) || directories.some((value) => value !== cwd)) return false;
  if (resolve(cwd) !== resolve(probe.cwd)) return false;
  return (
    input.command.length === probe.command.length &&
    input.command.every((value, index) => value === probe.command[index])
  );
}
