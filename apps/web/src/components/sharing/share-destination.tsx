import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useEffect, useState } from "react";

import { RecentChannels } from "./recent-channels";
import { ShareForm } from "./share-form";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { Button } from "@/components/ui/button";
import { conversationLabel } from "@/lib/messaging/conversations";
import { shareDrafts } from "@/lib/sharing/browser-store";
import { shareDestinationURL, type ShareSelection } from "@/lib/sharing/destination";
import type { ShareDraft } from "@/lib/sharing/store";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { organizationsQueryOptions } from "@/queries/organizations/options";
import { useActivateOrganization } from "@/queries/organizations/selection-mutations";
import { shareMessageMutationOptions } from "@/queries/sharing/mutations";
import { recentShareChannelsQueryOptions } from "@/queries/sharing/options";
import { toast } from "sonner";

export function ShareDestination({
  draft,
  userId,
  activeOrganizationId,
  initialSelection,
}: {
  draft: ShareDraft;
  userId: string;
  activeOrganizationId?: string | null;
  initialSelection?: ShareSelection;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const organizations = useQuery({ ...organizationsQueryOptions(), staleTime: 0 });
  const recent = useQuery(recentShareChannelsQueryOptions(userId));
  const [selectedWorkspace, setWorkspace] = useState(
    draft.submission?.organizationId ??
      initialSelection?.organizationId ??
      activeOrganizationId ??
      "",
  );
  const [selectedConversation, setConversation] = useState<string | null>(
    initialSelection?.conversationId ?? null,
  );
  const [editedBody, setBody] = useState(draft.body);
  const [persistedBody, setPersistedBody] = useState(draft.body);
  const [cancelling, setCancelling] = useState(false);
  const workspaceId =
    draft.submission?.organizationId ||
    selectedWorkspace ||
    (organizations.data?.length === 1 ? organizations.data[0]!.id : "");
  const conversationId = draft.submission?.conversationId ?? selectedConversation ?? "";
  const body = draft.submission?.body ?? editedBody;
  const locked = !!draft.submission;
  const member = organizations.data?.some((organization) => organization.id === workspaceId);
  const needsSwitch = !!workspaceId && workspaceId !== activeOrganizationId;
  const conversations = useQuery({
    ...conversationsQueryOptions(workspaceId),
    enabled: !!member && !needsSwitch,
  });
  const choices = (member && !needsSwitch ? (conversations.data ?? []) : []).filter(
    (conversation) => conversation.canPost && conversation.joined,
  );
  const suggestedConversation = recent.data?.find(
    (channel) =>
      channel.organizationId === workspaceId &&
      choices.some((conversation) => conversation.id === channel.conversationId),
  )?.conversationId;
  const suggestionReady = !needsSwitch && conversations.isSuccess && !recent.isPending;
  // Resolve the initial suggestion once. Refreshes must not change the send destination.
  if (selectedConversation === null && !locked && suggestionReady)
    setConversation(recent.isError ? "" : (suggestedConversation ?? ""));
  const send = useMutation(shareMessageMutationOptions(client, userId, draft.id));
  const activate = useActivateOrganization(
    shareDestinationURL(draft.id, {
      organizationId: workspaceId,
      conversationId: conversationId || undefined,
    }),
  );
  const switchWorkspace = useMutation({
    mutationFn: async () => {
      if (!locked) await shareDrafts.saveBody(draft.id, userId, body);
      return activate.mutateAsync(workspaceId);
    },
  });
  const discard = useMutation({
    mutationFn: () => shareDrafts.discard(draft.id, userId),
    onSuccess: () => navigate({ to: "/messages" }),
  });
  const pending = send.isPending || switchWorkspace.isPending || discard.isPending;
  const availableDestination =
    !!member && !needsSwitch && choices.some((conversation) => conversation.id === conversationId);
  const canSend =
    availableDestination && !conversations.isError && !!(body.trim() || draft.files?.length);
  const recentSelection = recent.data?.find(
    (channel) =>
      channel.organizationId === workspaceId && channel.conversationId === conversationId,
  );

  useEffect(() => {
    if (locked || pending || body === persistedBody) return;
    const timeout = setTimeout(() => {
      void shareDrafts
        .saveBody(draft.id, userId, body)
        .then(() => setPersistedBody(body))
        .catch((error: Error) =>
          toast.error(
            actionErrorMessage(error, "Couldn’t preserve your changes. Keep this page open."),
          ),
        );
    }, 300);
    return () => clearTimeout(timeout);
  }, [body, persistedBody, draft.id, locked, pending, userId]);

  if (organizations.isPending) return <LoadingState variant="compact" label="Loading workspaces" />;
  if (organizations.error)
    return (
      <ErrorState
        variant="compact"
        title="Couldn’t load workspaces"
        onRetry={() => void organizations.refetch()}
      />
    );
  if (!organizations.data.length)
    return (
      <ContentNotice
        variant="compact"
        title="A workspace is required"
        description="Create or join a workspace, then share this content again."
        action={
          <Button asChild>
            <Link to="/organizations">Open workspaces</Link>
          </Button>
        }
      />
    );

  return (
    <>
      <ShareForm
        files={draft.files}
        recentChannels={
          <RecentChannels
            channels={recent.data ?? []}
            loading={recent.isPending}
            failed={recent.isError}
            disabled={locked || pending}
            workspaceId={workspaceId}
            conversationId={conversationId}
            onSelect={(channel) => {
              setWorkspace(channel.organizationId);
              setConversation(channel.conversationId);
            }}
            onRetry={() => void recent.refetch()}
          />
        }
        switchDestination={
          !recent.isError && recentSelection
            ? conversationLabel({ ...recentSelection, kind: "channel" })
            : undefined
        }
        body={body}
        workspaceId={workspaceId}
        conversationId={conversationId}
        workspaces={organizations.data.map((organization) => ({
          value: organization.id,
          label: organization.name,
        }))}
        conversations={choices.map((conversation) => ({
          value: conversation.id,
          label: `${conversationName(conversation)}${conversation.partner ? " (External)" : ""}`,
          icon: <ConversationKindIcon kind={conversation.kind} private={conversation.private} />,
        }))}
        needsSwitch={needsSwitch}
        locked={locked}
        pending={pending}
        error={send.error ?? switchWorkspace.error}
        loadingConversations={conversations.isPending}
        conversationsError={conversations.isError}
        canSend={canSend}
        onBodyChange={setBody}
        onBodyBlur={() => {
          if (!locked && !pending)
            void shareDrafts
              .saveBody(draft.id, userId, body)
              .then(() => setPersistedBody(body))
              .catch((error: Error) =>
                toast.error(actionErrorMessage(error, "Couldn’t preserve your changes.")),
              );
        }}
        onWorkspaceChange={(id) => {
          setWorkspace(id);
          setConversation("");
        }}
        onConversationChange={setConversation}
        onSwitch={() => switchWorkspace.mutate()}
        onSend={() => {
          if (canSend && !pending)
            send.mutate({ organizationId: workspaceId, conversationId, body });
        }}
        onCancel={() => setCancelling(true)}
        onRetryConversations={() => void conversations.refetch()}
        onReload={() => window.location.reload()}
      />
      {cancelling && (
        <ConfirmDialog
          title="Cancel this share?"
          description={
            locked
              ? "This removes the pending share from this device. It does not undo a message that may already have been sent."
              : "The shared content and your changes will be removed from this device."
          }
          destructive
          confirmLabel="Cancel share"
          cancelLabel="Keep sharing"
          pending={discard.isPending}
          error={discard.error}
          onConfirm={() => discard.mutate()}
          onClose={() => setCancelling(false)}
        />
      )}
    </>
  );
}
