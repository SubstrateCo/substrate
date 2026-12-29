import type { ActivityPageOptions } from "@substrate/contracts/activity";
import { billingNotice } from "@substrate/contracts/billing";
import type { ContactFromMessage } from "@substrate/contracts/contacts/from-message";
import type { FieldAvailabilityInput } from "@substrate/contracts/objects/availability";
import type { ChangeObjectFieldAvailability } from "@substrate/contracts/objects/fields";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { requireBillingAccess } from "./core/billing/access";
import { billingView } from "./core/billing/repository";
import { connectionRepository } from "./core/connections/repository";
import { verifyDeviceAccessToken } from "./core/devices/credentials";
import { deviceOnlineMs, registerDevice, touchDevice } from "./core/devices/repository";
import {
  RepositoryEffects,
  collectedEffects,
  commit,
  commitWrites,
  effectsFor,
} from "./core/effects";
import type { Committed } from "./core/effects";
import { entityRepository } from "./core/entities/repository";
import { isInTransaction, type DatabaseExecutor } from "./core/executor";
import { linkRepository } from "./core/links/repository";
import { organizationRepository } from "./core/organizations/repository";
import { recordSidebarRepository } from "./core/record-sidebar/repository";
import { RepositoryContext, type ActorScope } from "./core/repository-context";
import { requireDevice, type DeviceIdentity } from "./core/session/device";
import type { SessionIdentity, OwnerSessionIdentity } from "./core/session/identity";
import { ownerSession } from "./core/session/owner";
import { workspaceContext, type ResolvedWorkspace } from "./core/session/workspace";
import { createWorkspaceCache } from "./core/session/workspace-cache";
import { AccessDeniedError } from "./errors";
import { accessRequestRepository } from "./features/access-requests/repository";
import { activityPage, listActivity } from "./features/activity/activity";
import { createDeviceWorkRepository } from "./features/agent-work/device/device-repository";
import { renewLeases } from "./features/agent-work/host/leases/lease";
import { createHostRepository } from "./features/agent-work/host/repository";
import { createAgentWorkReadRepository } from "./features/agent-work/read-repository";
import { createAgentRepository } from "./features/agents/repository";
import { agentWorkAlerts } from "./features/attention/agent-alerts";
import { createFocusRepository } from "./features/attention/focus";
import { accountAttention } from "./features/attention/summary";
import { calendarRepository } from "./features/calendar/repository";
import { companiesRepository } from "./features/contacts/companies";
import { createFromMessage } from "./features/contacts/from-message";
import { contactRecordsRepository } from "./features/contacts/records";
import { contactApplicationRepository } from "./features/contacts/repository";
import { createContextRepository } from "./features/context/service";
import { libraryRepository } from "./features/files/library/library";
import { createAttachmentRepository } from "./features/files/repository";
import { inboxZeroRepository } from "./features/inbox-zero/repository";
import { interfaceRepository } from "./features/interfaces/repository";
import { createResolvedMeetingRepository } from "./features/meetings/repository";
import {
  createResolvedMeetingRingRepository,
  hasPendingMeetingRings,
} from "./features/meetings/rings/rings";
import { createMessagingRepository } from "./features/messaging/service";
import { recentShareChannels } from "./features/messaging/share-targets";
import {
  readSharingInvitation,
  declineSharingInvitation,
} from "./features/messaging/sharing/invitations";
import { disconnectOrganizationMessaging } from "./features/messaging/sharing/organization-connections";
import {
  createSharingService,
  createSharingRepository,
} from "./features/messaging/sharing/service";
import {
  accountNotificationRepository,
  notificationPreferencesRepository,
} from "./features/notifications/preferences/preferences";
import { pushSubscriptionRepository } from "./features/notifications/push/push";
import { createFeedRepository } from "./features/notifications/service";
import { readFieldAvailability } from "./features/objects/availability-read";
import { changeObjectFieldAvailability } from "./features/objects/field-availability";
import { readFieldManagement } from "./features/objects/field-management";
import { relationsRepository } from "./features/objects/relations";
import { projectRepository } from "./features/projects/repository";
import { resourceRepository } from "./features/resources/repository";
import { resourcePermissionRepository } from "./features/resources/sharing";
import { archiveTable } from "./features/tables/lifecycle";
import { tablesRepository } from "./features/tables/repository";
import { taskRepository } from "./features/tasks/repository";

