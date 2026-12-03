import { queryKeys } from "../keys";
import { expectInvalidates } from "../test-support";
import { invalidateDeclinedInvitation } from "./user-invitation-mutations";
import { test } from "bun:test";

test("declining an invitation refreshes the user's invitations and that invitation only", () =>
  expectInvalidates(
    (client) => invalidateDeclinedInvitation(client, "invitation"),
    [queryKeys.userInvitations, queryKeys.invitation("invitation")],
    [
      queryKeys.invitation("other"),
      [...queryKeys.invitation("invitation"), "detail"],
      queryKeys.organizations,
      queryKeys.invitations("org"),
    ],
  ));
