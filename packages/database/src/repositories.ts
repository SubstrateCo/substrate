import type { ActivityPageOptions } from "@substrate/contracts/activity";
import type { CrmFromMessageInput } from "@substrate/contracts/crm/from-message";

import { connectionRepository } from "./core/connections/repository";
import { registerDevice, touchDevice } from "./core/devices/repository";
import { RepositoryEffects, collectedEffects, commit, commitWrites } from "./core/effects";
import type { Committed } from "./core/effects";
import { entityRepository } from "./core/entities/repository";
import type { DatabaseExecutor } from "./core/executor";
import { linkRepository } from "./core/links/repository";
import { organizationRepository } from "./core/organizations/repository";
import { permissionRepository } from "./core/permissions/repository";
import { RepositoryContext, type ActorScope } from "./core/repository-context";
import { requireDevice, type DeviceIdentity } from "./core/session/device";
import type { SessionIdentity, OwnerSessionIdentity } from "./core/session/identity";
import { ownerSession } from "./core/session/owner";
import { workspaceContext, type ResolvedWorkspace } from "./core/session/workspace";
import { createWorkspaceCache } from "./core/session/workspace-cache";
import { activityPage, listActivity } from "./features/activity/activity";
import { createDeviceWorkRepository } from "./features/agent-work/device-repository";
import { renewLeases } from "./features/agent-work/host/lease";
import { createHostRepository } from "./features/agent-work/host/repository";
import { createAgentWorkReadRepository } from "./features/agent-work/read-repository";
import { createAgentRepository } from "./features/agents/repository";
import { accountAttention } from "./features/attention/summary";
import { calendarRepository } from "./features/calendar/repository";
import { companiesRepository } from "./features/contacts/companies";
import { contactApplicationRepository } from "./features/contacts/repository";
import { contextContactInteractionRepository } from "./features/context/interactions/contact-interactions";
import { createContextRepository } from "./features/context/service";
import { createCrmFromMessageInContext } from "./features/crm/from-message";
import { crmRepository } from "./features/crm/repository";
import { libraryRepository } from "./features/files/library";
import { createAttachmentRepository } from "./features/files/repository";
import { interfacesRepository } from "./features/interfaces/repository";
import { createMessagingRepository } from "./features/messaging/service";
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
} from "./features/notifications/preferences";
import { pushSubscriptionRepository } from "./features/notifications/push";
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

async function touchHost(db: DatabaseExecutor, userId: string, installationId: string) {
  const device = await touchDevice(db, userId, installationId);
  await renewLeases(db, device.id);
  return device;
}

export class ActorRepositories {
  readonly contacts;
  readonly companies;
  readonly contactInteractions;
  readonly entities;
  readonly links;
  readonly permissions;
  readonly projects;
  readonly tasks;
  readonly crm;
  readonly calendar;
  readonly tables;
  readonly interfaces;
  readonly library;
  readonly activity;
  protected readonly repositoryContext;

  constructor(
    protected readonly db: DatabaseExecutor,
    scope: ActorScope,
    effects?: RepositoryEffects,
  ) {
    this.repositoryContext = new RepositoryContext(db, scope, effects);
    this.contacts = contactApplicationRepository(this.repositoryContext);
    this.companies = companiesRepository(this.repositoryContext);
    this.contactInteractions = contextContactInteractionRepository(this.repositoryContext);
    this.entities = entityRepository(this.repositoryContext);
    this.links = linkRepository(this.repositoryContext);
    this.permissions = permissionRepository(this.repositoryContext);
    this.projects = projectRepository(this.repositoryContext);
    this.tasks = taskRepository(this.repositoryContext);
    this.crm = crmRepository(this.repositoryContext);
    this.calendar = calendarRepository(this.repositoryContext);
    this.tables = tablesRepository(this.repositoryContext);
    this.interfaces = interfacesRepository(this.repositoryContext);
    this.library = libraryRepository(this.repositoryContext);
    this.activity = activityRepository(this.repositoryContext);
  }

