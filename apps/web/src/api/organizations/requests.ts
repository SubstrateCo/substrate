import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { workspaceInput } from "@substrate/contracts/workspace";

import { api, get, jsonRequest } from "../client";
import type { z } from "zod";

export const getCurrentOrganization = get(api.organizations.current.$get);
export const listManagedResources = get(api.organizations.resources.$get);
export const manageOrganizationResource = jsonRequest(api.organizations.resources.$post);
export const getOrganizationPeople = get(api.organizations.people.$get);
export const getInvitationLink = ({
  data: { organizationId, invitationId },
  signal,
}: ApiInput<z.input<typeof workspaceInput> & { invitationId: string }>) =>
  readResult(
    api.organizations.invitations[":invitationId"].link.$get(
      { param: { invitationId }, query: { organizationId } },
      { init: { signal } },
    ),
  );
