import { expectInvalidates } from "../test-support";
import { invalidateRecordAttachments } from "./mutations";
import { queryKeys } from "@/queries/keys";
import { test } from "bun:test";

test("adding or removing an attachment refreshes that record's attachments only", () =>
  expectInvalidates(
    (client) => invalidateRecordAttachments(client, { organizationId: "org", entityId: "task" }),
    [
      queryKeys.recordAttachments("org", "task"),
      queryKeys.taskSourceAttachments("org", "project", "task"),
    ],
    [
      queryKeys.recordAttachments("org", "other"),
      queryKeys.related("org", "task"),
      queryKeys.recordAttachments("other", "task"),
    ],
  ));
