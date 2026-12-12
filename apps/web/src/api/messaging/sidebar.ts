import { api, get, mutation } from "@/api/client";

const sidebar = api.messaging.sidebar;
export const listSidebarSections = get(sidebar.sections.$get);
export const createSidebarSection = mutation(sidebar.sections.$post);
export const renameSidebarSection = mutation(sidebar.sections.rename.$post);
export const deleteSidebarSection = mutation(sidebar.sections.delete.$post);
export const reorderSidebarSections = mutation(sidebar.sections.reorder.$post);
export const moveToSidebarSection = mutation(sidebar.move.$post);
export const placeInSidebar = mutation(sidebar.place.$post);
export const hideConversation = mutation(sidebar.hide.$post);
