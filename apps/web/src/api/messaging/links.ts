import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { conversationLinksInput } from "@substrate/contracts/urls/input";

import { api } from "../client";
import type { z } from "zod";

export const listConversationLinks = ({
  data,
  signal,
}: ApiInput<z.input<typeof conversationLinksInput>>) =>
  readResult(api.messaging.links.$get({ query: data }, { init: { signal } }));

export type ConversationLinkSource = Awaited<
  ReturnType<typeof listConversationLinks>
>["items"][number];
