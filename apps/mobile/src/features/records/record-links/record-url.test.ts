import { mobileRouteFromUrl } from "../../../lib/record-links";
import { calendarRecordURL, recordURL } from "./record-url";
import { expect, test } from "bun:test";

const web = "https://workspace.example";

test("shared record links use the web's fields and round-trip to the same scoped mobile record", () => {
  for (const [kind, route] of [
    ["company", "/contacts/record/company/record-one"],
    ["contact", "/contacts/record/contact/record-one"],
    ["deal", "/crm/record/deal/record-one"],
    ["interaction", "/interactions/record/interaction/record-one"],
    ["project", "/tasks/record/project/record-one"],
  ] as const) {
    const url = recordURL("org-one", { kind, id: "record-one" }, web);
    expect(mobileRouteFromUrl(url, web)).toBe(`${route}?workspaceId=org-one`);
  }
});

test("company links name Contacts, which the web opens; its CRM page lists only deals", () => {
  const url = new URL(recordURL("org-one", { kind: "company", id: "c" }, web));
  expect(url.pathname).toBe("/contacts");
  expect(url.searchParams.get("section")).toBe("companies");
});

test("records without a mobile screen link to their web app", () => {
  expect(recordURL("o", { kind: "table_row", id: "r", location: "t" }, web)).toBe(
    `${web}/tables?workspaceId=o&rowId=r&tableId=t`,
  );
  expect(mobileRouteFromUrl(recordURL("o", { kind: "interface", id: "i" }, web), web)).toBe(
    "/interfaces?workspaceId=o&interfaceId=i",
  );
});

test("without a configured web origin, shared links still open the installed mobile app", () => {
  const url = recordURL("org-one", { kind: "deal", id: "record-one" });
  expect(url).toStartWith("substrate-mobile://crm?");
  expect(mobileRouteFromUrl(url)).toBe("/crm/record/deal/record-one?workspaceId=org-one");
});

test("calendar links open the existing scoped web calendar", () => {
  const url = new URL(calendarRecordURL("org-one", "event-one", web));
  expect(url.pathname).toBe("/calendar");
  expect(url.searchParams.get("eventId")).toBe("event-one");
  expect(url.searchParams.get("workspaceId")).toBe("org-one");
  expect(() => calendarRecordURL("org-one", "event-one")).toThrow();
  expect(() =>
    recordURL("org", { kind: "contact", id: "one" }, "https://user:secret@example.test"),
  ).toThrow();
});
