import type { CompanyWrite, ContactWrite } from "@substrate/contracts/contacts/input";
import {
  contextEntityTypes,
  contextSearchKinds,
  type ContextSearchBatchKind,
  type ContextSearchKind,
  type RelatedGroup,
} from "@substrate/contracts/context/input";
import {
  interactionDirectoryQuery,
  type InteractionDirectory,
  type InteractionPeriod,
  type InteractionTimeline,
  type InteractionWrite,
} from "@substrate/contracts/context/interactions";
import type { RecordLinkInput } from "@substrate/contracts/context/record-links";
import type { CrmFromMessageInput } from "@substrate/contracts/crm/from-message";
import type {
  CrmTimelineMode,
  CrmWrite,
  DealOutcome,
  RecordArchiveFilter,
} from "@substrate/contracts/crm/input";
import { readResult } from "@substrate/contracts/http-result";
import type { TasksWrite } from "@substrate/contracts/tasks/input";
import { expandProjectLink } from "@substrate/contracts/tasks/links";

import { api } from "@/api/client";
import { z } from "zod";

type Init = { signal?: AbortSignal };
type Workspace = { organizationId: string };
type Entity = Workspace & { entityId: string };
type ListInput = Workspace & {
  search?: string;
  archived?: RecordArchiveFilter;
  afterEntityId?: string;
};
const init = ({ signal }: Init) => ({ init: { signal } });
// Search kinds that a batch search accepts: every kind but "all", "channel" and "thread".
const notBatchKinds = new Set<ContextSearchKind>(["all", "channel", "thread"]);
const batchKinds: readonly string[] = contextSearchKinds.filter((kind) => !notBatchKinds.has(kind));
const isBatchKind = (kind: string): kind is ContextSearchBatchKind => batchKinds.includes(kind);
const linkableKinds = contextEntityTypes.filter(isBatchKind);

