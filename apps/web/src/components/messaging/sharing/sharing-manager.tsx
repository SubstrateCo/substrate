import {
  sharingEventLabels,
  type SharingConfirmation,
} from "@substrate/contracts/messaging/sharing";

import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { ConversationSharingForm } from "./conversation-sharing-form";
import type { SharingDetails } from "@/api/messaging/sharing";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { PeopleList } from "@/components/people/people-list";
import { PersonRow } from "@/components/people/person-row";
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
import { actorIdentity } from "@/lib/actors/identity";
import { resourceState, type ResourceStatus } from "@/lib/resource-state";
import { useSharingAction } from "@/queries/messaging/sharing/mutations";
import { sharingOptions } from "@/queries/messaging/sharing/options";
import { Building2 } from "lucide-react";
import { toast } from "sonner";

const confirmCopy = {
  disconnect: {
    title: (name: string) => `Stop sharing with ${name}?`,
    description:
      "Everyone from this organization loses access to this channel. Earlier messages and the organization connection stay.",
    confirm: "Stop sharing",
    done: (name: string) => `${name} no longer has access.`,
  },
  remove: {
    title: (name: string) => `Remove ${name}?`,
    description:
      "They lose access to messages, search, and agent sources here. Their earlier messages stay.",
    confirm: "Remove access",
    done: (name: string) => `${name} no longer has access.`,
  },
};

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
  const {
    value: confirmation,
    open: confirm,
    close: closeConfirmation,
    restoreFocus: restoreConfirmFocus,
  } = useStateDialog<SharingConfirmation>();
  const action = useSharingAction(organizationId, conversationId);
  if (blocked && confirmation) closeConfirmation();
  const copy = confirmation && confirmCopy[confirmation.kind];
  const retry = () => void details.refetch();
  const channel = name ?? "a channel you can’t open";
  return (
    <>
      <ConversationSharingForm
        key={blocked ? "unavailable" : "available"}
        title={data && !data.host ? `Sharing for ${channel}` : `Share ${channel}`}
        available={!!data}
        organizationId={organizationId}
        host={data?.host ?? true}
        sharedWith={
          data?.connections
            .filter((connection) => !connection.disconnectedAt)
            .map((connection) => connection.organizationId) ?? []
        }
        onShare={(partnerOrganizationId, onSuccess) =>
          action.mutate(
            { kind: "share", partnerOrganizationId },
            {
              onSuccess: () => {
                onSuccess();
                toast.success("Channel shared.");
              },
            },
          )
        }
        pending={action.isPending}
        onClose={onClose}
        onRestoreFocus={onRestoreFocus}
        error={action.variables?.kind === "share" ? action.error : undefined}
      >
        <SharingLoadNotice status={load.status} onRetry={retry} />
        {data && (
          <SharingDetailsView
            details={data}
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
        description="Only the channel owner, and admins of an organization it is shared with, can manage sharing."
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
  actions,
}: {
  icon: ReactNode;
  title: ReactNode;
  status: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <Item asChild size="xs" className="group/row">
      <li>
        <ItemMedia>{icon}</ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle className="max-w-full">{title}</ItemTitle>
          <ItemDescription>{status}</ItemDescription>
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
  pending,
  onDisconnect,
  onRemove,
}: {
  details: SharingDetails;
  pending: boolean;
  onDisconnect: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const organizationName = (id: string) =>
    details.connections.find((connection) => connection.organizationId === id)?.name;
  const organizations = details.connections.filter((connection) => !connection.disconnectedAt);
  if ([organizations, details.participants, details.events].every((rows) => rows.length === 0))
    return <p className="text-sm text-muted-foreground">Not shared with any organization yet.</p>;
  return (
    <div className="grid gap-5">
      {organizations.length > 0 && (
        <Section title="Shared with">
          {organizations.map((connection) => (
            <Row
              key={connection.organizationId}
              icon={
                <span className={iconBox}>
                  <Building2 aria-hidden="true" className="size-3.5 text-muted-foreground" />
                </span>
              }
              title={connection.name}
              status="Members can join"
              actions={
                <Button
                  size="sm"
                  variant="destructive-ghost"
                  disabled={pending}
                  onClick={() => onDisconnect(connection.organizationId)}
                >
                  Stop sharing
                </Button>
              }
            />
          ))}
        </Section>
      )}
      {details.participants.length > 0 && (
        <section className="grid gap-1">
          <Heading level={3} variant="label">
            Partner members
            <span className="font-normal text-muted-foreground tabular-nums">
              {" "}
              · {details.participants.length}
            </span>
          </Heading>
          <PeopleList
            label="Partner members"
            items={details.participants.toSorted((a, b) => a.name.localeCompare(b.name))}
            itemKey={(person) => person.actorId}
            searchable={(person) => person}
            renderItem={(person) => (
              <PersonRow
                actor={actorIdentity(person)}
                meta={organizationName(person.organizationId) ?? "Partner"}
                disabled={pending}
                remove={{
                  label: `Remove ${person.name}`,
                  onRemove: () => onRemove(person.actorId),
                }}
              />
            )}
          />
        </section>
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
