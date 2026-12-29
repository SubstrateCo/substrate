import { methods, type Theme } from "@substrate/contracts/desktop/window-ipc";
import { transcriptionProvider } from "@substrate/contracts/files/transcription";
import { taskStatusValues } from "@substrate/contracts/tasks";

import { defineScopedPreference, definePreference } from "./preference";
import { calendarViewModes, type CalendarViewMode } from "@/lib/calendar/events/days";
import { contactsSections, type ContactsSection } from "@/lib/contacts/sections";
import {
  conversationOpeningPositions,
  type ConversationOpeningPosition,
} from "@/lib/messaging/conversations";
import { sectionStates, type SavedPanelSections } from "@/lib/records/panel-sections";
import { z } from "zod";

/** A record the person last opened belongs to one user in one organization. */
const workspaceKey =
  (name: string) =>
  ({ userId, organizationId }: { userId: string; organizationId: string }) =>
    `substrate:${userId}:${organizationId}:${name}`;

/**
 * Every value this device remembers. Layout choices apply to the whole device. Pointers to
 * records are scoped to the user and organization, so another account never reopens them.
 * Some keys predate this registry and keep their original names and formats.
 */
export const preferences = {
  releaseNotesEnabled: definePreference("substrate:release-notes:enabled", {
    schema: z.boolean(),
    fallback: true,
  }),
  releaseNotesVersion: definePreference<string | null>("substrate:release-notes:version", {
    schema: z.string().nullable(),
    fallback: null,
  }),
  voiceTranscriptExpanded: definePreference("substrate:voice:transcript-expanded", {
    schema: z.boolean(),
    fallback: false,
  }),
  transcriptionProvider: definePreference("substrate:voice:transcription-provider", {
    schema: transcriptionProvider,
    fallback: "hex" as const,
  }),
  theme: definePreference<Theme>("substrate-theme", {
    schema: methods.setTheme.input,
    fallback: "system",
    format: "text",
  }),
  paneWidth: defineScopedPreference(
    ({ layoutId, pane }: { layoutId: string; pane: string }) =>
      `substrate:page-layout:${layoutId}:${pane}`,
    {
      schema: z.coerce.number().positive().optional(),
      fallback: undefined,
      format: "text",
    },
  ),
  quickReactions: definePreference("substrate:quick-reactions", {
    schema: z.array(z.string()),
    fallback: ["😂", "👍", "🙌"],
  }),
  conversationOpening: definePreference<ConversationOpeningPosition>(
    "substrate:messaging:conversation-opening",
    {
      schema: z.enum(conversationOpeningPositions),
      fallback: "unread",
    },
  ),
  recentEmojis: definePreference("substrate:recent-emojis", {
    schema: z.array(z.string()),
    fallback: [],
  }),
  calendarView: definePreference<CalendarViewMode | undefined>("substrate:calendar:view", {
    schema: z.enum(calendarViewModes).optional(),
    fallback: undefined,
    format: "text",
  }),
  taskSections: defineScopedPreference(
    (projectEntityId: string) => `substrate:tasks:${projectEntityId}:collapsed-sections`,
    {
      schema: z.partialRecord(
        z.union([z.enum(taskStatusValues), z.templateLiteral(["configured:", z.string()])]),
        z.boolean(),
      ),
      fallback: {},
    },
  ),
  taskSwimlane: definePreference("substrate:tasks:swimlane", {
    schema: z.enum(["none", "label", "assignee", "priority"]),
    fallback: "none" as const,
    format: "text",
  }),
  taskGrouping: defineScopedPreference(
    (view: "board" | "list") => `substrate:tasks:${view}:grouping`,
    {
      schema: z.enum(["state", "type", "none", "priority", "assignee"]),
      fallback: "state" as const,
      format: "text",
    },
  ),
  taskDescriptionExpanded: definePreference("substrate:tasks:description-expanded", {
    schema: z.boolean(),
    fallback: false,
  }),
  archivedProjectsOpen: definePreference("substrate:tasks:archived-projects-open", {
    schema: z.boolean(),
    fallback: false,
  }),
  lastProject: defineScopedPreference(workspaceKey("tasks:last-project"), {
    schema: z.uuid().optional(),
    fallback: undefined,
  }),
  /** Built-in sections by kind, and the person's own sections by ID. */
  conversationSections: definePreference("substrate:messaging:collapsed-sections", {
    schema: z.record(z.string().max(64), z.boolean()),
    fallback: {},
  }),
  recordSidebarSections: defineScopedPreference(
    ({
      userId,
      organizationId,
      entityType,
    }: {
      userId: string;
      organizationId: string;
      entityType: string;
    }) => `substrate:${userId}:${organizationId}:${entityType}:collapsed-sidebar-sections`,
    { schema: z.record(z.string(), z.boolean()), fallback: {} },
  ),
  lastConversation: defineScopedPreference(workspaceKey("messaging:last-conversation"), {
    schema: z.uuid().optional(),
    fallback: undefined,
  }),
  recentConversations: defineScopedPreference(workspaceKey("messaging:recent-conversations"), {
    schema: z.array(z.uuid()).max(50),
    fallback: [],
  }),
  /** When the person closed the install notice, as an ISO date. Any value hides it for good. */
  installGuideDismissed: definePreference("substrate:install-guide-dismissed", {
    schema: z.string().optional(),
    fallback: undefined,
    format: "text",
  }),
  pushPromptDismissed: defineScopedPreference(
    (userId: string) => `substrate:${userId}:push-prompt-dismissed`,
    { schema: z.boolean(), fallback: false },
  ),
  contactsSection: definePreference<ContactsSection>("substrate:contacts:section", {
    schema: z.enum(contactsSections),
    fallback: "people",
  }),
  filesLayout: definePreference("substrate:files:layout", {
    schema: z.enum(["list", "grid"]),
    fallback: "list" as const,
  }),
  recentFiles: defineScopedPreference(workspaceKey("files:recent"), {
    schema: z.array(z.uuid()).max(50),
    fallback: [],
  }),
  starredFiles: defineScopedPreference(workspaceKey("files:starred"), {
    schema: z.array(z.uuid()).max(50),
    fallback: [],
  }),
  fileShortcutSections: defineScopedPreference(workspaceKey("files:collapsed-shortcuts"), {
    schema: z.partialRecord(z.enum(["recent", "starred"]), z.boolean()),
    fallback: {},
  }),
  /** Record panel sections the person folded, hid, or opened, by panel type and section. */
  recordPanelSections: definePreference<SavedPanelSections>("substrate:records:panel-sections", {
    schema: z.record(
      z.string().max(64),
      z.record(z.string().max(64), z.enum(sectionStates)).optional(),
    ),
    fallback: {},
  }),
};
