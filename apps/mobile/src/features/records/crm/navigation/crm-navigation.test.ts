import { crmSection, interactionView } from "./crm-navigation";
import { expect, test } from "bun:test";

test("unknown CRM sections and interaction views fall back to the first view", () => {
  expect(crmSection("reports")).toBe("reports");
  expect(crmSection("invalid")).toBe("contacts");
  expect(interactionView("people")).toBe("people");
  expect(interactionView("invalid")).toBe("timeline");
});
