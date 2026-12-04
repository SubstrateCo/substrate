import {
  pendingInvitationStatus,
  sharingEventLabels,
  type SharingConfirmation,
} from "@substrate/contracts/messaging/sharing";

import { useQuery } from "@tanstack/react-query";

import { useRef, type ReactNode } from "react";

import { ConversationSharingForm } from "./conversation-sharing-form";
import type { SharingDetails } from "@/api/messaging/sharing";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { PersonAvatar } from "@/components/people/person-avatar";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import { resourceState, type ResourceStatus } from "@/lib/resource-state";
import { useSharingAction } from "@/queries/messaging/sharing/mutations";
import { sharingOptions } from "@/queries/messaging/sharing/options";
import { Building2, Mail, RotateCcw, TriangleAlert, UserMinus, X } from "lucide-react";
import { toast } from "sonner";

const confirmCopy = {
  disconnect: {
    title: (name: string) => `Stop sharing with ${name}?`,
    description:
      "Everyone from this organization loses access to this conversation. Its pending invitations here are revoked. Earlier messages and the organization connection stay.",
    confirm: "Remove access",
    done: (name: string) => `${name} no longer has access.`,
  },
  remove: {
    title: (name: string) => `Remove ${name}?`,
    description:
      "They lose access to messages, search, and agent sources here. Their earlier messages stay. A new invitation is needed to add them again.",
    confirm: "Remove access",
    done: (name: string) => `${name} no longer has access.`,
  },
  revoke: {
    title: (name: string) => `Revoke the invitation to ${name}?`,
    description: "The link in their email stops working. You can invite them again later.",
    confirm: "Revoke invitation",
    done: (name: string) => `Invitation to ${name} revoked.`,
  },
};

function inviteHint(details: SharingDetails) {
  if (!details.host) return "You can invite people from your own organization only.";
  if (details.kind === "channel")
    return "They accept from their own organization, and its admins must approve before they can read this channel.";
  return "They accept from their own organization before they get access.";
}

