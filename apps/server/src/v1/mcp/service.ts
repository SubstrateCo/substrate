import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { approvalPendingCode } from "@substrate/contracts/agent-work";
import { inspectTree, type InterfaceDefinition } from "@substrate/contracts/interfaces";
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
import type { MachineWorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { ObjectStorage } from "../../storage/types";
import { storageFileReader } from "../files/agent-file-reader";
import { prepareAgentFileUpload } from "../files/agent-file-upload";
import type { ImageCodec } from "../files/images/codec";
import { loadInterfaceData, renderDefinition } from "../interfaces/service";

type PreparedPreview = { definition: InterfaceDefinition; data: Record<string, unknown[]> };
export type ApprovalPending = {
  success: false;
  error: { code: typeof approvalPendingCode; message: string; requestId: string };
};

export function createMcpService({
  db,
  publish,
  storage,
  images,
  rateLimiter,
}: {
  db: Database;
  publish: CommittedPublisher;
  storage: ObjectStorage;
  images: ImageCodec;
  rateLimiter: RateLimiter;
}) {
  const reader = storageFileReader(storage, images);
  return {
    async callAgentTool(
      scope: MachineWorkspaceScope,
      call: WorkspaceApiRequest,
    ): Promise<ServiceResult<unknown> | { pending: ApprovalPending }> {
      const result = await serviceResult(async () => {
        await admitTool(rateLimiter, scope.userId, call.tool, call.input);
        const { organizationId, userId, installationId } = scope;
        const owner = { organizationId, userId, userAgentId: call.agentId, installationId };
        let content = reader;
        if (call.tool === "upload_file") {
          const input = mcpTools.upload_file.input.parse(call.input);
          const replay = await authorizeAgentFileUpload(db, owner, call.turn, input.requestId);
          if (!replay)
            content = {
              ...reader,
              upload: await prepareAgentFileUpload(db, storage, organizationId, input),
            };
        }
        if (call.tool === "preview_interface") {
          const { viewport } = mcpTools.preview_interface.input.parse(call.input);
          let prepared: PreparedPreview | undefined;
          const execution = await publish(
            await executeUserAgentTool(db, owner, call.tool, call.input, call.turn, {
              ...reader,
              async preparePreview(definition, tables) {
                const { data } = await loadInterfaceData(tables, definition);
                prepared = { definition, data };
              },
            }),
          );
          if ("pending" in execution) return execution;
          if (!prepared) throw new Error("Preview was not prepared.");
          const root = await renderDefinition(prepared.definition, prepared.data);
          const report = inspectTree(root);
          return { ...execution, output: viewport === "check" ? report : { ...report, root } };
        }
        return publish(
          await executeUserAgentTool(db, owner, call.tool, call.input, call.turn, content),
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
