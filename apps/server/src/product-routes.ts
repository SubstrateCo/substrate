import type { Services } from "./services";
import type { CommittedPublisher } from "./shared/committed";
import { createEndpoints } from "./shared/endpoint";
import type { Scopes } from "./shared/scope/scope";
import { createAgentWorkRoutes } from "./v1/agent-work/routes";
import { createAgentsRoutes } from "./v1/agents/routes";
import { createAttentionRoutes } from "./v1/attention/routes";
import { createBillingRoutes } from "./v1/billing/routes";
import { createCalendarRoutes } from "./v1/calendar/routes";
import { createConnectionRoutes } from "./v1/connections/routes";
import { createContactsExportRoutes } from "./v1/contacts/export-routes";
import { createContactsRoutes } from "./v1/contacts/routes";
import { createContextRoutes } from "./v1/context/routes";
import { createExternalAssistantOAuthRoutes } from "./v1/external-assistants/oauth-routes";
import { createExternalAssistantRoutes } from "./v1/external-assistants/routes";
import { createAttachmentRoutes } from "./v1/files/attachment-routes";
import { createLibraryRoutes } from "./v1/files/library-routes";
import { createPictureRoutes } from "./v1/files/pictures/routes";
import { createFilesRoutes } from "./v1/files/routes";
import { createInboxZeroRoutes } from "./v1/inbox-zero/routes";
import { createIntegrationRoutes } from "./v1/integrations/routes";
import { createInterfacesRoutes } from "./v1/interfaces/routes";
import { createLabelRoutes } from "./v1/labels/routes";
import { createLinkMetadataRoutes } from "./v1/links/routes";
import { createManagedConnectionRoutes } from "./v1/mcp-connections/routes";
import { createManagedGatewayRoutes } from "./v1/mcp-gateway/routes";
import { createMcpRoutes } from "./v1/mcp/routes";
import { createMeetingRingRoutes } from "./v1/meetings/rings-routes";
import { createMeetingRoutes } from "./v1/meetings/routes";
import { createReadRoutes } from "./v1/messaging/read-routes";
import { createMessagingRoutes } from "./v1/messaging/routes";
import { createSharingRoutes } from "./v1/messaging/sharing/routes";
import { createSidebarRoutes } from "./v1/messaging/sidebar-routes";
import { createPushRoutes } from "./v1/notifications/push-routes";
import { createNotificationPreferencesRoutes } from "./v1/notifications/routes";
import { createObjectRoutes } from "./v1/objects/routes";
import { createOrganizationRoutes } from "./v1/organizations/routes";
import { createPresenceRoutes } from "./v1/presence/routes";
import { createRecordSidebarRoutes } from "./v1/record-sidebar/routes";
import { createResourceAccessRoutes } from "./v1/resource-access/routes";
import { createTablesRoutes } from "./v1/tables/routes";
import { createTasksRoutes } from "./v1/tasks/routes";
import { Hono } from "hono";

export function createProductRoutes(
  services: Services,
  scopes: Scopes,
  publish: CommittedPublisher,
  pushPublicKey?: string,
) {
  const ep = createEndpoints(scopes, publish);
  return new Hono()
    .route("/attention", createAttentionRoutes(ep))
    .route("/inbox-zero", createInboxZeroRoutes(ep))
    .route("/billing", createBillingRoutes(services.billing, scopes))
    .route("/presence", createPresenceRoutes(services.presence, scopes))
    .route("/organizations", createOrganizationRoutes(services.organizations, ep))
    .route("/notifications", createNotificationPreferencesRoutes(ep))
    .route("/notifications/push", createPushRoutes(ep, pushPublicKey))
    .route("/files/pictures", createPictureRoutes(services.pictures, scopes))
    .route("/files/attachments", createAttachmentRoutes(services.attachments, ep))
    .route("/files", createFilesRoutes(services.files, scopes))
    .route("/file-library", createLibraryRoutes(services.library, ep))
    .route("/tasks", createTasksRoutes(ep))
    .route("/labels", createLabelRoutes(ep))
    .route("/tables", createTablesRoutes(ep))
    .route("/interfaces", createInterfacesRoutes(ep))
    .route("/objects", createObjectRoutes(ep))
    .route("/record-sidebar", createRecordSidebarRoutes(ep))
    .route("/resource-access", createResourceAccessRoutes(ep))
    .route("/links", createLinkMetadataRoutes(services.linkMetadata, scopes))
    .route("/contacts", createContactsExportRoutes(ep))
    .route("/contacts", createContactsRoutes(ep))
    .route("/calendar", createCalendarRoutes(services.calendar, ep))
    .route("/integrations", createIntegrationRoutes(services.integrations, scopes))
    .route("/messaging", createMessagingRoutes(ep))
    .route("/meetings", createMeetingRoutes(services.meetings, ep))
    .route("/meetings/rings", createMeetingRingRoutes(ep))
    .route("/messaging", createReadRoutes(ep))
    .route("/messaging/sharing", createSharingRoutes(ep))
    .route("/messaging/sidebar", createSidebarRoutes(ep))
    .route("/connections", createConnectionRoutes(ep))
    .route("/mcp", createMcpRoutes(services.mcp, scopes))
    .route("/mcp-connections", createManagedConnectionRoutes(services.managedMcp, scopes))
    .route("/mcp-gateway", createManagedGatewayRoutes(services.managedGateway, scopes))
    .route("/context", createContextRoutes(ep))
    .route("/agents", createAgentsRoutes(services.agents, ep, services.skillCatalog))
    .route(
      "/external-assistants",
      createExternalAssistantRoutes(services.externalAssistants, services.externalWebhooks, scopes),
    )
    .route(
      "/external-assistants/oauth",
      createExternalAssistantOAuthRoutes(services.externalAssistantOAuth, scopes),
    )
    .route("/agent-work", createAgentWorkRoutes(services.agentWork, ep));
}
