import { readResult } from "@substrate/contracts/http-result";

import { api } from "@/api/client";
import type { InferRequestType } from "hono/client";

type OrganizationApi = (typeof api.operator.organizations)[":organizationId"];
type CompInput = InferRequestType<OrganizationApi["comp"]["$post"]>["json"];
type UncompInput = InferRequestType<OrganizationApi["uncomp"]["$post"]>["json"];

export const readOperator = (signal?: AbortSignal) =>
  readResult(api.operator.me.$get({}, { init: { signal } }));

export const lookupOrganizations = (query: string, signal?: AbortSignal) =>
  readResult(api.operator.organizations.$get({ query: { query } }, { init: { signal } }));

export const readOrganization = (organizationId: string, signal?: AbortSignal) =>
  readResult(
    api.operator.organizations[":organizationId"].$get(
      { param: { organizationId } },
      { init: { signal } },
    ),
  );

export const compOrganization = (organizationId: string, input: CompInput) =>
  readResult(
    api.operator.organizations[":organizationId"].comp.$post({
      param: { organizationId },
      json: input,
    }),
  );

export const uncompOrganization = (organizationId: string, input: UncompInput) =>
  readResult(
    api.operator.organizations[":organizationId"].uncomp.$post({
      param: { organizationId },
      json: input,
    }),
  );
