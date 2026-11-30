import type { CrmFromMessageInput } from "@substrate/contracts/crm/from-message";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api } from "../client";

/** A contact is core and has its own endpoint; accounts and deals belong to the CRM app. */
export const createCrmFromMessage = ({ data, signal }: ApiInput<CrmFromMessageInput>) => {
  if (data.kind === "contact") {
    const { kind: _kind, ...json } = data;
    return readResult(api.contacts["from-message"].$post({ json }, { init: { signal } }));
  }
  return readResult(api.crm["from-message"].$post({ json: data }, { init: { signal } }));
};
