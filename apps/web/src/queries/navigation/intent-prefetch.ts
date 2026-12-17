import type { EntityType } from "@substrate/contracts/records";

import type { QueryClient } from "@tanstack/react-query";

import { calendarEventOptions } from "../calendar/options";
import { contactOptions, companyOptions } from "../contacts/options";
import { interactionRecordOptions } from "../context/interactions";
import { dealOptions } from "../crm/options";
import { messagesQueryOptions } from "../messaging/options";
import { recordSheetPrefetch } from "../records/intent-prefetch";
import { projectQueryOptions, taskQueryOptions } from "../tasks/options";
import { navigationPrefetch } from "@/lib/navigation/intent-prefetch";

type Intent = Pick<
  ReturnType<ReturnType<typeof navigationPrefetch>>,
  "enter" | "leave" | "commit" | "dispose"
>;
type Handler = (client: QueryClient, organizationId: string, id: string) => Intent;

const handlers = {
  conversation: (client, organizationId, id) =>
    navigationPrefetch(client)(messagesQueryOptions(organizationId, id)),
  project: (client, organizationId, id) =>
    navigationPrefetch(client)(projectQueryOptions(organizationId, id)),
  task: (client, organizationId, id) =>
    navigationPrefetch(client)(taskQueryOptions(organizationId, id)),
  contact: (client, organizationId, id) =>
    navigationPrefetch(client)(contactOptions(organizationId, id)),
  company: (client, organizationId, id) =>
    navigationPrefetch(client)(companyOptions(organizationId, id)),
  deal: (client, organizationId, id) => navigationPrefetch(client)(dealOptions(organizationId, id)),
  record: (client, organizationId, id) => recordSheetPrefetch(client, organizationId, id),
  calendar_event: (client, organizationId, id) =>
    navigationPrefetch(client)(calendarEventOptions(organizationId, id)),
  contact_interaction: (client, organizationId, id) =>
    navigationPrefetch(client)(interactionRecordOptions(organizationId, id)),
} satisfies Partial<Record<EntityType | "conversation" | "record", Handler>>;

export type NavigationIntent = {
  organizationId: string;
  kind: keyof typeof handlers;
  id: string;
  enabled?: boolean;
};

export function prefetchNavigationIntent(
  client: QueryClient,
  organizationId: string,
  kind: NavigationIntent["kind"],
  id: string,
) {
  return handlers[kind](client, organizationId, id);
}
