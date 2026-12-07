import { readResult } from "@substrate/contracts/http-result";

import { api } from "@/api/client";

const sidebar = api.messaging.sidebar;
const init = (signal?: AbortSignal) => ({ init: { signal } });
type Workspace = { organizationId: string };

export const listSidebarSections = (query: Workspace, signal?: AbortSignal) =>
  readResult(sidebar.sections.$get({ query }, init(signal)));
export const createSidebarSection = (json: Workspace & { name: string; conversationId?: string }) =>
  readResult(sidebar.sections.$post({ json }));
export const renameSidebarSection = (json: Workspace & { sectionId: string; name: string }) =>
  readResult(sidebar.sections.rename.$post({ json }));
export const deleteSidebarSection = (json: Workspace & { sectionId: string }) =>
  readResult(sidebar.sections.delete.$post({ json }));
export const reorderSidebarSections = (json: Workspace & { sectionIds: string[] }) =>
  readResult(sidebar.sections.reorder.$post({ json }));
export const moveToSidebarSection = (
  json: Workspace & { conversationId: string; sectionId: string | null },
) => readResult(sidebar.move.$post({ json }));
export const hideConversation = (json: Workspace & { conversationId: string; hidden: boolean }) =>
  readResult(sidebar.hide.$post({ json }));
