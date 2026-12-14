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

/** Status of an install, update or sign-in command. running until the command finishes. */
const harnessRunStatuses = ["running", "succeeded", "failed", "cancelled"] as const;
export type HarnessRunStatus = (typeof harnessRunStatuses)[number];
/**
 * A command's output since cursor, without ANSI escapes. cursor is the position to read from
 * next; text before the retained window is dropped.
 */
export const harnessRunProgress = {
  status: z.enum(harnessRunStatuses),
  output: z.string().max(200_000),
  cursor: z.number().int().min(0),
};

/** An install or update of a harness CLI. */
export const harnessInstallStateSchema = z.object({
  jobId: z.uuid(),
  harness: z.enum(harnessKinds),
  action: z.enum(harnessInstallActions),
  ...harnessRunProgress,
  /** More retained output remains after this cursor, even if the command has ended. */
  hasMore: z.boolean(),
  /** Earlier output was dropped from the bounded native log. */
  outputTruncated: z.boolean(),
  /** The detected version after verification, including an unchanged or outdated result. */
  version: z.string().optional(),
  /** Why a finished job failed. */
  error: z.string().max(2000).optional(),
});
export type HarnessInstallState = z.infer<typeof harnessInstallStateSchema>;
