import { queryKeys } from "../../keys";
import { expectInvalidates } from "../../test-support";
import { invalidateHarnessModels, invalidateSignIn } from "./sign-in";
import { test } from "bun:test";

test("signing out refreshes this user's model catalogs in every workspace only", () =>
  expectInvalidates(
    (client) => invalidateHarnessModels(client, "user"),
    [
      queryKeys.harnessModels("user", "org", "opencode"),
      queryKeys.harnessModels("user", "other", "claude", "agent"),
    ],
    [
      queryKeys.harnessStatus("user", "org"),
      queryKeys.harnessModels("other-user", "org", "opencode"),
    ],
  ));

test("sign-in input and cancellation refresh that sign-in only", () =>
  expectInvalidates(
    (client) => invalidateSignIn(client, "user", "org", "login"),
    [queryKeys.harnessSignIn("user", "org", "login")],
    [
      queryKeys.harnessSignIn("user", "org", "other"),
      queryKeys.harnessModels("user", "org", "opencode"),
      queryKeys.harnessSignIn("user", "other", "login"),
    ],
  ));