/** Reads any record's activity. Message events show to the scope's person when it has one. */
function activityRepository(context: RepositoryContext) {
  return {
    list: async (entityId: string, options?: ActivityPageOptions) =>
      activityPage(await listActivity(context, entityId, options)),
  };
}

type Lazy<T extends Record<string, () => object>> = {
  [K in keyof T]: ReturnType<T[K]>;
};

function lazy<T extends Record<string, () => object>>(factories: T): Lazy<T> {
  const target = {};
  for (const [key, create] of Object.entries(factories)) {
    let value: object | undefined;
    Object.defineProperty(target, key, {
      enumerable: true,
      get() {
        value ??= create();
        return value;
      },
    });
  }
  // SAFETY: every key of factories gets an own getter returning ReturnType<T[K]>.
  return target as Lazy<T>;
}

async function runTransaction<T>(
  db: DatabaseExecutor,
  work: (tx: DatabaseExecutor, effects?: RepositoryEffects) => Promise<T>,
): Promise<Committed<T>> {
  if (!isInTransaction(db)) return commit(db, work);
  const effects = new RepositoryEffects();
  const result = await db.transaction((tx) => work(tx, effects));
  collectedEffects(db)?.merge(effects);
  return effects.committed(result);
}

function actorDomainFactories(context: RepositoryContext) {
  return {
    relations: () => relationsRepository(context),
    contacts: () => contactApplicationRepository(context),
    companies: () => companiesRepository(context),
    entities: () => entityRepository(context),
    links: () => linkRepository(context),
    permissions: () => resourcePermissionRepository(context),
    projects: () => projectRepository(context),
    tasks: () => taskRepository(context),
    contactRecords: () => contactRecordsRepository(context),
    calendar: () => calendarRepository(context),
    interfaces: () => interfaceRepository(context),
    tables: () => ({
      ...tablesRepository(context),
      archive: (tableId: string, archived: boolean) => archiveTable(context, tableId, archived),
    }),
    library: () => libraryRepository(context),
    activity: () => activityRepository(context),
    recordSidebar: () => recordSidebarRepository(context),
    inboxZero: () => inboxZeroRepository(context),
  };
}

function workspaceDomainFactories(
  context: RepositoryContext,
  identity: SessionIdentity,
  resolved: ResolvedWorkspace,
) {
  return {
    ...actorDomainFactories(context),
    messaging: () => createMessagingRepository(context.db, identity, resolved),
    meetings: () => createResolvedMeetingRepository(context.db, identity, resolved),
    meetingRings: () => createResolvedMeetingRingRepository(context.db, identity, resolved),
    resources: () => resourceRepository(context),
    fieldManagement: () => ({
      get: (input: FieldAvailabilityInput) => readFieldManagement(context, input),
      change: (input: ChangeObjectFieldAvailability) =>
        changeObjectFieldAvailability(context, input),
    }),
    context: () => createContextRepository(context, identity),
    sharing: () => createSharingRepository(context.db, identity, resolved),
    feed: () => createFeedRepository(context, identity),
    focus: () => createFocusRepository(context, identity, resolved.admin),
    accessRequests: () => accessRequestRepository(context),
    notificationPreferences: () => notificationPreferencesRepository(context, identity),
    files: () => createAttachmentRepository(context),
    agentWork: () => createAgentWorkReadRepository(context, identity),
    organizations: () => organizationRepository(context, identity),
    connections: () => {
      const connections = connectionRepository(context.db, identity, resolved);
      return {
        ...connections,
        disconnect: (id: string) =>
          disconnectOrganizationMessaging(context.db, identity, id, () =>
            connections.disconnect(id),
          ),
      };
    },
    contactFromMessage: () => ({
      create: (input: ContactFromMessage) => createFromMessage(context, identity, input),
    }),
  };
}

type WorkspaceRepositories = Lazy<ReturnType<typeof workspaceDomainFactories>> & {
  transaction: <T>(
    work: (repositories: WorkspaceRepositories) => Promise<T>,
  ) => Promise<Committed<T>>;
};

