import { queryKeys } from "../keys";
import { expectInvalidates } from "../test-support";
import { invalidateSharing } from "./sharing-mutations";
import { test } from "bun:test";

test("a sharing change refreshes that organization's data and sharing invitations only", () =>
  expectInvalidates(
    (client) => invalidateSharing(client, "org"),
    [
      queryKeys.conversationSharing("org", "conversation"),
      queryKeys.connections("org"),
      queryKeys.organizationDetail("org"),
      queryKeys.sharingInvitations,
    ],
    [
      queryKeys.organizations,
      queryKeys.userInvitations,
      queryKeys.conversationSharing("other", "conversation"),
      queryKeys.connections("other"),
    ],
  ));
