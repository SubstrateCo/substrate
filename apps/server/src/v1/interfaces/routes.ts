import {
  interfaceCreateRequest,
  interfaceParams,
  interfaceShareQuery,
  interfaceUpdateRequest,
  interfaceShareRequest,
} from "@substrate/contracts/interfaces";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { snapshot, summary } from "./service";
import { Hono } from "hono";

function withoutWorkspace<T extends { organizationId: string }>(request: T) {
  const { organizationId: _, ...input } = request;
  return input;
}

export function createInterfacesRoutes(ep: Endpoints) {
  return new Hono()
    .get(
      "/",
      ...ep.workspace("query", workspaceInput, async (s) => ({
        interfaces: (await s.repositories.interfaces.list()).map(summary),
      })),
    )
    .get(
      "/:interfaceId/share-preview",
      ...ep.workspaceParam(
        interfaceParams,
        "query",
        interfaceShareQuery,
        (s, { interfaceId }, { actorEntityId }) =>
          s.repositories.interfaces.previewShare(interfaceId, actorEntityId),
      ),
    )
    .get(
      "/:interfaceId",
      ...ep.workspaceParam(interfaceParams, "query", workspaceInput, (s, { interfaceId }) =>
        snapshot(s, interfaceId),
      ),
    )
    .post(
      "/share",
      ...ep.workspaceWrite("json", interfaceShareRequest, (s, input) =>
        s.repositories.transaction((repos) => repos.interfaces.share(withoutWorkspace(input))),
      ),
    )
    .post(
      "/",
      ...ep.workspaceWrite("json", interfaceCreateRequest, (s, input) =>
        s.repositories.transaction(async (repos) =>
          summary(await repos.interfaces.create(withoutWorkspace(input))),
        ),
      ),
    )
    .patch(
      "/",
      ...ep.workspaceWrite("json", interfaceUpdateRequest, (s, input) =>
        s.repositories.transaction(async (repos) =>
          summary(await repos.interfaces.update(withoutWorkspace(input))),
        ),
      ),
    );
}
