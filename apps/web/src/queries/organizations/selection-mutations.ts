import {
  mutationOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { useContext } from "react";

import { switchOrganizationInApp } from "./switch-organization";
import { authClient } from "@/api/auth/client";
import { unwrap } from "@/api/auth/result";
import { activateOrganization } from "@/lib/auth/organization";
import { MeetingOrganizationContext } from "@/lib/meetings/meeting-organization-context";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

export function organizationActivationOptions(
  activate = activateOrganization,
  meetingOrganizationId?: string,
) {
  const activateWorkspace: typeof activate = (organizationId, destination) => {
    if (meetingOrganizationId && meetingOrganizationId !== organizationId)
      throw new Error("Leave or close your meeting before switching workspaces.");
    return activate(organizationId, destination);
  };
  return {
    switchTo: (destination?: string | null, errorMessage?: string) =>
      mutationOptions({
        meta: errorMessage ? { errorMessage } : undefined,
        mutationFn: (organizationId: string) => activateWorkspace(organizationId, destination),
      }),
    openLinked: mutationOptions({
      mutationFn: ({
        organizationId,
        destination,
      }: {
        organizationId: string;
        destination: string;
      }) => activateWorkspace(organizationId, destination),
    }),
  };
}

export function useActivateOrganization(
  destination: string | null,
  options?: { errorMessage?: string },
) {
  const meetingOrganizationId = useContext(MeetingOrganizationContext);
  return useMutation(
    organizationActivationOptions(undefined, meetingOrganizationId).switchTo(
      destination,
      options?.errorMessage,
    ),
  );
}

export const workspaceSwitchKey = (userId: string, from: string | null) =>
  ["switch-workspace", userId, from] as const;

export function useSwitchOrganization(userId: string, from: string, restoreConversation: boolean) {
  const client = useQueryClient();
  const router = useRouter();
  const meetingOrganizationId = useContext(MeetingOrganizationContext);
  return useMutation({
    mutationKey: workspaceSwitchKey(userId, from),
    ...organizationActivationOptions(
      (organizationId) =>
        switchOrganizationInApp(organizationId, userId, client, router, restoreConversation),
      meetingOrganizationId,
    ).switchTo(undefined, "We couldn’t switch workspaces. Select your workspace and try again."),
  });
}

export function createOrganizationMutationOptions(client: QueryClient, meetingOpen = false) {
  return {
    mutationFn: async (input: { name: string; slug: string }) => {
      if (meetingOpen) throw new Error("Leave or close your meeting before creating a workspace.");
      return unwrap(await authClient.organization.create(input));
    },
    onSuccess: () =>
      invalidateTargets(client, [
        { queryKey: queryKeys.organizations },
        { queryKey: queryKeys.session },
      ]),
  };
}

export function acceptInvitationMutationOptions(
  client: QueryClient,
  invitationId: string,
  meetingOpen = false,
) {
  return {
    mutationFn: async () => {
      if (meetingOpen)
        throw new Error("Leave or close your meeting before accepting a workspace invitation.");
      return unwrap(await authClient.organization.acceptInvitation({ invitationId }));
    },
    onSuccess: () =>
      invalidateTargets(client, [
        { queryKey: queryKeys.organizations },
        { queryKey: queryKeys.session },
        { queryKey: queryKeys.userInvitations },
        { queryKey: queryKeys.invitation(invitationId), exact: true },
      ]),
  };
}

export function useCreateOrganization() {
  const meetingOrganizationId = useContext(MeetingOrganizationContext);
  return useMutation(createOrganizationMutationOptions(useQueryClient(), !!meetingOrganizationId));
}

export function useAcceptInvitation(invitationId: string) {
  const meetingOrganizationId = useContext(MeetingOrganizationContext);
  return useMutation(
    acceptInvitationMutationOptions(useQueryClient(), invitationId, !!meetingOrganizationId),
  );
}