function workspaceRepositories(
  context: RepositoryContext,
  identity: SessionIdentity,
  resolved: ResolvedWorkspace,
): WorkspaceRepositories {
  return lazy({
    ...workspaceDomainFactories(context, identity, resolved),
    transaction:
      () =>
      <T>(work: (repositories: WorkspaceRepositories) => Promise<T>) =>
        runTransaction(context.db, async (tx, effects) => {
          const next = await workspaceContext(tx, identity);
          const txContext = effects
            ? new RepositoryContext(tx, next.context.scope, effects)
            : next.context;
          return work(workspaceRepositories(txContext, identity, next));
        }),
  });
}

/**
 * A desktop coming online changes its agents' status and the agents list: the owner's views read
 * them again. No host acts on it.
 */
function deviceOnlineHint(db: DatabaseExecutor, userId: string) {
  effectsFor(db).hint({
    audience: realtimeKeys.user(userId),
    domain: "agent-work",
    scope: "devices",
  });
}

async function touchHost(db: DatabaseExecutor, userId: string, installationId: string) {
  // The device as it was before this heartbeat.
  const device = await touchDevice(db, userId, installationId);
  await renewLeases(db, device.id);
  if (device.lastSeenAt.getTime() <= Date.now() - deviceOnlineMs) deviceOnlineHint(db, userId);
  return device;
}

function ownerRepositories(db: DatabaseExecutor, owner: Readonly<OwnerSessionIdentity>) {
  function domain<T extends object, Reads extends keyof T>(
    create: (db: DatabaseExecutor) => T,
    reads: readonly Reads[],
  ) {
    return commitWrites(create(db), reads, (work) =>
      commit(db, async (tx) => {
        await ownerSession(tx, owner);
        return work(create(tx));
      }),
    );
  }
  const devices = (db: DatabaseExecutor) => ({
    register: async (input: Parameters<typeof registerDevice>[2]) => {
      const device = await registerDevice(db, owner.userId, input);
      deviceOnlineHint(db, owner.userId);
      return device;
    },
  });
  const sharing = (db: DatabaseExecutor) => ({
    invitation: (id: string) => readSharingInvitation(db, owner.userId, id),
    decline: (id: string) => declineSharingInvitation(db, owner.userId, id),
    accept: (id: string, organizationId: string) =>
      createSharingService(db, { userId: owner.userId, organizationId }).accept(id),
  });
  return {
    recentShareChannels: () => recentShareChannels(db, owner.userId),
    attention: () => accountAttention(db, owner.userId),
    agentAlerts: () => agentWorkAlerts(db, owner.userId),
    notifications: domain(
      (db: DatabaseExecutor) => accountNotificationRepository(db, owner.userId),
      ["get"],
    ),
    push: domain(
      (db: DatabaseExecutor) => pushSubscriptionRepository(db, owner.userId),
      ["visible"],
    ),
    agents: domain(
      (db: DatabaseExecutor) =>
        createAgentRepository(db, owner.userId, owner.installationId, owner.organizationId),
      ["list", "listDevices"],
    ),
    devices: domain(devices, []),
    sharing: domain(sharing, ["invitation"]),
  };
}

export class ActorRepositories {
  private readonly repositoryContext: RepositoryContext;
  private readonly domains;

  constructor(
    db: DatabaseExecutor,
    scope: ActorScope,
    effects: RepositoryEffects | null = collectedEffects(db) ?? null,
  ) {
    this.repositoryContext = new RepositoryContext(db, scope, effects);
    this.domains = lazy(actorDomainFactories(this.repositoryContext));
  }

  get relations() {
    return this.domains.relations;
  }
  get contacts() {
    return this.domains.contacts;
  }
  get companies() {
    return this.domains.companies;
  }
  get entities() {
    return this.domains.entities;
  }
  get links() {
    return this.domains.links;
  }
  get permissions() {
    return this.domains.permissions;
  }
  get projects() {
    return this.domains.projects;
  }
  get tasks() {
    return this.domains.tasks;
  }
  get contactRecords() {
    return this.domains.contactRecords;
  }
  get calendar() {
    return this.domains.calendar;
  }
  get tables() {
    return this.domains.tables;
  }
  get interfaces() {
    return this.domains.interfaces;
  }
  get library() {
    return this.domains.library;
  }
  get activity() {
    return this.domains.activity;
  }
  get recordSidebar() {
    return this.domains.recordSidebar;
  }
  get inboxZero() {
    return this.domains.inboxZero;
  }

