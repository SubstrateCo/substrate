import type { ActivityPageOptions } from "@substrate/contracts/activity";
import { billingNotice } from "@substrate/contracts/billing";
import type { ContactFromMessageInput } from "@substrate/contracts/contacts/from-message";
import type { CrmFromMessageInput } from "@substrate/contracts/crm/from-message";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { requireBillingAccess } from "./core/billing/access";
import { billingView } from "./core/billing/repository";
import { connectionRepository } from "./core/connections/repository";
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
import { permissionRepository } from "./core/permissions/repository";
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
import { createContactFromMessageInContext } from "./features/contacts/from-message";
import { contactRecordsRepository } from "./features/contacts/records";
import { contactApplicationRepository } from "./features/contacts/repository";
import { contextContactInteractionRepository } from "./features/context/interactions/contact-interactions";
import { createContextRepository } from "./features/context/service";
import { createCrmFromMessageInContext } from "./features/crm/from-message";
import { crmRepository } from "./features/crm/repository";
import { libraryRepository } from "./features/files/library/library";
import { createAttachmentRepository } from "./features/files/repository";
import { interfacesRepository } from "./features/interfaces/repository";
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
import { changeResourceAccess } from "./features/notifications/access-changes";
import {
  accountNotificationRepository,
  notificationPreferencesRepository,
} from "./features/notifications/preferences/preferences";
import { pushSubscriptionRepository } from "./features/notifications/push/push";
import { createFeedRepository } from "./features/notifications/service";
import { projectRepository } from "./features/projects/repository";
import { resourceRepository } from "./features/resources/repository";
import { tablesRepository } from "./features/tables/repository";
import { taskRepository } from "./features/tasks/repository";

/** Reads any record's activity. Message events show to the scope's person when it has one. */
function activityRepository(context: RepositoryContext) {
  return {
    list: async (entityId: string, options?: ActivityPageOptions) =>
      activityPage(await listActivity(context, entityId, options)),
  };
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
  protected readonly repositoryContext;
  private _contacts?: ReturnType<typeof contactApplicationRepository>;
  private _companies?: ReturnType<typeof companiesRepository>;
  private _contactInteractions?: ReturnType<typeof contextContactInteractionRepository>;
  private _entities?: ReturnType<typeof entityRepository>;
  private _links?: ReturnType<typeof linkRepository>;
  private _permissions?: ReturnType<typeof permissionRepository>;
  private _projects?: ReturnType<typeof projectRepository>;
  private _tasks?: ReturnType<typeof taskRepository>;
  private _crm?: ReturnType<typeof crmRepository>;
  private _contactRecords?: ReturnType<typeof contactRecordsRepository>;
  private _calendar?: ReturnType<typeof calendarRepository>;
  private _tables?: ReturnType<typeof tablesRepository>;
  private _interfaces?: ReturnType<typeof interfacesRepository>;
  private _library?: ReturnType<typeof libraryRepository>;
  private _activity?: ReturnType<typeof activityRepository>;

  constructor(
    protected readonly db: DatabaseExecutor,
    scope: ActorScope,
    effects: RepositoryEffects | null = collectedEffects(db) ?? null,
  ) {
    this.repositoryContext = new RepositoryContext(db, scope, effects);
  }

  get contacts() {
    return (this._contacts ??= contactApplicationRepository(this.repositoryContext));
  }
  get companies() {
    return (this._companies ??= companiesRepository(this.repositoryContext));
  }
  get contactInteractions() {
    return (this._contactInteractions ??= contextContactInteractionRepository(
      this.repositoryContext,
    ));
  }
  get entities() {
    return (this._entities ??= entityRepository(this.repositoryContext));
  }
  get links() {
    return (this._links ??= linkRepository(this.repositoryContext));
  }
  get permissions() {
    return (this._permissions ??= permissionRepository(
      this.repositoryContext,
      changeResourceAccess,
    ));
  }
  get projects() {
    return (this._projects ??= projectRepository(this.repositoryContext));
  }
  get tasks() {
    return (this._tasks ??= taskRepository(this.repositoryContext));
  }
  get crm() {
    return (this._crm ??= crmRepository(this.repositoryContext));
  }
  get contactRecords() {
    return (this._contactRecords ??= contactRecordsRepository(this.repositoryContext));
  }
  get calendar() {
    return (this._calendar ??= calendarRepository(this.repositoryContext));
  }
  get tables() {
    return (this._tables ??= tablesRepository(this.repositoryContext));
  }
  get interfaces() {
    return (this._interfaces ??= interfacesRepository(this.repositoryContext));
  }
  get library() {
    return (this._library ??= libraryRepository(this.repositoryContext));
  }
  get activity() {
    return (this._activity ??= activityRepository(this.repositoryContext));
  }

  async transaction<T>(
    work: (repositories: ActorRepositories) => Promise<T>,
  ): Promise<Committed<T>> {
    if (!isInTransaction(this.db))
      return commit(this.db, (tx) =>
        work(new ActorRepositories(tx, this.repositoryContext.scope, collectedEffects(tx) ?? null)),
      );
    const effects = new RepositoryEffects();
    const result = await this.db.transaction((tx) =>
      work(new ActorRepositories(tx, this.repositoryContext.scope, effects)),
    );
    collectedEffects(this.repositoryContext.db)?.merge(effects);
    return effects.committed(result);
  }
}

