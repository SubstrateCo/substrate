import { expectInvalidates } from "../test-support";
import { invalidatePushState } from "./push";
import { queryKeys } from "@/queries/keys";
import { test } from "bun:test";

test("changing push refreshes this user's push state only", () =>
  expectInvalidates(
    (client) => invalidatePushState(client, "user"),
    [queryKeys.pushState("user")],
    [
      queryKeys.notificationPreferences("user"),
      queryKeys.attention("user"),
      queryKeys.pushState("other"),
    ],
  ));
