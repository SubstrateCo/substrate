import { readResult } from "@substrate/contracts/http-result";
import type { OperatorUserStatus } from "@substrate/contracts/operator";

import { api } from "@/api/client";
import type { InferRequestType } from "hono/client";

type OrganizationApi = (typeof api.operator.organizations)[":organizationId"];
type CompInput = InferRequestType<OrganizationApi["comp"]["$post"]>["json"];
type UncompInput = InferRequestType<OrganizationApi["uncomp"]["$post"]>["json"];

export const readOperator = (signal?: AbortSignal) =>
  readResult(api.operator.me.$get({}, { init: { signal } }));

export const lookupOrganizations = (query: string, offset = 0, signal?: AbortSignal) =>
  readResult(
    api.operator.organizations.$get(
      { query: { query, offset: String(offset) } },
      { init: { signal } },
    ),
  );

export const listUsers = (
  query: string,
  offset = 0,
  status: OperatorUserStatus = "all",
  signal?: AbortSignal,
) =>
  readResult(
    api.operator.users.$get(
      { query: { query, offset: String(offset), status } },
      { init: { signal } },
    ),
  );

export const readBanImpact = (userId: string, signal?: AbortSignal) =>
  readResult(api.operator.users[":userId"].$get({ param: { userId } }, { init: { signal } }));

export const banUserInput = (expectedUserId: string, email: string) => ({
  expectedUserId,
  confirmation: email,
  reason: "Banned by operator.",
});

export const banUser = (
  userId: string,
  input: InferRequestType<(typeof api.operator.users)[":userId"]["ban"]["$post"]>["json"],
) => readResult(api.operator.users[":userId"].ban.$post({ param: { userId }, json: input }));

export const readDeletionImpact = (organizationId: string, signal?: AbortSignal) =>
  readResult(
    api.operator.organizations[":organizationId"].deletion.$get(
      { param: { organizationId } },
      { init: { signal } },
    ),
  );

export const deleteOrganization = (
  organizationId: string,
  input: InferRequestType<OrganizationApi["delete"]["$post"]>["json"],
) =>
  readResult(
    api.operator.organizations[":organizationId"].delete.$post({
      param: { organizationId },
      json: input,
    }),
  );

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
