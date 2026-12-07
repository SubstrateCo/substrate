import { authClient } from "@/api/auth-client";
import { VerifyEmailScreen } from "@/components/auth";
import { LoadingScreen } from "@/components/layout/loading-screen";
import { WorkspaceSelection } from "@/components/organizations/workspace-selection";
import { Redirect, router } from "expo-router";

/** Choose, create, or join a workspace. */
export default function OrganizationsRoute() {
  const current = authClient.useSession();
  if (current.isPending) return <LoadingScreen label="Checking your session." />;
  if (!current.data)
    return <Redirect href={{ pathname: "/login", params: { destination: "/organizations" } }} />;
  if (!current.data.user.emailVerified)
    return <VerifyEmailScreen email={current.data.user.email} />;
  return <WorkspaceSelection onOpened={() => router.replace("/messages")} />;
}
