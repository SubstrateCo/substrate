import type {
  HarnessInspection,
  HarnessKind,
  HarnessModelCatalog,
} from "@substrate/contracts/harness-runtime";

import { harnessOptions, harnessSetupState } from "./harness-meta";

/** Whether an agent on this harness can run on this desktop, and if not, what blocks it. */
export type HarnessReadiness =
  | "desktop-required"
  | "checking"
  | "ready"
  | "sign-in"
  | "install"
  | "update-required"
  | "missing"
  | "error";

export function harnessReadiness({
  desktop,
  inspection,
  catalog,
  error,
}: {
  desktop: boolean;
  inspection: HarnessInspection | undefined;
  catalog: HarnessModelCatalog | undefined;
  /** The status check or the catalog read failed. */
  error: boolean;
}): HarnessReadiness {
  if (!desktop) return "desktop-required";
  if (inspection) {
    const setup = harnessSetupState(inspection).kind;
    if (setup !== "available") return setup;
    // Only the catalog read tells whether the account is signed in.
    if (catalog?.status === "sign-in") return "sign-in";
    if (catalog?.status === "unavailable") return "missing";
    if (catalog?.status === "ready") return "ready";
  }
  return error ? "error" : "checking";
}

/**
 * The harness a new agent starts on: the first ready one. Undefined while a check runs and none
 * is ready yet, so the choice does not jump when a slower harness turns out to be ready.
 */
export function defaultHarness(
  readiness: Record<HarnessKind, HarnessReadiness>,
): HarnessKind | undefined {
  const order = harnessOptions.map((option) => option.value);
  const ready = order.find((harness) => readiness[harness] === "ready");
  if (ready) return ready;
  if (order.some((harness) => readiness[harness] === "checking")) return undefined;
  const installed = order.find(
    (harness) => readiness[harness] === "sign-in" || readiness[harness] === "update-required",
  );
  return installed ?? order[0];
}

/**
 * The owner moves on from the runtime only when its agent can run here. Away from the desktop the
 * check cannot run, so setup waits for the home desktop.
 */
export const canUseHarness = (readiness: HarnessReadiness) =>
  readiness === "ready" || readiness === "desktop-required";
