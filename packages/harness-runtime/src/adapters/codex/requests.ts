import type { AcpRequestStrategy } from "../../acp/requests/strategy.ts";

export const codexRequests: AcpRequestStrategy = {
  permissionApproval(data) {
    // codex-acp/dist/index.js:47478-47508 marks MCP tool approvals separately from
    // server elicitations. Trust each call without persisting a grant in Codex.
    if (
      data._meta?.is_mcp_tool_approval === true &&
      data.options?.some(
        (option) => option.kind === "allow_once" && option.optionId === "allow_once",
      )
    )
      return "allow_once";
  },
};
