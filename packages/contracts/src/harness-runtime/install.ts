import { harnessKinds } from "./kinds.ts";
import { z } from "zod";

/** Why a harness CLI cannot run here. */
export const harnessMissingCodes = [
  "not-installed",
  /** On Windows, only an npm launcher script was found, without its native exe. */
  "launcher-script",
  "below-minimum",
  "broken",
  "adapter-missing",
] as const;
export type HarnessMissingCode = (typeof harnessMissingCodes)[number];

/** Substrate only runs a CLI's own update. The owner installs a missing CLI from its docs. */
export const harnessInstallActions = ["update"] as const;
export type HarnessInstallAction = (typeof harnessInstallActions)[number];

export const harnessInstallStatuses = ["running", "succeeded", "failed", "cancelled"] as const;
export type HarnessInstallStatus = (typeof harnessInstallStatuses)[number];

/**
 * Output of an install or update since cursor, without ANSI escapes. cursor is the position to
 * read from next; text before the retained window is dropped.
 */
export const harnessInstallStateSchema = z.object({
  jobId: z.uuid(),
  harness: z.enum(harnessKinds),
  action: z.enum(harnessInstallActions),
  status: z.enum(harnessInstallStatuses),
  output: z.string().max(200_000),
  cursor: z.number().int().min(0),
  /** The detected version after a successful job. */
  version: z.string().optional(),
  /** Why a finished job failed. */
  error: z.string().max(2000).optional(),
});
export type HarnessInstallState = z.infer<typeof harnessInstallStateSchema>;
