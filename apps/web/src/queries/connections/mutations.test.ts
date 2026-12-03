import { expectInvalidates } from "../test-support";
import { invalidateConnections } from "./mutations";
import { queryKeys } from "@/queries/keys";
import { test } from "bun:test";

test("a connection change refreshes that organization's data and sharing invitations only", () =>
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
