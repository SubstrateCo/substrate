import { isInterfaceWriteTool, type InterfaceCall } from "@substrate/contracts/interfaces/calls";
import {
  createInterface,
  shareInterface,
  updateInterface,
  type interfaceRequest,
  type interfacesMutation,
} from "@substrate/contracts/interfaces/definition";
import { executeInterfaceCall } from "@substrate/database/interfaces";
import type { Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope-types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import type { ObjectStorage } from "../../storage/types";
import { storageFileReader } from "../files/agent-file-reader";
import type { ImageCodec } from "../files/image-codec";
import { validateWorkspaceToolCall } from "../mcp/validation";
import { createCallBudget } from "./budget";
import { requireRunnableInterface } from "./scripts";
import type { z } from "zod";

export function createInterfacesService(deps: {
  db: Database;
  publish: CommittedPublisher;
  storage: ObjectStorage;
  images: ImageCodec;
}) {
  const reader = storageFileReader(deps.storage, deps.images);
  const reads = createCallBudget({ capacity: 120, refillPerSecond: 2 });
  const writes = createCallBudget({ capacity: 30, refillPerSecond: 0.5 });
  return {
    list: (scope: WorkspaceScope) => serviceResult(() => scope.repositories.interfaces.list()),
    get: (scope: WorkspaceScope, input: z.output<typeof interfaceRequest>) =>
      serviceResult(async () => ({
        interface: await scope.repositories.interfaces.get(input.interfaceId),
        people: await scope.repositories.interfaces.people(input.interfaceId),
      })),
    mutate: (scope: WorkspaceScope, input: z.output<typeof interfacesMutation>) =>
      serviceResult(async () =>
        deps.publish(
          await scope.repositories.transaction(async (repos) => {
            const { action, organizationId: _, ...data } = input;
            switch (action) {
              case "createInterface": {
                const value = createInterface.parse(data);
                requireRunnableInterface(value.definition);
                return repos.interfaces.create(value);
              }
              case "updateInterface": {
                const value = updateInterface.parse(data);
                requireRunnableInterface(value.definition);
                return repos.interfaces.update(value);
              }
              case "shareInterface":
                return repos.interfaces.share(shareInterface.parse(data));
            }
          }),
        ),
      ),
    /** Runs one tool call from an interface script, as the signed-in viewer. */
    call: (scope: WorkspaceScope, input: InterfaceCall) =>
      serviceResult(async () => {
        const key = `${scope.organizationId}:${scope.userId}:${input.interfaceId}`;
        const budget = isInterfaceWriteTool(input.tool) ? writes : reads;
        const taken = budget.take(key);
        if (!taken.allowed)
          throw new ServiceError(
            "RATE_LIMITED",
            `This interface is making too many calls. Try again in ${taken.retryAfterSeconds} s.`,
          );
        const { organizationId, userId } = scope;
        validateWorkspaceToolCall(input.tool, input.input);
        return deps.publish(
          await executeInterfaceCall(deps.db, { organizationId, userId }, input, reader),
        );
      }),
  };
}
export type InterfacesService = ReturnType<typeof createInterfacesService>;
