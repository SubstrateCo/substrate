import { workspaceInput } from "../../workspace.ts";
import type { ConversationKind } from "../input.ts";
import { z } from "zod";

/** Limits for a person's own sidebar sections. */
export const sidebarSectionLimits = { name: 80, sections: 50 } as const;

export interface SidebarSection {
  id: string;
  name: string;
}

const sectionName = z.string().trim().min(1).max(sidebarSectionLimits.name);

export const createSidebarSectionInput = workspaceInput.extend({
  name: sectionName,
  /** Moves this conversation into the new section in the same step. */
  conversationId: z.uuid().optional(),
});

export const renameSidebarSectionInput = workspaceInput.extend({
  sectionId: z.uuid(),
  name: sectionName,
});

/** Deletes a section. Its conversations go back to the built-in sections. */
export const deleteSidebarSectionInput = workspaceInput.extend({ sectionId: z.uuid() });

const sectionOrder = z.array(z.uuid()).max(sidebarSectionLimits.sections);
const validatedOrders = new WeakSet<string[]>();

/** Every section of the person, in the new order. */
export const reorderSidebarSectionsInput = workspaceInput.extend({
  sectionIds: sectionOrder.transform((ids) => {
    Object.freeze(ids);
    validatedOrders.add(ids);
    return ids;
  }),
});

export function parseSidebarSectionOrder(ids: string[]) {
  return validatedOrders.has(ids) ? ids : sectionOrder.safeParse(ids).data;
}

/** The conversations in Direct messages, which a person may hide from their sidebar. */
export const hideableKinds = ["dm", "agent_dm", "group"] as const satisfies ConversationKind[];

export function canHideConversation(kind: ConversationKind) {
  return hideableKinds.some((hideable) => hideable === kind);
}

/** Hides a conversation from the person's sidebar until a new message, or shows it again. */
export const hideConversationInput = workspaceInput.extend({
  conversationId: z.uuid(),
  hidden: z.boolean(),
});

/** Files a conversation into a section, or back into its built-in section with `null`. */
export const moveToSidebarSectionInput = workspaceInput.extend({
  conversationId: z.uuid(),
  sectionId: z.uuid().nullable(),
});

/**
 * Places a conversation in a section, or in the built-in sections with `null`, right after
 * another conversation there, or first with `afterConversationId: null`.
 */
export const placeInSidebarInput = moveToSidebarSectionInput.extend({
  afterConversationId: z.uuid().nullable(),
});

export {
  compareSidebarOrder,
  placeInSidebarOrder,
  type SidebarOrdered,
} from "../../record-sidebar/order.ts";
