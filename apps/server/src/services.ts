import {
  externalAssistantRepositories,
  wakeChannelRepositories,
} from "@substrate/database/external-assistants";
import {
  createStorageRepository,
  projectIconAccess,
  type Database,
} from "@substrate/database/trusted";

import type { ExternalOAuthGateway } from "./auth/external-oauth";
import type { GoogleLinkTickets } from "./auth/google/link";
import { createDesktopService, type DesktopConfig } from "./desktop/service";
import type { McpBrowserHandoff } from "./integrations/mcp/browser-handoff";
import type { StripeBilling } from "./integrations/stripe/types";
import { createExternalMcpService } from "./mcp/service";
import type { CommittedPublisher } from "./shared/committed";
import type { RateLimiter } from "./shared/rate-limit/types";
import type { SecretBox } from "./shared/secret-box";
import { createSignalReader } from "./signals/route";
import type { ObjectStorage } from "./storage/types";
import { createDeviceService } from "./v1/agent-work/device-service";
import { createHostService } from "./v1/agent-work/host-service";
import { createQuotaStore } from "./v1/agent-work/quota-store";
import { createAgentWorkService } from "./v1/agent-work/service";
import { createWorkService } from "./v1/agent-work/work-service";
import { createAgentService } from "./v1/agents/service";
import { createSkillCatalogService } from "./v1/agents/skill-catalog-service";
import { createAttentionService } from "./v1/attention/service";
import { createBillingAccountRelease } from "./v1/billing/purge";
import { createBillingService } from "./v1/billing/service";
import type { StripeBillingWorkService } from "./v1/billing/stripe-billing";
import { createCalendarService, type CalendarServiceDependencies } from "./v1/calendar/service";
import { createConnectionService } from "./v1/connections/service";
import { createContactsService } from "./v1/contacts/service";
import { createContactInteractionsService } from "./v1/context/interactions-service";
import { createContextService } from "./v1/context/service";
import { createCrmFromMessageService } from "./v1/crm/from-message-service";
import { createCrmService } from "./v1/crm/service";
import type { ExternalKeyIssuer } from "./v1/external-assistants/keys";
import { createExternalAssistantOAuthService } from "./v1/external-assistants/oauth-service";
import { createExternalAssistantService } from "./v1/external-assistants/service";
import type { PostWake } from "./v1/external-assistants/wake/challenge";
import type { SendWake } from "./v1/external-assistants/wake/sender";
import { createExternalWebhookService } from "./v1/external-assistants/webhook-service";
import { createAttachmentService } from "./v1/files/attachments";
import type { ImageCodec } from "./v1/files/images/codec";
import { createLibraryService } from "./v1/files/library-service";
import { createPictureService } from "./v1/files/pictures/service";
import { createFileService } from "./v1/files/service";
import { createIntegrationService } from "./v1/integrations/service";
import { createInterfacesService } from "./v1/interfaces/service";
import { createLinkMetadataService } from "./v1/links/service";
import { createManagedConnectionService } from "./v1/mcp-connections/service";
import { createManagedGatewayService } from "./v1/mcp-gateway/service";
import { createMcpService } from "./v1/mcp/service";
import type { MeetingIce } from "./v1/meetings/ice/turn";
import { createMeetingRingService } from "./v1/meetings/rings-service";
import { createMeetingService } from "./v1/meetings/service";
import type { MeetingSfu } from "./v1/meetings/sfu/sfu";
import { createReadService } from "./v1/messaging/read-service";
import { createMessagingService } from "./v1/messaging/service";
import { createSharingService } from "./v1/messaging/sharing/service";
import { createSidebarService } from "./v1/messaging/sidebar-service";
import { createPushService } from "./v1/notifications/push-service";
import { createNotificationPreferencesService } from "./v1/notifications/service";
import { createOperatorService } from "./v1/operator/service";
import { createOrganizationPurgeService } from "./v1/organizations/purge-service";
import { createOrganizationService } from "./v1/organizations/service";
import { createPresenceService } from "./v1/presence/service";
import { createTablesService } from "./v1/tables/service";
import { createTasksService } from "./v1/tasks/service";

