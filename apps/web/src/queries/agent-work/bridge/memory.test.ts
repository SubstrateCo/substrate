import { queryKeys } from "../../keys";
import { expectInvalidates } from "../../test-support";
import { invalidateMemory } from "./memory";
import { test } from "bun:test";

test("a memory edit refreshes that agent's memory only", () =>
  expectInvalidates(
    (client) => invalidateMemory(client, "user", "org", "agent"),
    [queryKeys.agentWorkMemory("user", "org", "agent")],
    [
      queryKeys.agentWorkMemory("user", "org", "other"),
      queryKeys.agentWorkHomed("user", "org"),
      queryKeys.agentWorkMemory("user", "other", "agent"),
    ],
  ));
