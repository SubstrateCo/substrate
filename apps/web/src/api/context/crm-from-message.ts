import type { CrmFromMessageInput } from "@substrate/contracts/crm/from-message";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api } from "../client";

export const createCrmFromMessage = ({ data, signal }: ApiInput<CrmFromMessageInput>) =>
  readResult(api.crm["from-message"].$post({ json: data }, { init: { signal } }));