export const recordRequests = {
  addRecordLink: (data: RecordLinkInput) =>
    readResult(api.context["record-links"].$post({ json: data })),
  removeRecordLink: (data: RecordLinkInput) =>
    readResult(api.context["record-links"].$delete({ json: data })),
  linkTargets: (data: Workspace & { query: string }, options: Init = {}) =>
    readResult(
      api.context.search.$post(
        {
          json: {
            ...data,
            // Every record type that can be linked by hand, as the web record picker.
            kinds: linkableKinds,
            limit: 30,
          },
        },
        init(options),
      ),
    ),
  apps: (data: Workspace, options: Init = {}) =>
    readResult(api.organizations.apps.$get({ query: data }, init(options))),

  projects: (data: Workspace & { archived?: RecordArchiveFilter }, options: Init = {}) =>
    readResult(api.tasks.projects.$get({ query: data }, init(options))),
  project: async (data: Workspace & { projectEntityId: string }, options: Init = {}) => {
    const detail = await readResult(api.tasks.project.$get({ query: data }, init(options)));
    // Link ends in this project leave out its ID and name; the screens read them.
    return {
      ...detail,
      links: detail.links.map((link) => expandProjectLink(link, detail.project)),
    };
  },
  /** Named tasks of the project, archived ones too, which the project leaves out. */
  projectTasks: (
    data: Workspace & { projectEntityId: string; taskEntityIds: string },
    options: Init = {},
  ) => readResult(api.tasks["project-tasks"].$get({ query: data }, init(options))),
  task: (data: Workspace & { taskEntityId: string }, options: Init = {}) =>
    readResult(api.tasks.task.$get({ query: data }, init(options))),
  taskLocation: (data: Workspace & { taskEntityId: string }, options: Init = {}) =>
    readResult(api.tasks["task-location"].$get({ query: data }, init(options))),
  mutateTasks: (data: TasksWrite) => readResult(api.tasks.mutations.$post({ json: data })),
  /** The project's archived tasks, newest first, a page at a time. */
  projectArchived: (
    data: Workspace & { projectEntityId: string; cursor?: string },
    options: Init = {},
  ) => readResult(api.tasks["project-archived"].$get({ query: data }, init(options))),
  /** The agents that join every discussion of the records in a container, such as a project. */
  discussionAgents: (data: Workspace & { containerEntityId: string }, options: Init = {}) =>
    readResult(api.messaging["discussion-agents"].$get({ query: data }, init(options))),
  addDiscussionAgent: (data: Workspace & { containerEntityId: string; agentId: string }) =>
    readResult(api.messaging["discussion-agents"].add.$post({ json: data })),
  removeDiscussionAgent: (data: Workspace & { containerEntityId: string; actorId: string }) =>
    readResult(api.messaging["discussion-agents"].remove.$post({ json: data })),
  /** Marks the viewer's notifications about a record as read when it opens. */
  markEntityRead: (data: Entity) =>
    readResult(api.context.notifications["read-entity"].$post({ json: data })),
  /** The record's own discussion, if it has one yet. */
  recordDiscussion: (data: Entity, options: Init = {}) =>
    readResult(api.context.discussion.$get({ query: data }, init(options))),
  following: (data: Entity, options: Init = {}) =>
    readResult(api.context.following.$get({ query: data }, init(options))),
  follow: (data: Entity & { following: boolean }) =>
    readResult(api.context.follow.$post({ json: data })),

  contacts: (data: ListInput, options: Init = {}) =>
    readResult(api.contacts.$get({ query: { ...data, limit: "100" } }, init(options))),
  contact: (data: Entity, options: Init = {}) =>
    readResult(api.contacts.record.$get({ query: data }, init(options))),
  mutateContact: (data: ContactWrite) => readResult(api.contacts.mutations.$post({ json: data })),

  companies: (data: ListInput, options: Init = {}) =>
    readResult(api.contacts.companies.$get({ query: { ...data, limit: "100" } }, init(options))),
  company: (data: Entity, options: Init = {}) =>
    readResult(api.contacts.company.$get({ query: data }, init(options))),
  mutateCompany: (data: CompanyWrite) =>
    readResult(api.contacts.companies.mutations.$post({ json: data })),
  deals: (data: ListInput & { outcome?: DealOutcome }, options: Init = {}) =>
    readResult(api.crm.deals.$get({ query: { ...data, limit: "100" } }, init(options))),
  deal: (data: Entity, options: Init = {}) =>
    readResult(api.crm.deal.$get({ query: data }, init(options))),
  /** Open deals for the pipeline board in one read, up to the board limit. */
  board: (data: Workspace & { search?: string }, options: Init = {}) =>
    readResult(api.crm.board.$get({ query: data }, init(options))),
  pipeline: (data: Workspace, options: Init = {}) =>
    readResult(api.crm.pipeline.$get({ query: data }, init(options))),
  crmSettings: (data: Workspace, options: Init = {}) =>
    readResult(api.crm.settings.$get({ query: data }, init(options))),
  crmTimeline: (
    data: Entity & {
      mode: CrmTimelineMode;
      beforeOccurredAt?: string;
      beforeEntityId?: string;
    },
    options: Init = {},
  ) => readResult(api.crm.timeline.$get({ query: { ...data, limit: "50" } }, init(options))),
  followUps: (data: Entity, options: Init = {}) =>
    readResult(api.crm["follow-ups"].$get({ query: data }, init(options))),
  activity: (
    data: Entity & { before?: { createdAt: string; id: string } | null },
    options: Init = {},
  ) =>
    readResult(
      api.context.activity.$get(
        {
          query: {
            organizationId: data.organizationId,
            entityId: data.entityId,
            limit: "20",
            beforeCreatedAt: data.before?.createdAt,
            beforeId: data.before?.id,
          },
        },
        init(options),
      ),
    ),
  mutateCrm: (data: CrmWrite) => readResult(api.crm.mutations.$post({ json: data })),

  contactInteractions: (data: Workspace & { contactEntityId: string }, options: Init = {}) =>
    readResult(api.context.interactions.$get({ query: data }, init(options))),
  interactionTimeline: (data: InteractionTimeline, options: Init = {}) =>
    readResult(api.context.interactions.timeline.$get({ query: data }, init(options))),
  interactionDirectory: (data: InteractionDirectory, options: Init = {}) =>
    readResult(
      api.context.interactions.directory.$get(
        { query: interactionDirectoryQuery(data) },
        init(options),
      ),
    ),
  interactionActivity: (data: InteractionPeriod, options: Init = {}) =>
    readResult(api.context.interactions.activity.$get({ query: data }, init(options))),
  interactionSources: (
    organizationId: string,
    interactionEntityIds: string[],
    options: Init = {},
  ) =>
    readResult(
      api.calendar["interaction-sources"].$post(
        {
          json: { organizationId, interactionEntityIds },
        },
        init(options),
      ),
    ),
  /** Connected calendars, for the interactions "Source calendar" filter. */
  calendarSettings: (data: Workspace, options: Init = {}) =>
    readResult(api.calendar.settings.$get({ query: data }, init(options))),
  /** A contact's or company's interaction profile: its title and saved connections. */
  interactionProfile: (data: Entity & { type: "person" | "company" }, options: Init = {}) =>
    readResult(
      api.context.interactions.profile.$get(
        {
          query: { organizationId: data.organizationId, entityId: data.entityId, type: data.type },
        },
        init(options),
      ),
    ),
  interaction: (data: Entity, options: Init = {}) =>
    readResult(api.context.interactions.record.$get({ query: data }, init(options))),
  mutateInteraction: (data: InteractionWrite) =>
    readResult(api.context.interactions.mutations.$post({ json: data })),

  organizationPeople: (data: Workspace, options: Init = {}) =>
    readResult(api.organizations.people.$get({ query: data }, init(options))),
  crmPeople: (data: Workspace, options: Init = {}) =>
    readResult(api.crm.people.$get({ query: data }, init(options))),
  crmGrants: (data: Entity, options: Init = {}) =>
    readResult(api.crm.grants.$get({ query: data }, init(options))),
  related: (
    data: Entity & { group?: RelatedGroup; cursor?: string; limit?: number },
    options: Init = {},
  ) =>
    readResult(
      api.context.related.$get(
        { query: { ...data, limit: data.limit?.toString() } },
        init(options),
      ),
    ),
  /** Opens the record's own discussion, creating it on first use. */
  discussion: (data: Entity) => readResult(api.context.discussion.$post({ json: data })),
  /** The newest 100 messages that reference or discuss a record, oldest first. */
  relatedMessages: async (data: Entity, options: Init = {}) =>
    (
      (await recordRequests.related({ ...data, group: "messages", limit: 100 }, options)).messages
        ?.items ?? []
    ).toReversed(),
  crmFromMessage: (data: CrmFromMessageInput) =>
    readResult(api.crm["from-message"].$post({ json: data })),
};

