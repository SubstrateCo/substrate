import { authClient } from "@/api/auth-client";
import { VerifyEmailScreen } from "@/components/auth";
import { LoadingScreen } from "@/components/layout/loading-screen";
import { AcceptInvitationScreen } from "@/components/organizations/accept-invitation-screen";
import { firstParam } from "@/lib/navigation";
import { Redirect, useLocalSearchParams } from "expo-router";

/** A workspace invitation. Signing in or creating an account comes back here. */
export default function InvitationRoute() {
  const current = authClient.useSession();
  const invitationId = firstParam(useLocalSearchParams<{ invitationId: string }>().invitationId);
  if (current.isPending) return <LoadingScreen label="Checking your session." />;
  if (!invitationId) return <Redirect href="/organizations" />;
  if (!current.data) return <Redirect href={{ pathname: "/login", params: { invitationId } }} />;
  if (!current.data.user.emailVerified)
    return <VerifyEmailScreen email={current.data.user.email} />;
  return <AcceptInvitationScreen invitationId={invitationId} />;
}
