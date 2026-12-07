import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { conversationTargetInput } from "@substrate/contracts/messaging/input";
import type {
  sharingAcceptInput,
  sharingInvitationInput,
  sharingRemoveInput,
  sharingOrganizationInput,
} from "@substrate/contracts/messaging/sharing";
import type { workspaceInput } from "@substrate/contracts/workspace";

import { api } from "@/api/client";
import type { z } from "zod";

const sharing = api.messaging.sharing;
export const getSharingInvitation = ({
  data,
  signal,
}: ApiInput<z.input<typeof sharingInvitationInput>>) =>
  readResult(sharing.invitation.$get({ query: data }, { init: { signal } }));
export type SharingInvitation = Awaited<ReturnType<typeof getSharingInvitation>>;
export const acceptSharingInvitation = ({ data }: ApiInput<z.input<typeof sharingAcceptInput>>) =>
  readResult(sharing.accept.$post({ json: data }));
export type SharingAcceptance = Awaited<ReturnType<typeof acceptSharingInvitation>>;
export const declineSharingInvitation = ({
  data,
}: ApiInput<z.input<typeof sharingInvitationInput>>) =>
  readResult(sharing.decline.$post({ json: data }));
export const shareOrganization = ({ data }: ApiInput<z.input<typeof sharingOrganizationInput>>) =>
  readResult(sharing.organization.$post({ json: data }));
export const disconnectSharing = ({ data }: ApiInput<z.input<typeof sharingOrganizationInput>>) =>
  readResult(sharing.disconnect.$post({ json: data }));
export const removeSharing = ({ data }: ApiInput<z.input<typeof sharingRemoveInput>>) =>
  readResult(sharing.remove.$post({ json: data }));
export const listSharing = ({ data, signal }: ApiInput<z.input<typeof conversationTargetInput>>) =>
  readResult(sharing.details.$get({ query: data }, { init: { signal } }));
export const listSharingConversations = ({
  data,
  signal,
}: ApiInput<z.input<typeof workspaceInput>>) =>
  readResult(sharing.conversations.$get({ query: data }, { init: { signal } }));
export type SharedConversation = Awaited<ReturnType<typeof listSharingConversations>>[number];
export type SharingDetails = Awaited<ReturnType<typeof listSharing>>;
