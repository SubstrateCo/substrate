import { queryKeys } from "../../keys";
import { expectInvalidates } from "../../test-support";
import { invalidateReadState } from "./read-state";
import { test } from "bun:test";

const unread = queryKeys.messageUnread("org");
const notifications = queryKeys.notificationUnread("org");
const unrelated = [
  queryKeys.conversations("org"),
  queryKeys.messageUnread("other"),
  queryKeys.notificationUnread("other"),
];

test("a read that moves the unread marker refreshes unread counts, not notifications", () =>
  expectInvalidates(
    (client) => invalidateReadState(client, "org", { moved: true, cleared: false }),
    [unread],
    [notifications, ...unrelated],
  ));

test("a read that clears notifications refreshes notifications, not unread counts", () =>
  expectInvalidates(
    (client) => invalidateReadState(client, "org", { moved: false, cleared: true }),
    [notifications, queryKeys.notificationGroups("org", "all")],
    [unread, ...unrelated],
  ));

test("a read that changes nothing refreshes nothing", () =>
  expectInvalidates(
    (client) => invalidateReadState(client, "org", { moved: false, cleared: false }),
    [],
    [unread, notifications, ...unrelated],
  ));
