import type { companyWrite, contactWrite } from "@substrate/contracts/contacts/input";
import type { contactRecordWrite } from "@substrate/contracts/contacts/records";
import type { interactionWrite } from "@substrate/contracts/context/interactions";

import { result, type WorkspaceClient } from "./api";
import { appOrigin } from "./environment";
import { expect } from "@playwright/test";
import type { z } from "zod";

type Input =
  | z.input<typeof contactRecordWrite>
  | z.input<typeof companyWrite>
  | z.input<typeof contactWrite>
  | z.input<typeof interactionWrite>;
export type ContactRecordMutation<T = Input> = T extends Input ? Omit<T, "organizationId"> : never;

export function writeContactRecord(
  actor: WorkspaceClient,
  data: ContactRecordMutation,
  origin = appOrigin,
) {
  return actor.request.post(recordMutationPath(data.action), {
    headers: { origin },
    data: { ...data, organizationId: actor.organizationId },
  });
}

export function recordMutationPath(action: Input["action"]) {
  switch (action) {
    case "archive":
    case "createContact":
    case "updateContact":
    case "addIdentifier":
    case "updateIdentifier":
    case "removeIdentifier":
    case "addAddress":
    case "updateAddress":
    case "removeAddress":
    case "addUrl":
    case "updateUrl":
    case "removeUrl":
    case "setAffiliation":
    case "removeAffiliation":
      return "/api/v1/contacts/mutations";
    case "createCompany":
    case "updateCompany":
      return "/api/v1/contacts/companies/mutations";
    case "createInteraction":
    case "updateInteraction":
    case "deleteInteraction":
    case "publishInteraction":
      return "/api/v1/context/interactions/mutations";
    case "createFollowUp":
      return "/api/v1/contacts/follow-ups";
  }
}

export async function createContactRecord(actor: WorkspaceClient, data: ContactRecordMutation) {
  const response = await writeContactRecord(actor, data);
  expect(response.ok(), `${data.action}: ${response.status()} ${await response.text()}`).toBe(true);
  return result<{ entityId: string }>(response);
}

export function readContactRecord(
  actor: WorkspaceClient,
  path:
    | "companies"
    | "contacts"
    | "timeline"
    | "company"
    | "contact"
    | "follow-ups"
    | "interactions",
  params: Record<string, string> = {},
) {
  let endpoint = `/api/v1/contacts/${path}`;
  if (path === "contacts") endpoint = "/api/v1/contacts";
  else if (path === "contact") endpoint = "/api/v1/contacts/record";
  else if (path === "interactions") endpoint = "/api/v1/context/interactions";
  return actor.request.get(endpoint, {
    params: { ...params, organizationId: actor.organizationId },
  });
}
