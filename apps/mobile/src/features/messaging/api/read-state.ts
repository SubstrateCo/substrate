import { readResult } from "@substrate/contracts/http-result";

import type { ConversationTarget } from "./conversations";
import { api } from "@/api/client";

const messaging = api.messaging;
const init = (signal?: AbortSignal) => ({ init: { signal } });

export type ThreadTarget = ConversationTarget & { threadId: string };

/** Reads a timeline, or a thread through its root, up to one message. */
export const markRead = (
  json: ConversationTarget & { messageId: string; threadId?: string; viewing?: boolean },
) => readResult(messaging.read.$post({ json }));
export const threadFollowing = (query: ThreadTarget, signal?: AbortSignal) =>
  readResult(messaging.threads.following.$get({ query }, init(signal)));
export const followThread = (json: ThreadTarget & { following: boolean }) =>
  readResult(messaging.threads.follow.$post({ json }));