export function SharingManager({
  organizationId,
  conversationId,
  name,
  onClose,
  onRestoreFocus,
}: {
  organizationId: string;
  conversationId: string;
  name: string | undefined;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const details = useQuery(sharingOptions(organizationId, conversationId));
  const load = resourceState(details);
  const blocked = load.status === "unavailable";
  const data = load.data;
  const now = useExpiryTime(data?.invitations.map((invite) => invite.expiresAt));
  const confirmFallback = useRef<HTMLElement>(null);
  const {
    value: confirmation,
    open: confirm,
    close: closeConfirmation,
    restoreFocus: restoreConfirmFocus,
  } = useStateDialog<SharingConfirmation>(confirmFallback);
  const action = useSharingAction(organizationId, conversationId);
  if (blocked && confirmation) closeConfirmation();
  const copy = confirmation && confirmCopy[confirmation.kind];
  const retry = () => void details.refetch();
  return (
    <>
      <ConversationSharingForm
        key={blocked ? "unavailable" : "available"}
        title={`External collaboration for ${name ?? "a conversation you can’t open"}`}
        available={!!data}
        organizationId={organizationId}
        channel={data?.kind === "channel"}
        host={data?.host ?? false}
        onShare={(partnerOrganizationId, onSuccess) =>
          action.mutate({ kind: "share", partnerOrganizationId }, { onSuccess })
        }
        hint={data ? inviteHint(data) : undefined}
        inputRef={confirmFallback}
        pending={action.isPending}
        onClose={onClose}
        onRestoreFocus={onRestoreFocus}
        onInvite={(email, onSuccess) => action.mutate({ kind: "invite", email }, { onSuccess })}
        error={
          action.variables?.kind === "invite" || action.variables?.kind === "share"
            ? action.error
            : undefined
        }
      >
        <SharingLoadNotice status={load.status} onRetry={retry} />
        {data && (
          <SharingDetailsView
            details={data}
            organizationId={organizationId}
            now={now}
            pending={action.isPending}
            onDisconnect={(id) =>
              confirm({
                kind: "disconnect",
                id,
                name:
                  data.connections.find((connection) => connection.organizationId === id)?.name ??
                  "this organization",
              })
            }
            onRemove={(id) =>
              confirm({
                kind: "remove",
                id,
                name:
                  data.participants.find((person) => person.actorId === id)?.name ?? "this person",
              })
            }
            onResend={(id) =>
              action.mutate(
                { kind: "resend", id },
                {
                  onSuccess: () =>
                    toast.success(
                      data.invitations.find((invite) => invite.id === id)?.delivery === "in-app"
                        ? "In-app request sent again."
                        : "Invitation email resent.",
                    ),
                  onError: (error) =>
                    toast.error(
                      actionErrorMessage(error, "We couldn’t resend this invitation. Try again."),
                    ),
                },
              )
            }
            onRevoke={(id) =>
              confirm({
                kind: "revoke",
                id,
                name: data.invitations.find((invite) => invite.id === id)?.email ?? "this person",
              })
            }
          />
        )}
      </ConversationSharingForm>
      {!blocked && confirmation && copy && (
        <ConfirmDialog
          title={copy.title(confirmation.name)}
          description={copy.description}
          confirmLabel={copy.confirm}
          destructive
          pending={action.isPending}
          error={action.error}
          errorDescription="We couldn’t change access. Try again."
          onClose={closeConfirmation}
          onRestoreFocus={restoreConfirmFocus}
          onConfirm={() =>
            action.mutate(
              { kind: confirmation.kind, id: confirmation.id },
              {
                onSuccess: () => {
                  closeConfirmation();
                  toast.success(confirmCopy[confirmation.kind].done(confirmation.name));
                },
              },
            )
          }
        />
      )}
    </>
  );
}

function SharingLoadNotice({ status, onRetry }: { status: ResourceStatus; onRetry: () => void }) {
  if (status === "loading") return <SharingDetailsLoading />;
  if (status === "ready") return null;
  if (status === "stale")
    return (
      <StaleNotice title="This list is from earlier and may be out of date." onRetry={onRetry} />
    );
  if (status === "unavailable")
    return (
      <ErrorState
        title="Sharing unavailable"
        description="Only the people who manage this conversation, and organization admins, can manage sharing."
      />
    );
  return (
    <ErrorState
      title="Sharing unavailable"
      description="We couldn’t load sharing. Check your connection and try again."
      onRetry={onRetry}
    />
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-1">
      <Heading level={3} variant="label">
        {title}
      </Heading>
      <ul className="grid gap-0.5">{children}</ul>
    </section>
  );
}

function Row({
  icon,
  title,
  status,
  warning = false,
  actions,
}: {
  icon: ReactNode;
  title: ReactNode;
  status: ReactNode;
  warning?: boolean;
  actions?: ReactNode;
}) {
  return (
    <Item asChild size="xs" className="group/row">
      <li>
        <ItemMedia>{icon}</ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle className="max-w-full">{title}</ItemTitle>
          <ItemDescription>
            <span
              className={
                warning ? "flex items-center gap-1 font-medium text-warning-text" : undefined
              }
            >
              {warning && (
                <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />
              )}
              {status}
            </span>
          </ItemDescription>
        </ItemContent>
        {actions && <ItemActions>{actions}</ItemActions>}
      </li>
    </Item>
  );
}

const iconBox = "flex size-6 shrink-0 items-center justify-center rounded-md bg-muted";

function SharingDetailsLoading() {
  return (
    <div role="status" aria-label="Loading sharing">
      <ul aria-hidden="true" className="grid gap-0.5">
        {[0, 1].map((index) => (
          <Row
            key={index}
            icon={<Skeleton className="size-6 shrink-0" />}
            title={<SkeletonText width="8rem" />}
            status={<SkeletonText width="6rem" />}
          />
        ))}
      </ul>
    </div>
  );
}

function SharingDetailsView({
  details,
  organizationId,
  now,
  pending,
  onDisconnect,
  onRemove,
  onResend,
  onRevoke,
}: {
  details: SharingDetails;
  organizationId: string;
  now: number;
  pending: boolean;
  onDisconnect: (id: string) => void;
  onRemove: (id: string) => void;
  onResend: (id: string) => void;
  onRevoke: (id: string) => void;
}) {
  const organizationName = (id: string) =>
    details.connections.find((connection) => connection.organizationId === id)?.name;
  const invitations = details.invitations.filter((invite) => invite.status === "pending");
  const sections = [details.connections, details.participants, invitations, details.events];
  if (sections.every((rows) => rows.length === 0))
    return (
      <p className="text-sm text-muted-foreground">
        No one outside your organization has access yet.
      </p>
    );
  return (
    <div className="grid gap-5">
      {details.connections.length > 0 && (
        <Section title="Organizations">
          {details.connections.map((connection) => (
            <Row
              key={connection.organizationId}
              icon={
                <span className={iconBox}>
                  <Building2 aria-hidden="true" className="size-3.5 text-muted-foreground" />
                </span>
              }
              title={connection.name}
              status={connection.disconnectedAt ? "Not shared here" : "Shared here"}
              actions={
                !connection.disconnectedAt && (
                  <Button
                    size="sm"
                    variant="destructive-ghost"
                    disabled={pending}
                    onClick={() => onDisconnect(connection.organizationId)}
                  >
                    Stop sharing
                  </Button>
                )
              }
            />
          ))}
        </Section>
      )}
      {details.participants.length > 0 && (
        <Section title="People">
          {details.participants.map((person) => {
            const from = organizationName(person.organizationId) ?? "External";
            return (
              <Row
                key={person.actorId}
                icon={<PersonAvatar name={person.name} image={person.image} />}
                title={person.name}
                status={
                  person.consentedAt ? from : `${from} · Must accept again to read new messages`
                }
                warning={!person.consentedAt}
                actions={
                  <RowActions label={`Actions for ${person.name}`}>
                    <RowAction
                      label={`Remove ${person.name}`}
                      destructive
                      disabled={pending}
                      onClick={() => onRemove(person.actorId)}
                    >
                      <UserMinus />
                    </RowAction>
                  </RowActions>
                }
              />
            );
          })}
        </Section>
      )}
      {invitations.length > 0 && (
        <Section title="Invitations">
          {invitations.map((invite) => {
            const status = pendingInvitationStatus(invite, now);
            return (
              <Row
                key={invite.id}
                icon={
                  <span className={iconBox}>
                    <Mail aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  </span>
                }
                title={<span className="wrap-anywhere">{invite.email}</span>}
                status={status.text}
                warning={status.warning}
                actions={
                  <RowActions label={`Actions for ${invite.email}`}>
                    {invite.senderOrganizationId === organizationId && (
                      <RowAction
                        label="Resend invitation"
                        disabled={pending}
                        onClick={() => onResend(invite.id)}
                      >
                        <RotateCcw />
                      </RowAction>
                    )}
                    <RowAction
                      label="Revoke invitation"
                      destructive
                      disabled={pending}
                      onClick={() => onRevoke(invite.id)}
                    >
                      <X />
                    </RowAction>
                  </RowActions>
                }
              />
            );
          })}
        </Section>
      )}
      {details.events.length > 0 && (
        <section className="grid gap-1">
          <Heading level={3} variant="label">
            Activity
          </Heading>
          <ul className="grid gap-1.5">
            {details.events.map((event) => (
              <li key={event.id} className="flex items-baseline gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{event.userName}</span>{" "}
                  <span className="text-muted-foreground">{sharingEventLabels[event.action]}</span>
                </span>
                <Timestamp
                  value={event.createdAt}
                  format="relative"
                  className="shrink-0 text-xs text-muted-foreground"
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
