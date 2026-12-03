import { queryKeys } from "../keys";
import { expectInvalidates } from "../test-support";
import { invalidateMcpConnections } from "./mcp-connections";
import { test } from "bun:test";

test("a connection change refreshes the workspace's connections and every agent configuration there", () =>
  expectInvalidates(
    (client) => invalidateMcpConnections(client, "user", "org"),
    [
      queryKeys.mcpConnections("user", "org"),
      queryKeys.localAgentConfiguration("user", "org", "agent", "opencode"),
      queryKeys.skillPackages("user", "org", "other", "claude"),
    ],
    [
      queryKeys.mcpConnectionTest("user", "org", "connection"),
      queryKeys.mcpCatalogLogos("user"),
      queryKeys.mcpConnections("user", "other"),
      queryKeys.localAgentConfiguration("user", "other", "agent", "opencode"),
    ],
  ));
