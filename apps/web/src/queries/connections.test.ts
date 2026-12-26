import { invalidateConnections } from "./connections";
import { expectInvalidates } from "./test-support";
import { queryKeys } from "@/queries/keys";
import { test } from "bun:test";

test("a disconnect refreshes that organization's data and sharing invitations only", () =>
  expectInvalidates(
    (client) => invalidateConnections(client, "org"),
    [
      queryKeys.connections("org"),
      queryKeys.organizationDetail("org"),
      queryKeys.sharingInvitations,
    ],
    [
      queryKeys.organizations,
      queryKeys.userInvitations,
      queryKeys.connections("other"),
      queryKeys.organizationDetail("other"),
    ],
  ));

test("an invitation change refreshes only the connection list and sharing invitations", () =>
  expectInvalidates(
    (client) => invalidateConnections(client, "org", false),
    [queryKeys.connections("org"), queryKeys.sharingInvitations],
    [
      queryKeys.organizationDetail("org"),
      queryKeys.messageUnread("org"),
      queryKeys.connections("other"),
    ],
  ));
