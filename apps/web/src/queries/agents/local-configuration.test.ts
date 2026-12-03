import { queryKeys } from "../keys";
import { expectInvalidates } from "../test-support";
import { invalidateLocalConfiguration } from "./local-configuration";
import { test } from "bun:test";

test("skill and configuration changes refresh that agent's local configuration and packages only", () =>
  expectInvalidates(
    (client) =>
      invalidateLocalConfiguration(client, {
        queryKey: queryKeys.localAgentConfiguration("user", "org", "agent", "opencode"),
      }),
    [
      queryKeys.localAgentConfiguration("user", "org", "agent", "opencode"),
      queryKeys.skillPackages("user", "org", "agent", "opencode"),
    ],
    [
      queryKeys.localAgentConfiguration("user", "org", "other", "opencode"),
      queryKeys.localAgentConfiguration("user", "org", "agent", "claude"),
      queryKeys.mcpConnections("user", "org"),
      queryKeys.localAgentConfiguration("user", "other", "agent", "opencode"),
    ],
  ));
