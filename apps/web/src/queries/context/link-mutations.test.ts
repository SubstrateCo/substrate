import { queryKeys } from "../keys";
import { expectInvalidates } from "../test-support";
import { invalidateRecordDiscussion } from "./link-mutations";
import { test } from "bun:test";

test("opening a record discussion refreshes conversation lists, that discussion and project details only", () =>
  expectInvalidates(
    (client) => invalidateRecordDiscussion(client, "org", "task"),
    [
      queryKeys.conversations("org"),
      queryKeys.conversationList("org", "conversation"),
      queryKeys.recordDiscussion("org", "task"),
      queryKeys.project("org", "project"),
    ],
    [
      queryKeys.recordDiscussion("org", "other"),
      queryKeys.messages("org", "conversation"),
      queryKeys.projects("org"),
      queryKeys.conversations("other"),
      queryKeys.recordDiscussion("other", "task"),
      queryKeys.project("other", "project"),
    ],
  ));
