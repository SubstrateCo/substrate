import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { conversationReadInput } from "@substrate/contracts/messaging/read-state";

import { api } from "../client";
import type { z } from "zod";

export const unreadCounts = ({ data, signal }: ApiInput<{ organizationId: string }>) =>
  readResult(api.messaging.unread.$get({ query: data }, { init: { signal } }));
export const markConversationRead = ({
  data,
  signal,
}: ApiInput<z.input<typeof conversationReadInput>>) =>
  readResult(api.messaging.read.$post({ json: data }, { init: { signal } }));
