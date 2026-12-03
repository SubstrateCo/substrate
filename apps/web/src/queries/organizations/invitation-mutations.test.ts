import { queryKeys } from "../keys";
import { expectInvalidates } from "../test-support";
import { invalidateInvitations } from "./invitation-mutations";
import { test } from "bun:test";

test("inviting or cancelling refreshes that organization's invitations only", () =>
  expectInvalidates(
    (client) => invalidateInvitations(client, "org"),
    [queryKeys.invitations("org")],
    [
      queryKeys.organizationPeople("org"),
      queryKeys.userInvitations,
      queryKeys.invitations("other"),
    ],
  ));
