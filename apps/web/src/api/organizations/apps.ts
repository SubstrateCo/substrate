import type { OrganizationAppId } from "@substrate/contracts/apps";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api } from "../client";

export const getOrganizationApps = ({ data, signal }: ApiInput<{ organizationId: string }>) =>
  readResult(api.organizations.apps.$get({ query: data }, { init: { signal } }));

export const updateOrganizationApps = ({
  data,
  signal,
}: ApiInput<{ organizationId: string; enabledApps: OrganizationAppId[] }>) =>
  readResult(api.organizations.apps.$patch({ json: data }, { init: { signal } }));
