import { useMutation, useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";
import { View } from "react-native";

import { authClient } from "@/api/auth-client";
import { useAuth } from "@/auth/provider";
import { AuthScreen, WorkspacePicker } from "@/components/auth";
import { LoadingScreen } from "@/components/layout/loading-screen";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { authDestination } from "@/features/auth/navigation";
import { WorkspaceContext, type Workspace } from "@/features/workspace/context";
import { useAccountTimeZone } from "@/features/workspace/use-account-time-zone";
import { firstParam } from "@/lib/navigation";
import { Redirect, router, useGlobalSearchParams, usePathname, useSegments } from "expo-router";

/** The current route, kept through sign-in when it is a route the app may continue to. */
function useContinuation() {
  const pathname = usePathname();
  const segments: readonly string[] = useSegments();
  const params = useGlobalSearchParams();
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    const field = firstParam(value);
    // Dynamic segments come back as parameters too; only the query belongs in the continuation.
    if (field && !segments.includes(`[${name}]`)) query.set(name, field);
  }
  return authDestination(query.size ? `${pathname}?${query}` : pathname);
}

function WorkspaceEffects({ workspace }: { workspace: Workspace }) {
  useAccountTimeZone(workspace);
  return null;
}

/**
 * Opens a workspace route only for a signed-in, verified person with an active workspace. A link
 * to another workspace asks before switching. Routes inside read the result with `useWorkspace`.
 */
export function WorkspaceGate({ children }: { children: ReactNode }) {
  const current = authClient.useSession();
  const auth = useAuth();
  const linkedWorkspace = firstParam(useGlobalSearchParams<{ workspaceId?: string }>().workspaceId);
  const continuation = useContinuation();
  const organizationId = current.data?.session.activeOrganizationId;
  const organizations = useQuery({
    queryKey: ["account", current.data?.user.id, "organizations"],
    enabled: !!current.data?.user.emailVerified,
    queryFn: async () => {
      const result = await authClient.organization.list();
      if (result.error) throw new Error(result.error.message ?? "Couldn't load your workspaces.");
      return result.data;
    },
  });
  const switchWorkspace = useMutation({
    mutationFn: (id: string) => auth.setActiveOrganization(id),
  });

  // Only the first check unmounts the workspace. A later revalidation keeps every tab's stack;
  // the auth provider covers the screen until private data is cleared for the new identity.
  if (current.isPending) return <LoadingScreen label="Checking your session." />;
  if (current.error && !current.data) {
    return (
      <View className="flex-1 justify-center gap-4 bg-background px-6">
        <Text className="text-xl font-semibold">Couldn&apos;t connect</Text>
        <Text className="text-muted-foreground">
          Your session could not be checked. Check your connection and try again.
        </Text>
        <Button onPress={() => current.refetch()}>
          <Text>Try again</Text>
        </Button>
      </View>
    );
  }
  if (!current.data)
    return <Redirect href={{ pathname: "/login", params: { destination: continuation } }} />;
  if (!current.data.user.emailVerified) {
    return (
      <AuthScreen
        mode="verify"
        email={current.data.user.email}
        onAuthenticated={() => router.replace("/messages")}
      />
    );
  }
  if (!organizationId) return <WorkspacePicker onSelect={() => router.replace("/messages")} />;
  if (linkedWorkspace && linkedWorkspace !== organizationId) {
    return (
      <View className="flex-1 justify-center gap-4 bg-background px-6">
        <Text className="text-xl font-semibold">Open another workspace?</Text>
        <Text className="text-muted-foreground">
          This link belongs to another workspace. Switch workspaces to check your access.
        </Text>
        {switchWorkspace.error && (
          <Text className="text-destructive">{switchWorkspace.error.message}</Text>
        )}
        <Button
          disabled={switchWorkspace.isPending}
          onPress={() => switchWorkspace.mutate(linkedWorkspace)}
        >
          <Text>{switchWorkspace.isPending ? "Switching." : "Switch workspace"}</Text>
        </Button>
        <Button variant="ghost" onPress={() => router.replace("/messages")}>
          <Text>Stay here</Text>
        </Button>
      </View>
    );
  }
  const workspace: Workspace = {
    userId: current.data.user.id,
    organizationId,
    name: organizations.data?.find((item) => item.id === organizationId)?.name ?? "Workspace",
  };
  return (
    <WorkspaceContext value={workspace}>
      <WorkspaceEffects workspace={workspace} />
      {children}
    </WorkspaceContext>
  );
}
