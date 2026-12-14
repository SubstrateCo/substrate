import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { approvalPendingCode } from "@substrate/contracts/agent-work";
import type { ServiceResult } from "@substrate/contracts/result";
import {
  approvalPendingMessage,
  authorizeAgentFileUpload,
  executeUserAgentTool,
} from "@substrate/database/mcp";
import type { Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import { admitTool } from "../../shared/rate-limit/admission";
import type { RateLimiter } from "../../shared/rate-limit/types";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { ObjectStorage } from "../../storage/types";
import { storageFileReader } from "../files/agent-file-reader";
import { prepareAgentFileUpload } from "../files/agent-file-upload";
import type { ImageCodec } from "../files/images/codec";
import { validateWorkspaceToolCall } from "./validation";

export type ApprovalPending = {
  success: false;
  error: { code: typeof approvalPendingCode; message: string; requestId: string };
};

export function createMcpService({
  db,
  readOnlyDb,
  publish,
  storage,
  images,
  rateLimiter,
}: {
  db: Database;
  readOnlyDb: Database;
  publish: CommittedPublisher;
  storage: ObjectStorage;
  images: ImageCodec;
  rateLimiter: RateLimiter;
}) {
  const reader = storageFileReader(storage, images);
  return {
    async callAgentTool(
      scope: WorkspaceScope,
      call: WorkspaceApiRequest,
    ): Promise<ServiceResult<unknown> | { pending: ApprovalPending }> {
      const result = await serviceResult(async () => {
        await admitTool(rateLimiter, scope.userId, call.tool, call.input);
        validateWorkspaceToolCall(call.tool, call.input);
        const { organizationId, userId, installationId } = scope;
        const owner = { organizationId, userId, userAgentId: call.agentId, installationId };
        let content = reader;
        if (call.tool === "upload_file") {
          const input = mcpTools.upload_file.input.parse(call.input);
          await authorizeAgentFileUpload(db, owner, call.turn);
          content = {
            ...reader,
            upload: await prepareAgentFileUpload(db, storage, organizationId, input),
          };
        }
        return publish(
          await executeUserAgentTool(
            db,
            owner,
            call.tool,
            call.input,
            call.turn,
            content,
            readOnlyDb,
          ),
        );
      });
      if (!result.success) return result;
      const execution = result.data;
      if ("pending" in execution)
        return {
          pending: {
            success: false,
            error: {
              code: approvalPendingCode,
              message: approvalPendingMessage,
              requestId: execution.pending.requestId,
            },
          },
        };
      return { success: true, data: execution.output };
    },
  };
}
export type McpService = ReturnType<typeof createMcpService>;
