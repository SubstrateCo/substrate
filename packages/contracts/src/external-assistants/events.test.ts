import { signalEndedReasons, signalNextStep } from "./events.ts";
import { expect, test } from "bun:test";

test("every ended signal URL tells the assistant a distinct next step", () => {
  const steps = signalEndedReasons.map(signalNextStep);
  expect(new Set(steps).size).toBe(signalEndedReasons.length);
  expect(signalNextStep("credential_replaced")).toContain("configure_receiving");
  expect(signalNextStep("url_replaced")).toContain("configure_receiving");
  expect(signalNextStep("assistant_removed")).not.toContain("configure_receiving");
});
