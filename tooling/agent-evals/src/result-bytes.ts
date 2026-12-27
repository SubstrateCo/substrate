import type { WorkspaceApiResult } from "@substrate/contracts/agent-tools/mcp";

export const resultBytes = (result: WorkspaceApiResult) =>
  Buffer.byteLength(JSON.stringify(result.success ? result.data : result.error), "utf8");
