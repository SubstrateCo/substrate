import { inboxConfig, inboxConfigWrite, inboxPage, inboxQuery } from "../../inbox-zero.ts";
import { requestId } from "./shared.ts";

export const inboxZeroTools = {
  list_inbox_zero: {
    title: "List Inbox Zero",
    description:
      "Read your owner's personal Inbox Zero queue, its source settings and counts. This is a passive view: it neither delivers events nor wakes agents. Use subscriptions for ongoing event delivery instead. Page with nextCursor. Reading does not mark items done.",
    readOnly: true,
    input: inboxQuery,
    output: inboxPage,
  },
  configure_inbox_zero: {
    title: "Configure Inbox Zero",
    description:
      "Change your owner's personal Inbox Zero sources or default view only on a current owner request. Read list_inbox_zero first and supply its config revision. sources replaces the complete source list: preserve unchanged sources and their IDs. This changes only the passive personal view, not subscriptions, notifications or agent wakes. A conflict requires a fresh read, not a guessed revision.",
    readOnly: false,
    idempotent: true,
    input: inboxConfigWrite.extend({ requestId }).strict(),
    output: inboxConfig,
    targets: [
      { field: "sources[].projectId", access: "view", type: "project" },
      { field: "sources[].conversationId", access: "conversation" },
    ],
    shows: [{ field: "sources[].projectId", type: "project" }],
  },
} as const;
