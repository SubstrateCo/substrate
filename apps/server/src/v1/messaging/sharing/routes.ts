import { conversationTargetInput } from "@substrate/contracts/messaging/input";
import {
  sharingAcceptInput,
  sharingInvitationInput,
  sharingOrganizationInput,
  sharingRemoveInput,
} from "@substrate/contracts/messaging/sharing";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../../shared/endpoint";
import { Hono } from "hono";

export function createSharingRoutes(ep: Endpoints) {
  return new Hono()
    .get(
      "/invitation",
      ...ep.userQuery(sharingInvitationInput, (s, input) =>
        s.owner.sharing.invitation(input.invitationId),
      ),
    )
    .post(
      "/accept",
      ...ep.userWrite(sharingAcceptInput, (s, input) =>
        s.owner.sharing.accept(input.invitationId, input.organizationId),
      ),
    )
    .post(
      "/decline",
      ...ep.userWrite(sharingInvitationInput, (s, input) =>
        s.owner.sharing.decline(input.invitationId),
      ),
    )
    .post(
      "/organization",
      ...ep.workspaceWrite("json", sharingOrganizationInput, (s, input) =>
        s.repositories.sharing.shareWithOrganization(
          input.conversationId,
          input.partnerOrganizationId,
        ),
      ),
    )
    .post(
      "/disconnect",
      ...ep.workspaceWrite("json", sharingOrganizationInput, (s, input) =>
        s.repositories.sharing.disconnect(input.conversationId, input.partnerOrganizationId),
      ),
    )
    .post(
      "/remove",
      ...ep.workspaceWrite("json", sharingRemoveInput, (s, input) =>
        s.repositories.sharing.remove(input.conversationId, input.actorId),
      ),
    )
    .get(
      "/details",
      ...ep.workspace("query", conversationTargetInput, (s, input) =>
        s.repositories.sharing.list(input.conversationId),
      ),
    )
    .get(
      "/conversations",
      ...ep.workspace("query", workspaceInput, (s) => s.repositories.sharing.listConversations()),
    );
}