class WorkspaceRepositories extends ActorRepositories {
  private _meetings?: ReturnType<typeof createResolvedMeetingRepository>;
  private _meetingRings?: ReturnType<typeof createResolvedMeetingRingRepository>;
  private _resources?: ReturnType<typeof resourceRepository>;
  private _messaging?: ReturnType<typeof createMessagingRepository>;
  private _context?: ReturnType<typeof createContextRepository>;
  private _sharing?: ReturnType<typeof createSharingRepository>;
  private _feed?: ReturnType<typeof createFeedRepository>;
  private _focus?: ReturnType<typeof createFocusRepository>;
  private _accessRequests?: ReturnType<typeof accessRequestRepository>;
  private _notificationPreferences?: ReturnType<typeof notificationPreferencesRepository>;
  private _files?: ReturnType<typeof createAttachmentRepository>;
  private _agentWork?: ReturnType<typeof createAgentWorkReadRepository>;
  private _organizations?: ReturnType<typeof organizationRepository>;
  private _connections?: ReturnType<typeof connectionRepository>;
  private _contactFromMessage?: {
    create: (
      input: ContactFromMessageInput,
    ) => ReturnType<typeof createContactFromMessageInContext>;
  };
  private _crmFromMessage?: {
    create: (input: CrmFromMessageInput) => ReturnType<typeof createCrmFromMessageInContext>;
  };

  constructor(
    private readonly workspaceContext: RepositoryContext,
    private readonly identity: SessionIdentity,
    private readonly resolved: ResolvedWorkspace,
    private readonly inTransaction = false,
  ) {
    super(
      workspaceContext.db,
      workspaceContext.scope,
      collectedEffects(workspaceContext.db) ?? null,
    );
  }

  get messaging() {
    return (this._messaging ??= createMessagingRepository(
      this.workspaceContext.db,
      this.identity,
      this.resolved,
    ));
  }
  get meetings() {
    return (this._meetings ??= createResolvedMeetingRepository(
      this.workspaceContext.db,
      this.identity,
      this.resolved,
      this.inTransaction,
    ));
  }
  get meetingRings() {
    return (this._meetingRings ??= createResolvedMeetingRingRepository(
      this.workspaceContext.db,
      this.identity,
      this.resolved,
      this.inTransaction,
    ));
  }
  get resources() {
    return (this._resources ??= resourceRepository(this.workspaceContext));
  }
  get context() {
    return (this._context ??= createContextRepository(this.workspaceContext, this.identity));
  }
  get sharing() {
    return (this._sharing ??= createSharingRepository(
      this.workspaceContext.db,
      this.identity,
      this.resolved,
    ));
  }
  get feed() {
    return (this._feed ??= createFeedRepository(this.workspaceContext, this.identity));
  }
  get focus() {
    return (this._focus ??= createFocusRepository(
      this.workspaceContext,
      this.identity,
      this.resolved.admin,
    ));
  }
  get accessRequests() {
    return (this._accessRequests ??= accessRequestRepository(this.workspaceContext));
  }
  get notificationPreferences() {
    return (this._notificationPreferences ??= notificationPreferencesRepository(
      this.workspaceContext,
      this.identity,
    ));
  }
  get files() {
    return (this._files ??= createAttachmentRepository(this.workspaceContext));
  }
  get agentWork() {
    return (this._agentWork ??= createAgentWorkReadRepository(
      this.workspaceContext,
      this.identity,
    ));
  }
  get organizations() {
    return (this._organizations ??= organizationRepository(this.workspaceContext, this.identity));
  }
  get connections() {
    if (!this._connections) {
      const connections = connectionRepository(this.workspaceContext.db, this.identity);
      this._connections = {
        ...connections,
        disconnect: (id: string) =>
          disconnectOrganizationMessaging(this.workspaceContext.db, this.identity, id, () =>
            connections.disconnect(id),
          ),
      };
    }
    return this._connections;
  }
  get contactFromMessage() {
    return (this._contactFromMessage ??= {
      create: (input: ContactFromMessageInput) =>
        createContactFromMessageInContext(this.workspaceContext, this.identity, input),
    });
  }
  get crmFromMessage() {
    return (this._crmFromMessage ??= {
      create: (input: CrmFromMessageInput) =>
        createCrmFromMessageInContext(this.workspaceContext, this.identity, input),
    });
  }

