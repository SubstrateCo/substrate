import { queryKeys } from "../keys";
import { privateQueries } from "../realtime/access/private-access";
import { expect, test } from "bun:test";

test("access loss clears the managed catalog for this member and workspace only", () => {
  const revoked = privateQueries("workspace", "member");
  expect(revoked({ queryKey: queryKeys.managedMcpConnections("member", "workspace") })).toBe(true);
  expect(revoked({ queryKey: queryKeys.managedMcpConnections("member", "other-workspace") })).toBe(
    false,
  );
  expect(revoked({ queryKey: queryKeys.managedMcpConnections("other-member", "workspace") })).toBe(
    false,
  );
});
