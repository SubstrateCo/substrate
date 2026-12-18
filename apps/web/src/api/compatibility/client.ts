import { createCompatibilityController } from "./controller";
import { readDesktopPolicy, reportDesktopIncompatibility } from "./native";
import { compatibilityBridge } from "@/lib/desktop/bridges";

// Keep bootstrap outside the business transport: it must work while that transport is blocked.
const native = typeof window === "undefined" ? undefined : compatibilityBridge();
const report = (policy: Parameters<typeof reportDesktopIncompatibility>[1]) => {
  if (native) void reportDesktopIncompatibility(native, policy).catch(() => {});
};
const controller = createCompatibilityController((input, init) => fetch(input, init), {
  readPolicy: native
    ? (explicit, initial) => readDesktopPolicy(native, explicit, initial)
    : undefined,
  onIncompatible: report,
});
export const compatibility = {
  ...controller,
  block: (policy: Parameters<typeof controller.block>[0]) => {
    controller.block(policy);
    report(policy);
  },
  acceptNativeBlock: controller.block,
};
