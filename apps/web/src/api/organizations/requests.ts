import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { organizationWorkspace } from "@substrate/contracts/organizations/input";
import type { manageResource } from "@substrate/contracts/organizations/resources";

import { api } from "../client";
import type { z } from "zod";

type Input = ApiInput<z.input<typeof organizationWorkspace>>;

export const getCurrentOrganization = ({ data, signal }: Input) =>
  readResult(api.organizations.current.$get({ query: data }, { init: { signal } }));
export const listManagedResources = ({ data, signal }: Input) =>
  readResult(api.organizations.resources.$get({ query: data }, { init: { signal } }));
export const manageOrganizationResource = ({
  data,
  signal,
}: ApiInput<z.input<typeof manageResource>>) =>
  readResult(api.organizations.resources.$post({ json: data }, { init: { signal } }));
export const getOrganizationPeople = ({ data, signal }: Input) =>
  readResult(api.organizations.people.$get({ query: data }, { init: { signal } }));
export const getInvitationLink = ({
  data: { organizationId, invitationId },
  signal,
}: ApiInput<z.input<typeof organizationWorkspace> & { invitationId: string }>) =>
  readResult(
    api.organizations.invitations[":invitationId"].link.$get(
      { param: { invitationId }, query: { organizationId } },
      { init: { signal } },
    ),
  );
