import type { CompatibilityPolicy } from "@substrate/contracts/compatibility";

import type { createCompatibilityController } from "./controller";

export class CompatibilityRequiredError extends Error {
  constructor() {
    super("Server compatibility must be confirmed before loading the workspace");
  }
}

export function createCompatibilityLoader(
  controller: Pick<ReturnType<typeof createCompatibilityController>, "check" | "getSnapshot">,
) {
  let policy: CompatibilityPolicy | undefined;
  return async () => {
    // Once open, runtime blocks use the overlay without replacing routes or their drafts.
    if (!policy) {
      if (controller.getSnapshot().status !== "compatible") await controller.check();
      const state = controller.getSnapshot();
      if (state.status !== "compatible") throw new CompatibilityRequiredError();
      policy = state.policy;
    }
    return { compatibilityPolicy: policy };
  };
}
