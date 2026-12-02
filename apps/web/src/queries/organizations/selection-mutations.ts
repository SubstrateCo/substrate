import {
  mutationOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { authClient } from "@/api/auth/client";
import { unwrap } from "@/api/auth/result";
import { activateOrganization } from "@/lib/auth/organization";
import { queryKeys } from "@/queries/keys";

export function organizationActivationOptions(activate = activateOrganization) {
  return {
    switchTo: (destination?: string | null) =>
      mutationOptions({
        mutationFn: (organizationId: string) => activate(organizationId, destination),
      }),
    openLinked: mutationOptions({
      mutationFn: ({
        organizationId,
        destination,
      }: {
        organizationId: string;
        destination: string;
      }) => activate(organizationId, destination),
    }),
  };
}

export function useActivateOrganization(destination?: string | null) {
  return useMutation(organizationActivationOptions().switchTo(destination));
}

export function createOrganizationMutationOptions(client: QueryClient) {
  return {
    mutationFn: async (input: { name: string; slug: string }) =>
      unwrap(await authClient.organization.create(input)),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.organizations }),
        client.invalidateQueries({ queryKey: queryKeys.session }),
      ]),
  };
}

export function acceptInvitationMutationOptions(client: QueryClient, invitationId: string) {
  return {
    mutationFn: async () =>
      unwrap(await authClient.organization.acceptInvitation({ invitationId })),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.organizations }),
        client.invalidateQueries({ queryKey: queryKeys.session }),
        client.invalidateQueries({ queryKey: queryKeys.userInvitations }),
        client.invalidateQueries({ queryKey: queryKeys.invitation(invitationId), exact: true }),
      ]),
  };
}

export function useCreateOrganization() {
  return useMutation(createOrganizationMutationOptions(useQueryClient()));
}

export function useAcceptInvitation(invitationId: string) {
  return useMutation(acceptInvitationMutationOptions(useQueryClient(), invitationId));
}
