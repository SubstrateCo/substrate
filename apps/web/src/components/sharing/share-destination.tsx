import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useCallback, useEffect, useState } from "react";

import { RecentChannels, type RecentShareChannel } from "./recent-channels";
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

type ShareDestinationProps = {
  draft: ShareDraft;
  userId: string;
  activeOrganizationId?: string | null;
  initialSelection?: ShareSelection;
};

function useShareSelection({
  draft: { submission },
  userId,
  activeOrganizationId,
  initialSelection,
}: ShareDestinationProps) {
  const organizations = useQuery({ ...organizationsQueryOptions(), staleTime: 0 });
  const recent = useQuery(recentShareChannelsQueryOptions(userId));
  const [selection, setSelection] = useState<ShareSelection>(() => ({
    organizationId:
      submission?.organizationId ?? initialSelection?.organizationId ?? activeOrganizationId ?? "",
    conversationId: initialSelection?.conversationId,
  }));
  const workspaceId =
    submission?.organizationId ||
    selection.organizationId ||
    (organizations.data?.length === 1 ? organizations.data[0]!.id : "");
  const conversationId = submission?.conversationId ?? selection.conversationId ?? "";
  const needsSwitch = !!workspaceId && workspaceId !== activeOrganizationId;
  const canListConversations =
    !needsSwitch && !!organizations.data?.some((organization) => organization.id === workspaceId);
  const conversations = useQuery({
    ...conversationsQueryOptions(workspaceId),
    enabled: canListConversations,
  });
  const choices = canListConversations
    ? (conversations.data?.filter((conversation) => conversation.canPost && conversation.joined) ??
      [])
    : [];
  const isChoice = (id: string) => choices.some((conversation) => conversation.id === id);
  const channels = recent.isError ? [] : (recent.data ?? []);
  const suggestionReady = !needsSwitch && conversations.isSuccess && !recent.isPending;
  // Resolve the initial suggestion once. Refreshes must not change the send destination.
  if (selection.conversationId === undefined && !submission && suggestionReady) {
    const suggested = channels.find(
      (channel) => channel.organizationId === workspaceId && isChoice(channel.conversationId),
    );
    setSelection({ ...selection, conversationId: suggested?.conversationId ?? "" });
  }
  const recentSelection = channels.find(
    (channel) =>
      channel.organizationId === workspaceId && channel.conversationId === conversationId,
  );
  return {
    organizations,
    canPost: isChoice(conversationId) && !conversations.isError,
    recentChannels: {
      channels,
      loading: recent.isPending,
      failed: recent.isError,
      selected: recentSelection,
      onSelect: ({ organizationId, conversationId }: RecentShareChannel) =>
        setSelection({ organizationId, conversationId }),
      onRetry: () => void recent.refetch(),
    },
    destination: {
      workspaceId,
      conversationId,
      needsSwitch,
      switchDestination: recentSelection
        ? conversationLabel({ ...recentSelection, kind: "channel" })
        : undefined,
      conversations: choices.map((conversation) => ({
        value: conversation.id,
        label: `${conversationName(conversation)}${conversation.partner ? " (External)" : ""}`,
        icon: <ConversationKindIcon kind={conversation.kind} private={conversation.private} />,
      })),
      conversationStatus: conversations.status,
      onWorkspaceChange: (organizationId: string) =>
        setSelection({ organizationId, conversationId: "" }),
      onConversationChange: (conversationId: string) =>
        setSelection({ ...selection, conversationId }),
      onRetryConversations: () => void conversations.refetch(),
    },
  };
}

export function ShareDestination(props: ShareDestinationProps) {
  const { draft, userId } = props;
  const client = useQueryClient();
  const navigate = useNavigate();
  const { organizations, recentChannels, destination, canPost } = useShareSelection(props);
  const { workspaceId, conversationId } = destination;
  const [editedBody, setBody] = useState(draft.body);
  const [persistedBody, setPersistedBody] = useState(draft.body);
  const [cancelling, setCancelling] = useState(false);
  const body = draft.submission?.body ?? editedBody;
  const locked = !!draft.submission;
  const send = useMutation(shareMessageMutationOptions(client, userId, draft.id));
  const activate = useActivateOrganization(
    shareDestinationURL(draft.id, {
      organizationId: workspaceId,
      conversationId: conversationId || undefined,
    }),
  );
  const persist = useCallback(async () => {
    await shareDrafts.saveBody(draft.id, userId, body);
    setPersistedBody(body);
  }, [draft.id, userId, body]);
  const switchWorkspace = useMutation({
    mutationFn: async () => {
      if (!locked) await persist();
      return activate.mutateAsync(workspaceId);
    },
  });
  const discard = useMutation({
    mutationFn: () => shareDrafts.discard(draft.id, userId),
    onSuccess: () => navigate({ to: "/messages" }),
  });
  const pending = send.isPending || switchWorkspace.isPending || discard.isPending;
  const canSend = canPost && !!(body.trim() || draft.files?.length);

  const saveBody = useCallback(
    (fallback: string) => {
      void persist().catch((error: Error) => toast.error(actionErrorMessage(error, fallback)));
    },
    [persist],
  );
  useEffect(() => {
    if (locked || pending || body === persistedBody) return;
    const timeout = setTimeout(
      () => saveBody("Couldn’t preserve your changes. Keep this page open."),
      300,
    );
    return () => clearTimeout(timeout);
  }, [body, persistedBody, locked, pending, saveBody]);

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
        {...destination}
        recentChannels={<RecentChannels {...recentChannels} disabled={locked || pending} />}
        body={body}
        workspaces={organizations.data.map((organization) => ({
          value: organization.id,
          label: organization.name,
        }))}
        locked={locked}
        pending={pending}
        error={send.error ?? switchWorkspace.error}
        canSend={canSend}
        onBodyChange={setBody}
        onBodyBlur={() => {
          if (!locked && !pending) saveBody("Couldn’t preserve your changes.");
        }}
        onSwitch={() => switchWorkspace.mutate()}
        onSend={() => {
          if (canSend && !pending)
            send.mutate({ organizationId: workspaceId, conversationId, body });
        }}
        onCancel={() => setCancelling(true)}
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
