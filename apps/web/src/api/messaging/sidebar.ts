import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type {
  createSidebarSectionInput,
  deleteSidebarSectionInput,
  hideConversationInput,
  moveToSidebarSectionInput,
  placeInSidebarInput,
  renameSidebarSectionInput,
  reorderSidebarSectionsInput,
} from "@substrate/contracts/messaging/sidebar";
import type { workspaceInput } from "@substrate/contracts/workspace";

import { api } from "@/api/client";
import type { z } from "zod";

const sidebar = api.messaging.sidebar;
export const listSidebarSections = ({ data, signal }: ApiInput<z.input<typeof workspaceInput>>) =>
  readResult(sidebar.sections.$get({ query: data }, { init: { signal } }));
export const createSidebarSection = ({
  data,
}: ApiInput<z.input<typeof createSidebarSectionInput>>) =>
  readResult(sidebar.sections.$post({ json: data }));
export const renameSidebarSection = ({
  data,
}: ApiInput<z.input<typeof renameSidebarSectionInput>>) =>
  readResult(sidebar.sections.rename.$post({ json: data }));
export const deleteSidebarSection = ({
  data,
}: ApiInput<z.input<typeof deleteSidebarSectionInput>>) =>
  readResult(sidebar.sections.delete.$post({ json: data }));
export const reorderSidebarSections = ({
  data,
}: ApiInput<z.input<typeof reorderSidebarSectionsInput>>) =>
  readResult(sidebar.sections.reorder.$post({ json: data }));
export const moveToSidebarSection = ({
  data,
}: ApiInput<z.input<typeof moveToSidebarSectionInput>>) =>
  readResult(sidebar.move.$post({ json: data }));
export const placeInSidebar = ({ data }: ApiInput<z.input<typeof placeInSidebarInput>>) =>
  readResult(sidebar.place.$post({ json: data }));
export const hideConversation = ({ data }: ApiInput<z.input<typeof hideConversationInput>>) =>
  readResult(sidebar.hide.$post({ json: data }));