  override async transaction<T>(
    work: (repositories: WorkspaceRepositories) => Promise<T>,
  ): Promise<Committed<T>> {
    if (!isInTransaction(this.db))
      return commit(this.db, async (tx) => {
        const resolved = await workspaceContext(tx, this.identity);
        return work(new WorkspaceRepositories(resolved.context, this.identity, resolved, true));
      });
    const effects = new RepositoryEffects();
    const result = await this.db.transaction(async (tx) => {
      const resolved = await workspaceContext(tx, this.identity);
      const { context } = resolved;
      return work(
        new WorkspaceRepositories(
          new RepositoryContext(tx, context.scope, effects),
          this.identity,
          resolved,
          true,
        ),
      );
    });
    collectedEffects(this.repositoryContext.db)?.merge(effects);
    return effects.committed(result);
  }
}

function standalone(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  repositories: WorkspaceRepositories,
  resolved: ResolvedWorkspace,
) {
  const transaction = <T>(work: (repositories: WorkspaceRepositories) => Promise<T>) =>
    commit(db, async (tx) => {
      const current = await workspaceContext(tx, identity);
      return work(new WorkspaceRepositories(current.context, identity, current, true));
    });
  function domain<
    K extends Exclude<
      keyof WorkspaceRepositories,
      "transaction" | "crmFromMessage" | "contactFromMessage"
    >,
    R extends keyof WorkspaceRepositories[K],
  >(key: K, reads: readonly R[]) {
    return commitWrites(repositories[key], reads, (work) => transaction((tx) => work(tx[key])));
  }
  const meetingRings = domain("meetingRings", []);
  return {
    billing: {
      view: () => billingView(db, identity),
      /** From the facts the workspace resolution already read: no statement. */
      notice: () => billingNotice(resolved.billing, new Date()),
    },
    meetings: domain("meetings", ["verifyAccess", "snapshot", "summaries"]),
    meetingRings: {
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
    },
    resources: domain("resources", ["list"]),
    tables: domain("tables", [
      "list",
      "columnsOfTables",
      "get",
      "query",
      "getRow",
      "row",
      "availableActors",
      "workspaceActors",
    ]),
    interfaces: domain("interfaces", ["list", "get", "people", "requireVersion"]),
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
    crm: domain("crm", [
      "pipeline",
      "listDeals",
      "dealListPage",
      "boardDeals",
      "getDeal",
      "report",
      "reportDeals",
      "people",
      "grants",
      "followUps",
      "ownedDeals",
      "settings",
      "timeline",
      "requireExportAccess",
    ]),
    contactRecords: domain("contactRecords", ["followUps", "timeline", "requireExportAccess"]),
    calendar: domain("calendar", [
      "settings",
      "events",
      "event",
      "contactMeetings",
      "interactionSourceEvents",
    ]),
    contactInteractions: domain("contactInteractions", [
      "get",
      "listForContact",
      "listInteractions",
      "workspaceActivity",
      "workspaceTimeline",
      "workspaceDirectory",
      "workspaceRecord",
      "workspaceProfile",
    ]),
    entities: domain("entities", ["get"]),
    links: domain("links", ["list"]),
    permissions: domain("permissions", []),
    projects: domain("projects", [
      "get",
      "getPicture",
      "assignableActors",
      "getDetail",
      "getTasks",
      "getTaskInspector",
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
    transaction,
  };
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
    async forDeviceSession(identity: DeviceIdentity) {
      const device = await requireDevice(db, identity, clock());
      const resolved = Object.freeze({ ...identity, deviceId: device.id });
      return {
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
      const session = Object.freeze({ ...identity });
      const repositories = standalone(
        db,
        session,
        new WorkspaceRepositories(resolved.context, session, resolved),
        resolved,
      );
      built.set(resolved, repositories);
      return repositories;
    },
  };
}
