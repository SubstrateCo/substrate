import { workspaceInput } from "../input.ts";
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

/** Every section of the person, in the new order. */
export const reorderSidebarSectionsInput = workspaceInput.extend({
  sectionIds: z.array(z.uuid()).max(sidebarSectionLimits.sections),
});

/** Files a conversation into a section, or back into its built-in section with `null`. */
export const moveToSidebarSectionInput = workspaceInput.extend({
  conversationId: z.uuid(),
  sectionId: z.uuid().nullable(),
});
