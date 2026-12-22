import "@/components/test-support";
import type { Notification } from "./inbox-model";
import { appProviders } from "@/components/test-support";
import { render, within } from "@testing-library/react";
import { expect, test } from "bun:test";

const { InboxUpdateRow } = await import("./inbox-updates");
const wrapper = await appProviders();

test("labels unread updates separately from the total and removes the label when read", () => {
  const item: Notification = {
    id: "thread",
    kind: "reply",
    title: "Review",
    actorName: "Alex",
    actorImage: null,
    source: { kind: "channel", name: "bugs" },
    excerpt: "Please review the fix.",
    entityType: null,
    link: null,
    read: false,
    createdAt: "2026-12-21T20:00:00Z",
    count: 8,
    unreadCount: 2,
    otherActorCount: 3,
  };
  const props = { onOpen: () => {}, onRead: () => {}, pending: false };
  const view = render(<InboxUpdateRow item={item} {...props} />, { wrapper });
  const row = within(view.getByRole("listitem"));
  expect(row.getByLabelText("2 new updates").parentElement?.textContent).toBe("2unread");
  expect(row.getByRole("button", { name: "Show all 8 updates" })).toBeTruthy();
  expect(row.getByText("bugs")).toBeTruthy();

  view.rerender(<InboxUpdateRow item={{ ...item, unreadCount: 1 }} {...props} />);
  expect(row.getByLabelText("1 new update").parentElement?.textContent).toBe("1unread");

  view.rerender(<InboxUpdateRow item={{ ...item, read: true, unreadCount: 0 }} {...props} />);
  expect(row.queryByText("unread", { exact: true })).toBeNull();
  expect(row.getByRole("button", { name: "Show all 8 updates" })).toBeTruthy();
});
