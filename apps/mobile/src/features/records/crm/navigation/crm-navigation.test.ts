import { interactionView } from "./crm-navigation";
import { expect, test } from "bun:test";

test("unknown interaction views fall back to the dashboard, as on the web", () => {
  expect(interactionView("people")).toBe("people");
  expect(interactionView("invalid")).toBe("dashboard");
});
