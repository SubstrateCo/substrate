import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ShareDestination } from "./share-destination";
import { ShareUnavailable } from "./share-unavailable";
import { AuthFrame } from "@/components/auth/auth-frame";
import { SignOutButton } from "@/components/auth/sign-out/sign-out-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { PageLoading } from "@/components/feedback/states/page-loading";
import { Button } from "@/components/ui/button";
import { canStageShares } from "@/lib/sharing/browser-store";
import type { ShareSelection } from "@/lib/sharing/destination";
import { incomingShareQueryOptions } from "@/queries/sharing/options";

export function ShareIntake(props: {
  draftId: string;
  userId: string;
  email: string;
  activeOrganizationId?: string | null;
  initialSelection?: ShareSelection;
}) {
  if (!canStageShares())
    return (
      <ShareUnavailable description="This browser cannot safely store incoming shares. Open Substrate in a supported browser." />
    );
  return (
    <IncomingShare
      key={`${props.userId}:${props.draftId}:${props.initialSelection?.organizationId ?? ""}:${props.initialSelection?.conversationId ?? ""}`}
      {...props}
    />
  );
}

function IncomingShare({
  draftId,
  userId,
  email,
  activeOrganizationId,
  initialSelection,
}: {
  draftId: string;
  userId: string;
  email: string;
  activeOrganizationId?: string | null;
  initialSelection?: ShareSelection;
}) {
  const draft = useQuery(incomingShareQueryOptions(userId, draftId));
  if (draft.isPending) return <PageLoading />;
  if (draft.error) {
    return (
      <AuthFrame title="Share to Substrate" actions={<SignOutButton />}>
        <ErrorState
          variant="compact"
          title="This share is unavailable"
          description="It may have expired, been cancelled, or belong to another account. Share it again from the source app."
          onRetry={() => void draft.refetch()}
        />
      </AuthFrame>
    );
  }
  const receipt = draft.data.receipt;
  return (
    <AuthFrame
      title={receipt ? "Message sent" : "Share to Substrate"}
      actions={<SignOutButton />}
      footer={<span className="min-w-0 wrap-anywhere">Signed in as {email}</span>}
    >
      {receipt ? (
        <ContentNotice
          variant="compact"
          title="Shared successfully"
          description="The message was sent to the selected conversation."
          action={
            <Button asChild>
              <Link
                to="/messages"
                search={{
                  workspaceId: receipt.organizationId,
                  conversationId: receipt.conversationId,
                  messageId: receipt.id,
                }}
              >
                Open message
              </Link>
            </Button>
          }
        />
      ) : (
        <ShareDestination
          draft={draft.data}
          userId={userId}
          activeOrganizationId={activeOrganizationId}
          initialSelection={initialSelection}
        />
      )}
    </AuthFrame>
  );
}
