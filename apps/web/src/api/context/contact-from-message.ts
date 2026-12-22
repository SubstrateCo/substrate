import type { ContactFromMessageInput } from "@substrate/contracts/contacts/from-message";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api } from "../client";

export const createContactFromMessage = ({ data, signal }: ApiInput<ContactFromMessageInput>) =>
  readResult(api.contacts["from-message"].$post({ json: data }, { init: { signal } }));
