import { inboxConfigWrite, inboxQuery } from "@substrate/contracts/inbox-zero";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";
import { z } from "zod";

const listInput = inboxQuery.extend({
  ...workspaceInput.shape,
  limit: z.coerce.number().pipe(inboxQuery.shape.limit.unwrap()).optional(),
});
const configureInput = inboxConfigWrite.extend(workspaceInput.shape);

export function createInboxZeroRoutes(ep: Endpoints) {
  return new Hono()
    .get(
      "/",
      ...ep.workspace("query", listInput, (s, { organizationId: _organizationId, ...input }) =>
        s.repositories.inboxZero.list(input),
      ),
    )
    .put(
      "/",
      ...ep.workspaceWrite(
        "json",
        configureInput,
        (s, { organizationId: _organizationId, ...input }) =>
          s.repositories.transaction((repos) => repos.inboxZero.configure(input)),
      ),
    );
}