export function createServices(deps: {
  db: Database;
  readOnlyDb: Database;
  storage: ObjectStorage;
  images: ImageCodec;
  publish: CommittedPublisher;
  apiURL: string;
  /** Creates external assistant keys through the auth instance's API-key plugin. */
  issueExternalKey: ExternalKeyIssuer;
  /** OAuth for external assistants: token checks and the consent step, bound to the auth instance. */
  externalOAuth: ExternalOAuthGateway;
  /** Seals third-party credentials the server sends again, such as webhook sender keys. */
  secretBox: SecretBox;
  /** Sends assistant wakes to public HTTPS hosts only. */
  sendWake: SendWake;
  /** POSTs and reads the answer: the challenge to a new MCP event callback. */
  postWake: PostWake;
  desktop: DesktopConfig;
  calendar: CalendarServiceDependencies;
  googleLink: GoogleLinkTickets;
  mcpBrowserHandoff?: McpBrowserHandoff;
  pushPublicKey?: string;
  meetingSfu: MeetingSfu;
  meetingIce: MeetingIce;
  skillCatalogURL: string;
  fetchLinkTitles: boolean;
  rateLimiter: RateLimiter;
  /** Stripe billing; without it, organizations keep their local trial and nobody can pay. */
  stripe?: { client: StripeBilling; work: StripeBillingWorkService };
}) {
  const repository = createStorageRepository(deps.db);
  const externalAssistantOAuth = createExternalAssistantOAuthService({
    ...deps,
    gateway: deps.externalOAuth,
  });
  const stripeWork = deps.stripe?.work;
  const quotas = createQuotaStore();
  return {
    operator: createOperatorService(deps),
    attention: createAttentionService(deps),
    billing: createBillingService({ db: deps.db, apiURL: deps.apiURL, stripe: deps.stripe }),
    presence: createPresenceService(deps),
    tables: createTablesService(deps),
    interfaces: createInterfacesService(deps),
    linkMetadata: createLinkMetadataService({
      fetchTitles: deps.fetchLinkTitles,
      rateLimiter: deps.rateLimiter,
    }),
    desktop: createDesktopService(deps.desktop),
    calendar: createCalendarService({ ...deps.calendar, publish: deps.publish }),
    integrations: createIntegrationService({
      googleLink: deps.googleLink,
      desktopScheme: deps.desktop.desktopScheme,
    }),
    crm: createCrmService(deps),
    contacts: createContactsService(deps),
    connections: createConnectionService(deps),
    contactInteractions: createContactInteractionsService(deps),
    crmFromMessage: createCrmFromMessageService(deps),
    files: createFileService({ repository, storage: deps.storage, images: deps.images }),
    library: createLibraryService(deps),
    pictures: createPictureService({
      storage: deps.storage,
      images: deps.images,
      repository,
      projects: projectIconAccess(deps.db),
    }),
    attachments: createAttachmentService(deps),
    messaging: createMessagingService(deps),
    meetings: createMeetingService({
      db: deps.db,
      publish: deps.publish,
      sfu: deps.meetingSfu,
      ice: deps.meetingIce,
    }),
    meetingRings: createMeetingRingService(deps),
    messagingRead: createReadService(deps.publish),
    messagingSidebar: createSidebarService(deps.publish),
    sharing: createSharingService(deps),
    tasks: createTasksService(deps),
    context: createContextService(deps),
    agents: createAgentService({
      publish: deps.publish,
      apiURL: deps.apiURL,
      oauthResources: externalAssistantOAuth,
    }),
    skillCatalog: createSkillCatalogService({ origin: deps.skillCatalogURL }),
    externalAssistants: createExternalAssistantService({
      publish: deps.publish,
      assistants: externalAssistantRepositories(deps.db),
      issueKey: deps.issueExternalKey,
    }),
    agentWork: createAgentWorkService({ ...deps, quotas }),
    devices: createDeviceService(deps),
    host: createHostService({ ...deps, quotas }),
    work: createWorkService(deps),
    mcp: createMcpService(deps),
    externalMcp: createExternalMcpService({
      ...deps,
      oauth: deps.externalOAuth,
      events: { box: deps.secretBox, post: deps.postWake },
    }),
    externalAssistantOAuth,
    externalWebhooks: createExternalWebhookService({
      publish: deps.publish,
      channels: wakeChannelRepositories(deps.db),
      box: deps.secretBox,
      send: deps.sendWake,
      apiURL: deps.apiURL,
    }),
    signals: createSignalReader(deps),
    managedMcp: createManagedConnectionService(deps),
    managedGateway: createManagedGatewayService(deps),
    organizations: createOrganizationService(deps),
    organizationPurge: createOrganizationPurgeService({
      db: deps.db,
      publish: deps.publish,
      storage: deps.storage,
      candidates: repository,
      sfu: deps.meetingSfu,
      ice: deps.meetingIce,
      releaseExternalAccounts: createBillingAccountRelease(deps.db, stripeWork),
    }),
    notificationPreferences: createNotificationPreferencesService(deps),
    push: createPushService({ publish: deps.publish, publicKey: deps.pushPublicKey }),
  };
}
export type Services = ReturnType<typeof createServices>;