  async transaction<T>(
    work: (repositories: ActorRepositories) => Promise<T>,
  ): Promise<Committed<T>> {
    const effects = new RepositoryEffects();
    const result = await this.db.transaction((tx) =>
      work(new ActorRepositories(tx, this.repositoryContext.scope, effects)),
    );
    collectedEffects(this.repositoryContext.db)?.merge(effects);
    return effects.committed(result);
  }
}

class WorkspaceRepositories extends ActorRepositories {
  readonly resources;
  readonly messaging;
  readonly context;
  readonly sharing;
  readonly feed;
  readonly notificationPreferences;
  readonly files;
  readonly agentWork;
  readonly organizations;
  readonly connections;
  readonly crmFromMessage;

  constructor(
    context: RepositoryContext,
    private readonly identity: SessionIdentity,
    resolved: ResolvedWorkspace,
  ) {
    super(context.db, context.scope, collectedEffects(context.db));
    this.messaging = createMessagingRepository(context.db, identity, resolved);
    this.resources = resourceRepository(context);
    this.context = createContextRepository(context, identity);
    this.sharing = createSharingRepository(context.db, identity, resolved);
    this.feed = createFeedRepository(context, identity);
    this.notificationPreferences = notificationPreferencesRepository(context, identity);
    this.files = createAttachmentRepository(context);
    this.agentWork = createAgentWorkReadRepository(context, identity);
    this.organizations = organizationRepository(context, identity);
    const connections = connectionRepository(context.db, identity);
    this.connections = {
      ...connections,
      disconnect: (id: string) =>
        disconnectOrganizationMessaging(context.db, identity, id, () => connections.disconnect(id)),
    };
    this.crmFromMessage = {
      create: (input: CrmFromMessageInput) =>
        createCrmFromMessageInContext(context, identity, input),
    };
  }