const createdRecord = z.object({ entityId: z.uuid() });
type Create<T, A> = Omit<Extract<T, { action: A }>, "action" | "organizationId">;

export const createRecord = {
  contact: async (organizationId: string, data: Create<ContactWrite, "createContact">) =>
    createdRecord.parse(
      await recordRequests.mutateContact({ ...data, organizationId, action: "createContact" }),
    ).entityId,
  company: async (organizationId: string, data: Create<CompanyWrite, "createCompany">) =>
    createdRecord.parse(
      await recordRequests.mutateCompany({ ...data, organizationId, action: "createCompany" }),
    ).entityId,
  deal: async (organizationId: string, data: Create<CrmWrite, "createDeal">) =>
    createdRecord.parse(
      await recordRequests.mutateCrm({ ...data, organizationId, action: "createDeal" }),
    ).entityId,
  interaction: async (
    organizationId: string,
    data: Create<InteractionWrite, "createInteraction">,
  ) =>
    createdRecord.parse(
      await recordRequests.mutateInteraction({
        ...data,
        organizationId,
        action: "createInteraction",
      }),
    ).entityId,
};

export type ProjectSummary = Awaited<ReturnType<typeof recordRequests.projects>>[number];
export type ProjectDetail = Awaited<ReturnType<typeof recordRequests.project>>;
export type ProjectTask = ProjectDetail["tasks"][number];
export type ProjectActor = ProjectDetail["actors"][number];
export type ContactDetail = Awaited<ReturnType<typeof recordRequests.contact>>;
export type DealListItem = Awaited<ReturnType<typeof recordRequests.deals>>[number];
export type DealDetail = Awaited<ReturnType<typeof recordRequests.deal>>;
export type Stage = Awaited<ReturnType<typeof recordRequests.pipeline>>[number];
