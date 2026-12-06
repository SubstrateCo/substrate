import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type {
  conversationReadInput,
  threadFollowInput,
  threadFollowingInput,
  unreadInput,
} from "@substrate/contracts/messaging/read-state";

import { api } from "../client";
import type { z } from "zod";

export const unreadCounts = ({ data, signal }: ApiInput<z.input<typeof unreadInput>>) =>
  readResult(api.messaging.unread.$get({ query: data }, { init: { signal } }));
export const markConversationRead = ({
  data,
  signal,
}: ApiInput<z.input<typeof conversationReadInput>>) =>
  readResult(api.messaging.read.$post({ json: data }, { init: { signal } }));
export const threadFollowing = ({ data, signal }: ApiInput<z.input<typeof threadFollowingInput>>) =>
  readResult(api.messaging.threads.following.$get({ query: data }, { init: { signal } }));
export const followThread = ({ data, signal }: ApiInput<z.input<typeof threadFollowInput>>) =>
  readResult(api.messaging.threads.follow.$post({ json: data }, { init: { signal } }));