  transaction<T>(work: (repositories: ActorRepositories) => Promise<T>): Promise<Committed<T>> {
    return runTransaction(this.repositoryContext.db, (tx, effects) =>
      work(new ActorRepositories(tx, this.repositoryContext.scope, effects)),
    );
  }
}

function standalone(db: DatabaseExecutor, identity: SessionIdentity, resolved: ResolvedWorkspace) {
  const repositories = workspaceRepositories(resolved.context, identity, resolved);
  const transaction = <T>(work: (repositories: WorkspaceRepositories) => Promise<T>) =>
    commit(db, async (tx) => {
      const current = await workspaceContext(tx, identity);
      return work(workspaceRepositories(current.context, identity, current));
    });
  function domain<
    K extends Exclude<keyof WorkspaceRepositories, "transaction" | "contactFromMessage">,
    R extends keyof WorkspaceRepositories[K],
  >(key: K, reads: readonly R[]) {
    return () =>
      commitWrites(repositories[key], reads, (work) => transaction((tx) => work(tx[key])));
  }
  return lazy({
    billing: () => ({
      view: () => billingView(db, identity),
      /** From the facts the workspace resolution already read: no statement. */
      notice: () => billingNotice(resolved.billing, new Date()),
    }),
    meetings: domain("meetings", ["verifyAccess", "snapshot", "summaries"]),
    meetingRings: () => {
      const meetingRings = domain("meetingRings", [])();
      return {
        ...meetingRings,
        inbox: async () => {
          if (identity.actorEntityId) throw new AccessDeniedError();
          if (
            !(await hasPendingMeetingRings(
              db,
              identity.organizationId,
              resolved.context.scope.actorEntityId,
            ))
          )
            return { result: { rings: [] }, hints: [] };
          return meetingRings.inbox();
        },
      };
    },
    resources: domain("resources", ["list"]),
    fieldAvailability: () => (input: FieldAvailabilityInput) =>
      readFieldAvailability(resolved.context, input),
    fieldManagement: domain("fieldManagement", ["get"]),
    relations: domain("relations", ["get", "people"]),
    recordSidebar: domain("recordSidebar", ["get"]),
    inboxZero: domain("inboxZero", ["list"]),
    tables: domain("tables", [
      "list",
      "relationships",
      "columnsOfTables",
      "get",
      "query",
      "getRow",
      "row",
      "availableActors",
      "workspaceActors",
    ]),
    interfaces: domain("interfaces", ["list", "get", "forViewer", "previewShare"]),
    library: domain("library", ["list", "get", "content", "access"]),
    contacts: domain("contacts", [
      "get",
      "getDetail",
      "list",
      "findByIdentifier",
      "listContacts",
      "contactListPage",
      "getContact",
    ]),
    companies: domain("companies", ["listCompanies", "companyListPage", "getCompany"]),
    contactRecords: domain("contactRecords", ["followUps", "requireExportAccess"]),
    calendar: domain("calendar", ["settings", "events", "event", "contactMeetings"]),
    entities: domain("entities", ["get"]),
    links: domain("links", ["list"]),
    permissions: domain("permissions", []),
    projects: domain("projects", [
      "previewRevocation",
      "get",
      "getPicture",
      "assignableActors",
      "getDetail",
      "getTasks",
      "getTaskInspector",
      "taskDestinations",
      "taskConfiguration",
      "archivedTasks",
      "list",
      "exportStart",
    ]),
    tasks: domain("tasks", ["get", "getLocation", "list", "listLinks", "exportPage", "assigned"]),
    messaging: domain("messaging", [
      "listConversations",
      "listMembers",
      "unreadCounts",
      "threadFollowing",
      "deleteImpact",
      "listManagedConversations",
      "listManagedMembers",
      "listMessages",
      "listMessagePreview",
      "listThreadPreview",
      "sentMessageRow",
      "listMessageTimes",
      "messageSummary",
      "listLinkSources",
      "getProfile",
      "listReactions",
      "listDiscussionAgents",
      "listSidebarSections",
    ]),
    context: domain("context", [
      "messagePage",
      "related",
      "findDiscussion",
      "recordFollowing",
      "messageTarget",
      "messageTargets",
      "messageLocation",
      "search",
      "recordLabels",
    ]),
    sharing: domain("sharing", ["list", "listConversations"]),
    feed: domain("feed", ["list", "groups", "groupEvents", "hasUnread"]),
    focus: domain("focus", ["list"]),
    accessRequests: domain("accessRequests", ["list"]),
    activity: domain("activity", ["list"]),
    notificationPreferences: domain("notificationPreferences", ["workspace", "conversation"]),
    files: domain("files", ["list", "listTaskSource", "content", "messageContent"]),
    organizations: domain("organizations", [
      "summary",
      "people",
      "pendingInvitation",
      "apps",
      "featureFlags",
    ]),
    connections: domain("connections", ["list"]),
    agentWork: domain("agentWork", [
      "listConversationRequests",
      "listNeedsYou",
      "listStatus",
      "agentActivity",
      "conversationWork",
      "turn",
      "listRoutines",
      "listSubscriptions",
    ]),
    transaction: () => transaction,
  });
}

