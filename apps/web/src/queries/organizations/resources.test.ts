import { expectInvalidates } from "../test-support";
import { invalidateManagedResource } from "./resources";
import { queryKeys } from "@/queries/keys";
import { test } from "bun:test";

test("managing a resource refreshes that organization's data only", () =>
  expectInvalidates(
    (client) => invalidateManagedResource(client, "org"),
    [queryKeys.managedResources("org"), queryKeys.projects("org"), queryKeys.conversations("org")],
    [queryKeys.organizations, queryKeys.session, queryKeys.managedResources("other")],
  ));
