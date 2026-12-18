import type { Services } from "./services";
import type { Scopes } from "./shared/scope/scope";
import { createAgentWorkRoutes } from "./v1/agent-work/routes";
import { createAgentsRoutes } from "./v1/agents/routes";
import { createAttentionRoutes } from "./v1/attention/routes";
import { createBillingRoutes } from "./v1/billing/routes";
import { createCalendarRoutes } from "./v1/calendar/routes";
import { createConnectionRoutes } from "./v1/connections/routes";
import { createContactsExportRoutes } from "./v1/contacts/export-routes";
import { createContactsRoutes } from "./v1/contacts/routes";
import { createContactInteractionsRoutes } from "./v1/context/interactions-routes";
import { createContextRoutes } from "./v1/context/routes";
import { createCrmExportRoutes } from "./v1/crm/export-routes";
import { createCrmFromMessageRoutes } from "./v1/crm/from-message-routes";
import { createCrmManagementRoutes } from "./v1/crm/management-routes";
import { createCrmRoutes } from "./v1/crm/routes";
import { createExternalAssistantOAuthRoutes } from "./v1/external-assistants/oauth-routes";
import { createExternalAssistantRoutes } from "./v1/external-assistants/routes";
import { createAttachmentRoutes } from "./v1/files/attachment-routes";
import { createLibraryRoutes } from "./v1/files/library-routes";
import { createPictureRoutes } from "./v1/files/pictures/routes";
import { createFilesRoutes } from "./v1/files/routes";
import { createIntegrationRoutes } from "./v1/integrations/routes";
import { createInterfacesRoutes } from "./v1/interfaces/routes";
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
import { createOrganizationRoutes } from "./v1/organizations/routes";
import { createPresenceRoutes } from "./v1/presence/routes";
import { createTablesRoutes } from "./v1/tables/routes";
import { createTasksRoutes } from "./v1/tasks/routes";
import { Hono } from "hono";

export function createProductRoutes(services: Services, scopes: Scopes) {
  return new Hono()
    .route("/attention", createAttentionRoutes(services.attention, scopes))
    .route("/billing", createBillingRoutes(services.billing, scopes))
    .route("/presence", createPresenceRoutes(services.presence, scopes))
    .route("/organizations", createOrganizationRoutes(services.organizations, scopes))
    .route(
      "/notifications",
      createNotificationPreferencesRoutes(services.notificationPreferences, scopes),
    )
    .route("/notifications/push", createPushRoutes(services.push, scopes))
    .route("/files/pictures", createPictureRoutes(services.pictures, scopes))
    .route("/files/attachments", createAttachmentRoutes(services.attachments, scopes))
    .route("/files", createFilesRoutes(services.files, scopes))
    .route("/file-library", createLibraryRoutes(services.library, scopes))
    .route("/tasks", createTasksRoutes(services.tasks, scopes))
    .route("/tables", createTablesRoutes(services.tables, scopes))
    .route("/interfaces", createInterfacesRoutes(services.interfaces, scopes))
    .route("/links", createLinkMetadataRoutes(services.linkMetadata, scopes))
    .route("/crm", createCrmExportRoutes(services.crm, scopes))
    .route("/crm", createCrmManagementRoutes(services.crm, scopes))
    .route("/crm", createCrmRoutes(services.crm, scopes))
    .route("/contacts", createContactsExportRoutes(services.contacts, scopes))
    .route("/contacts", createContactsRoutes(services.contacts, scopes))
    .route(
      "/context/interactions",
      createContactInteractionsRoutes(services.contactInteractions, scopes),
    )
    .route("/crm", createCrmFromMessageRoutes(services.crmFromMessage, scopes))
    .route("/calendar", createCalendarRoutes(services.calendar, scopes))
    .route("/integrations", createIntegrationRoutes(services.integrations, scopes))
    .route("/messaging", createMessagingRoutes(services.messaging, scopes))
    .route("/meetings", createMeetingRoutes(services.meetings, scopes))
    .route("/meetings/rings", createMeetingRingRoutes(services.meetingRings, scopes))
    .route("/messaging", createReadRoutes(services.messagingRead, scopes))
    .route("/messaging/sharing", createSharingRoutes(services.sharing, scopes))
    .route("/messaging/sidebar", createSidebarRoutes(services.messagingSidebar, scopes))
    .route("/connections", createConnectionRoutes(services.connections, scopes))
    .route("/mcp", createMcpRoutes(services.mcp, scopes))
    .route("/mcp-connections", createManagedConnectionRoutes(services.managedMcp, scopes))
    .route("/mcp-gateway", createManagedGatewayRoutes(services.managedGateway, scopes))
    .route("/context", createContextRoutes(services.context, scopes))
    .route("/agents", createAgentsRoutes(services.agents, scopes, services.skillCatalog))
    .route(
      "/external-assistants",
      createExternalAssistantRoutes(services.externalAssistants, services.externalWebhooks, scopes),
    )
    .route(
      "/external-assistants/oauth",
      createExternalAssistantOAuthRoutes(services.externalAssistantOAuth, scopes),
    )
    .route(
      "/agent-work",
      createAgentWorkRoutes(
        services.agentWork,
        services.devices,
        services.host,
        services.work,
        scopes,
      ),
    );
}
