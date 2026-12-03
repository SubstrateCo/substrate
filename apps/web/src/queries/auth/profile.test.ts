import { expectInvalidates } from "../test-support";
import { invalidateProfile } from "./profile";
import { queryKeys } from "@/queries/keys";
import { test } from "bun:test";

test("a profile name change refreshes the session, not organization or user data", () =>
  expectInvalidates(
    (client) => invalidateProfile(client),
    [queryKeys.session],
    [queryKeys.organizations, queryKeys.organizationPeople("org"), queryKeys.agents("user")],
  ));