  override async transaction<T>(
    work: (repositories: WorkspaceRepositories) => Promise<T>,
  ): Promise<Committed<T>> {
    const effects = new RepositoryEffects();
    const result = await this.db.transaction(async (tx) => {
      const resolved = await workspaceContext(tx, this.identity);
      const { context } = resolved;
      return work(
        new WorkspaceRepositories(
          new RepositoryContext(tx, context.scope, effects),
          this.identity,
          resolved,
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
) {
  const transaction = <T>(work: (repositories: WorkspaceRepositories) => Promise<T>) =>
    commit(db, async (tx) => {
      const resolved = await workspaceContext(tx, identity);
      return work(new WorkspaceRepositories(resolved.context, identity, resolved));
    });
  function domain<
    K extends
      | "contacts"
      | "companies"
      | "resources"
      | "crm"
      | "calendar"
      | "tables"
      | "interfaces"
      | "library"
      | "contactInteractions"
      | "entities"
      | "links"
      | "permissions"
      | "projects"
      | "tasks"
      | "messaging"
      | "context"
      | "sharing"
      | "feed"
      | "activity"
      | "notificationPreferences"
      | "files"
      | "organizations"
      | "connections"
      | "agentWork",
    R extends keyof WorkspaceRepositories[K],
  >(key: K, reads: readonly R[]) {
    return commitWrites(repositories[key], reads, (work) => transaction((tx) => work(tx[key])));
  }
  return {
    resources: domain("resources", ["list"]),
    tables: domain("tables", ["list", "get", "query", "getRow", "rowLocation", "availableActors"]),
    interfaces: domain("interfaces", ["list", "get", "people", "requireVersion"]),
    library: domain("library", ["list", "get", "content", "access"]),
    contacts: domain("contacts", [
      "get",
      "getDetail",
      "list",
      "findByIdentifier",
      "listContacts",
      "getContact",
    ]),
    companies: domain("companies", ["listCompanies", "getCompany"]),
    crm: domain("crm", [
      "pipeline",
      "listDeals",
      "getDeal",
      "report",
      "reportDeals",
      "people",
      "grants",
      "followUps",
      "settings",
      "timeline",
      "requireExportAccess",
    ]),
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
      "list",
      "exportStart",
    ]),
    tasks: domain("tasks", ["get", "list", "listLinks", "exportPage"]),
    messaging: domain("messaging", [
      "listConversations",
      "unreadCounts",
      "deleteImpact",
      "listManagedConversations",
      "listMessages",
      "getProfile",
      "listReactions",
    ]),
    context: domain("context", [
      "messagePage",
      "messageLinks",
      "messagePeople",
      "related",
      "findDiscussion",
      "messageTarget",
      "messageTargets",
      "search",
      "recordLabels",
    ]),
    sharing: domain("sharing", ["list", "listConversations", "inbox"]),
    feed: domain("feed", ["list", "groups", "groupEvents", "hasUnread"]),
    activity: domain("activity", ["list"]),
    notificationPreferences: domain("notificationPreferences", ["workspace", "conversation"]),
    files: domain("files", ["list", "listTaskSource", "content", "messageContent"]),
    organizations: domain("organizations", ["summary", "people", "pendingInvitation", "apps"]),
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
  return {
    forgetWorkspaces: () => workspaces.forget(),
    async forDeviceSession(identity: DeviceIdentity) {
      const device = await requireDevice(db, identity);
      const resolved = Object.freeze({ ...identity, deviceId: device.id });
      return {
        agentWork: createDeviceWorkRepository(db, resolved),
        host: createHostRepository(db, resolved),
      };
    },
    async forOwnerSession(identity: OwnerSessionIdentity) {
      const owner = await ownerSession(db, identity);
      const agents = createAgentRepository(db, owner.userId, owner.installationId);
      const devices = {
        register: (input: Parameters<typeof registerDevice>[2]) =>
          registerDevice(db, owner.userId, input),
        touch: (installationId: string) => touchHost(db, owner.userId, installationId),
      };
      const sharing = {
        invitation: (id: string) => readSharingInvitation(db, owner.userId, id),
        decline: (id: string) => declineSharingInvitation(db, owner.userId, id),
        accept: (id: string, organizationId: string, shareHistory: boolean) =>
          createSharingService(db, { userId: owner.userId, organizationId }).accept(
            id,
            shareHistory,
          ),
      };
      return {
        attention: () => accountAttention(db, owner.userId),
        notifications: commitWrites(
          accountNotificationRepository(db, owner.userId),
          ["get"],
          (work) =>
            commit(db, async (tx) => {
              await ownerSession(tx, identity);
              return work(accountNotificationRepository(tx, owner.userId));
            }),
        ),
        push: commitWrites(pushSubscriptionRepository(db, owner.userId), [], (work) =>
          commit(db, async (tx) => {
            await ownerSession(tx, identity);
            return work(pushSubscriptionRepository(tx, owner.userId));
          }),
        ),
        agents: commitWrites(agents, ["list"], (work) =>
          commit(db, async (tx) => {
            await ownerSession(tx, identity);
            return work(createAgentRepository(tx, owner.userId, owner.installationId));
          }),
        ),
        devices: commitWrites(devices, [], (work) =>
          commit(db, async (tx) => {
            await ownerSession(tx, identity);
            return work({
              register: (input) => registerDevice(tx, owner.userId, input),
              touch: (id) => touchHost(tx, owner.userId, id),
            });
          }),
        ),
        sharing: commitWrites(sharing, ["invitation"], (work) =>
          commit(db, async (tx) => {
            await ownerSession(tx, identity);
            return work({
              invitation: (id) => readSharingInvitation(tx, owner.userId, id),
              decline: (id) => declineSharingInvitation(tx, owner.userId, id),
              accept: (id, organizationId, shareHistory) =>
                createSharingService(tx, { userId: owner.userId, organizationId }).accept(
                  id,
                  shareHistory,
                ),
            });
          }),
        ),
      };
    },
    async forSession(identity: SessionIdentity) {
      const resolved = await workspaces.resolve(identity);
      const session = Object.freeze({ ...identity });
      return standalone(
        db,
        session,
        new WorkspaceRepositories(resolved.context, session, resolved),
      );
    },
  };
}
