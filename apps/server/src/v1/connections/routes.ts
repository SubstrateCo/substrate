import {
  connectionActionInput,
  connectionDisconnectInput,
  connectionInviteInput,
} from "@substrate/contracts/connections";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";

export function createConnectionRoutes(ep: Endpoints) {
  return new Hono()
    .get("/", ...ep.workspace("query", workspaceInput, (s) => s.repositories.connections.list()))
    .post(
      "/invite",
      ...ep.workspaceWrite("json", connectionInviteInput, (s, input) =>
        s.repositories.connections.invite(input.email),
      ),
    )
    .post(
      "/revoke",
      ...ep.workspaceWrite("json", connectionActionInput, (s, input) =>
        s.repositories.connections.revoke(input.invitationId),
      ),
    )
    .post(
      "/disconnect",
      ...ep.workspaceWrite("json", connectionDisconnectInput, (s, input) =>
        s.repositories.connections.disconnect(input.connectionId),
      ),
    );
}