export function createRepositories(
  db: DatabaseExecutor,
  options: {
    workspaceCacheMs?: number;
    now?: () => number;
  } = {},
) {
  const workspaces = createWorkspaceCache(db, options.workspaceCacheMs ?? 0, options.now);
  const built = new WeakMap<ResolvedWorkspace, ReturnType<typeof standalone>>();
  const clock = () => new Date(options.now?.() ?? Date.now());
  return {
    forgetWorkspaces: (filter?: { userId?: string; organizationId?: string }) =>
      workspaces.forget(filter),
    authenticateDevice: (token: string) => verifyDeviceAccessToken(db, token),
    async forDeviceSession(identity: DeviceIdentity) {
      const device = await requireDevice(db, identity, clock());
      const resolved = Object.freeze({ ...identity, deviceId: device.id });
      return {
        catalog: () =>
          createAgentRepository(
            db,
            resolved.userId,
            resolved.installationId,
            resolved.organizationId,
          ).list(),
        agentWork: createDeviceWorkRepository(db, resolved),
        host: createHostRepository(db, resolved),
      };
    },
    async forOwnerSession(identity: OwnerSessionIdentity) {
      return ownerRepositories(db, await ownerSession(db, identity));
    },
    /**
     * The owner repositories of a session whose verified email the caller has read in this
     * request, without reading it again. Writes still check the owner inside their transaction.
     */
    forVerifiedOwner(identity: OwnerSessionIdentity) {
      return ownerRepositories(db, Object.freeze({ ...identity }));
    },
    /** The desktop heartbeat only writes, so it checks the owner once, inside its transaction. */
    forOwnerDevices(identity: OwnerSessionIdentity) {
      return {
        touch: (installationId: string) =>
          commit(db, async (tx) => {
            await ownerSession(tx, identity);
            return touchHost(tx, identity.userId, installationId);
          }),
      };
    },
    /**
     * A member's workspace. A locked workspace throws `BillingRequiredError`, unless the caller is
     * one of the few things a locked workspace still allows (`allowLocked`), such as billing. The
     * check runs on every call, also on a cached workspace, so a trial that ends locks at once.
     */
    async forSession(identity: SessionIdentity, access: { allowLocked?: boolean } = {}) {
      const resolved = await workspaces.resolve(identity);
      if (!access.allowLocked) requireBillingAccess(resolved.billing, clock());
      // A cached workspace keeps its repositories: they hold no state of their own, and the cache
      // entry's lifetime and forgetting already bound them.
      const kept = built.get(resolved);
      if (kept) return kept;
      const repositories = standalone(db, Object.freeze({ ...identity }), resolved);
      built.set(resolved, repositories);
      return repositories;
    },
  };
}
