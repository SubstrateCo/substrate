import { isInterfaceWriteTool, type InterfaceCall } from "@substrate/contracts/interfaces/calls";
import type {
  interfaceRequest,
  interfacesMutation,
} from "@substrate/contracts/interfaces/definition";
import { executeInterfaceCall } from "@substrate/database/interfaces";
import type { Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import { admit, admitTool } from "../../shared/rate-limit/admission";
import { ratePolicies } from "../../shared/rate-limit/policies";
import type { RateLimiter } from "../../shared/rate-limit/types";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { ObjectStorage } from "../../storage/types";
import { storageFileReader } from "../files/agent-file-reader";
import type { ImageCodec } from "../files/images/codec";
import { validateWorkspaceToolCall } from "../mcp/validation";
import { requireRunnableInterface } from "./scripts";
import type { z } from "zod";

export function createInterfacesService(deps: {
  db: Database;
  publish: CommittedPublisher;
  storage: ObjectStorage;
  images: ImageCodec;
  rateLimiter: RateLimiter;
}) {
  const reader = storageFileReader(deps.storage, deps.images);
  return {
    list: (scope: WorkspaceScope) => serviceResult(() => scope.repositories.interfaces.list()),
    get: (scope: WorkspaceScope, input: z.output<typeof interfaceRequest>) =>
      serviceResult(async () => ({
        interface: await scope.repositories.interfaces.get(input.interfaceId),
      })),
    /** The people an owner can share the interface with, read when the share sheet opens. */
    people: (scope: WorkspaceScope, input: z.output<typeof interfaceRequest>) =>
      serviceResult(() => scope.repositories.interfaces.people(input.interfaceId)),
    mutate: (scope: WorkspaceScope, input: z.output<typeof interfacesMutation>) =>
      serviceResult(async () =>
        deps.publish(
          await scope.repositories.transaction(async (repos) => {
            switch (input.action) {
              case "createInterface": {
                const { action: _, organizationId: __, ...data } = input;
                requireRunnableInterface(data.definition);
                return repos.interfaces.create(data);
              }
              case "updateInterface": {
                const { action: _, organizationId: __, ...data } = input;
                requireRunnableInterface(data.definition);
                return repos.interfaces.update(data);
              }
              case "shareInterface": {
                const { action: _, organizationId: __, ...data } = input;
                return repos.interfaces.share(data);
              }
              case "deleteInterface":
                return repos.interfaces.delete(input.interfaceId);
            }
          }),
        ),
      ),
    /** Runs one tool call from an interface script, as the signed-in viewer. */
    call: (scope: WorkspaceScope, input: InterfaceCall) =>
      serviceResult(async () => {
        await admit(
          deps.rateLimiter,
          isInterfaceWriteTool(input.tool)
            ? ratePolicies.interfaceWrites
            : ratePolicies.interfaceReads,
          [scope.organizationId, scope.userId, input.interfaceId],
        );
        await admitTool(deps.rateLimiter, scope.userId, input.tool, input.input);
        const { organizationId, userId } = scope;
        validateWorkspaceToolCall(input.tool, input.input);
        return deps.publish(
          await executeInterfaceCall(deps.db, { organizationId, userId }, input, reader),
        );
      }),
  };
}
export type InterfacesService = ReturnType<typeof createInterfacesService>;
