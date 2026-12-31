import "@/components/test-support";
import type { ComponentProps } from "react";

import { appProviders } from "@/components/test-support";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const { InboxUpdateRow } = await import("./inbox-updates");
const wrapper = await appProviders();

afterEach(cleanup);

const item: ComponentProps<typeof InboxUpdateRow>["item"] = {
  id: "thread:root",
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
test("labels unread updates separately from the total and removes the label when read", () => {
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

test("a swipe suppresses its click but never blocks keyboard activation", () => {
  const onOpen = mock(() => {});
  const onRead = mock((_read: boolean) => {});
  const view = render(
    <InboxUpdateRow item={item} pending={false} onOpen={onOpen} onRead={onRead} />,
    { wrapper },
  );
  const button = view.getByRole("button", { name: /Alex.*bugs/ });
  const swipe = () => {
    const touch = { pointerType: "touch", pointerId: 1, isPrimary: true, clientY: 10 };
    fireEvent.pointerDown(button, { ...touch, clientX: 10 });
    fireEvent.pointerMove(button, { ...touch, clientX: 100 });
    fireEvent.pointerUp(button, { ...touch, clientX: 100 });
  };
  swipe();
  expect(onRead).toHaveBeenCalledWith(true);
  fireEvent.click(button, { detail: 1 });
  expect(onOpen).not.toHaveBeenCalled();
  swipe();
  fireEvent.click(button, { detail: 0 });
  expect(onOpen).toHaveBeenCalledTimes(1);
});
