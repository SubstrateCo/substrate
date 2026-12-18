import {
  sharingEventLabels,
  type SharingConfirmation,
} from "@substrate/contracts/messaging/sharing";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import type { SharingDetails } from "@/api/messaging/sharing";
import { ConnectOrganizationDialog } from "@/components/connections/connection-dialogs";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { OptionSelect } from "@/components/forms/option-select";
import { PeopleList } from "@/components/people/people-list";
import { PersonRow } from "@/components/people/person-row";
import { AccessSheet, AccessSheetBody } from "@/components/records/management/access-sheet";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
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
import { useConnectionAction } from "@/queries/connections/mutations";
import { connectionOptions } from "@/queries/connections/options";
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
  },
  remove: {
    title: (name: string) => `Remove ${name}?`,
    description:
      "They lose access to messages, search, and agent sources here. Their earlier messages stay.",
    confirm: "Remove access",
  },
};

/**
 * The host shares a channel with a connected organization in one step. A partner admin only
 * reviews and ends their own organization's access, so their dialog has no form.
 */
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
  const host = data?.host ?? true;
  const dialog = useStateDialog<SharingConfirmation>();
  const confirmation = dialog.value;
  const action = useSharingAction(organizationId, conversationId);
  if (blocked && confirmation) dialog.close();
  const copy = confirmation && confirmCopy[confirmation.kind];
  const retry = () => void details.refetch();
  const channel = name ?? "a channel you can’t open";
  return (
    <>
      <AccessSheet
        key={blocked ? "unavailable" : "available"}
        title={host ? `Share ${channel}` : `Sharing for ${channel}`}
        description={
          host
            ? "Share this channel with a connected organization. Its members can use it right away."
            : "Shared with your organization."
        }
        pending={action.isPending}
        onClose={onClose}
        onRestoreFocus={onRestoreFocus}
      >
        <AccessSheetBody>
          {host && data && (
            <ShareChannelForm
              organizationId={organizationId}
              sharedWith={data.connections
                .filter((connection) => !connection.disconnectedAt)
                .map((connection) => connection.organizationId)}
              pending={action.isPending}
              error={action.variables?.kind === "share" ? action.error : undefined}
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
            />
          )}
          <SharingLoadNotice status={load.status} onRetry={retry} />
          {data && (
            <SharingDetailsView details={data} pending={action.isPending} onConfirm={dialog.open} />
          )}
        </AccessSheetBody>
      </AccessSheet>
      {!blocked && confirmation && copy && (
        <ConfirmDialog
          title={copy.title(confirmation.name)}
          description={copy.description}
          confirmLabel={copy.confirm}
          destructive
          pending={action.isPending}
          error={action.error}
          errorDescription="We couldn’t change access. Try again."
          onClose={dialog.close}
          onRestoreFocus={dialog.restoreFocus}
          onConfirm={() =>
            action.mutate(
              { kind: confirmation.kind, id: confirmation.id },
              {
                onSuccess: () => {
                  dialog.close();
                  toast.success(`${confirmation.name} no longer has access.`);
                },
              },
            )
          }
        />
      )}
    </>
  );
}

function ShareChannelForm({
  organizationId,
  sharedWith,
  pending,
  error,
  onShare,
}: {
  organizationId: string;
  /** Organizations the channel is already shared with. */
  sharedWith: string[];
  pending: boolean;
  error?: Error | null;
  onShare: (partnerOrganizationId: string, onSuccess: () => void) => void;
}) {
  const connections = useQuery(connectionOptions(organizationId));
  const [selected, setSelected] = useState("");
  const [connecting, setConnecting] = useState(false);
  const partners = (connections.data?.connections ?? []).filter(
    (connection) =>
      connection.approval === "active" &&
      !connection.disconnectedAt &&
      !sharedWith.includes(connection.partnerOrganizationId),
  );
  const data = connections.error ? undefined : connections.data;
  const noPartners = !!data && !partners.length;
  return (
    <>
      <div className="grid gap-2">
        {connections.error && (
          <ErrorState
            variant="compact"
            title="Couldn’t load connections"
            onRetry={() => void connections.refetch()}
          />
        )}
        {data && noPartners && (
          <NoPartners
            admin={data.admin}
            connected={data.connections.length > 0}
            onConnect={() => setConnecting(true)}
          />
        )}
        {!connections.error && !noPartners && (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (selected && !pending) onShare(selected, () => setSelected(""));
            }}
          >
            <div className="min-w-0 flex-1 basis-48">
              <Field>
                <FieldLabel htmlFor="sharing-partner">Organization</FieldLabel>
                <OptionSelect
                  value={selected}
                  onChange={setSelected}
                  options={partners.map((partner) => ({
                    value: partner.partnerOrganizationId,
                    label: partner.name,
                  }))}
                  trigger={{ id: "sharing-partner", width: "fill" }}
                  placeholder={
                    connections.isPending ? "Loading organizations" : "Choose an organization"
                  }
                  disabled={pending || connections.isPending}
                />
              </Field>
            </div>
            <PendingButton type="submit" pending={pending} disabled={!selected}>
              Share
            </PendingButton>
          </form>
        )}
        <FormMessage error={error} errorDescription="We couldn’t share this channel. Try again." />
      </div>
      {connecting && (
        <ConnectFromSharing organizationId={organizationId} onClose={() => setConnecting(false)} />
      )}
    </>
  );
}

function NoPartners({
  admin,
  connected,
  onConnect,
}: {
  admin: boolean;
  connected: boolean;
  onConnect: () => void;
}) {
  const message = connected
    ? "This channel is shared with every connected organization."
    : "Your workspace isn’t connected to another organization yet.";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">
        {message}
        {!admin && " An owner or admin can connect one in Settings."}
      </p>
      {admin && (
        <Button type="button" variant="outline" onClick={onConnect}>
          Connect an organization
        </Button>
      )}
    </div>
  );
}

function ConnectFromSharing({
  organizationId,
  onClose,
}: {
  organizationId: string;
  onClose: () => void;
}) {
  const action = useConnectionAction(organizationId);
  return (
    <ConnectOrganizationDialog
      pending={action.isPending}
      error={action.error}
      onClose={onClose}
      onRestoreFocus={() => {}}
      onInvite={(email) =>
        action.mutate(
          { kind: "invite", email },
          {
            onSuccess: () => {
              toast.success("Invitation sent. Share the channel after they accept.");
              onClose();
            },
          },
        )
      }
    />
  );
}

function SharingLoadNotice({ status, onRetry }: { status: ResourceStatus; onRetry: () => void }) {
  if (status === "loading") return <SharingDetailsLoading />;
  if (status === "ready" || status === "stale") return null;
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
    <Item asChild size="xs">
      <li className="group/row">
        <ItemMedia>{icon}</ItemMedia>
        <ItemContent>
          <div className="flex min-w-0">
            <ItemTitle>{title}</ItemTitle>
          </div>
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
            icon={
              <div className="size-6 shrink-0">
                <Skeleton />
              </div>
            }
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
  onConfirm,
}: {
  details: SharingDetails;
  pending: boolean;
  onConfirm: (confirmation: SharingConfirmation) => void;
}) {
  const organizationName = (id: string) =>
    details.connections.find((connection) => connection.organizationId === id)?.name;
  const organizations = details.connections.filter((connection) => !connection.disconnectedAt);
  if ([organizations, details.participants, details.events].every((rows) => rows.length === 0))
    return (
      <p className="text-center text-sm text-muted-foreground">
        Not shared with any organization yet.
      </p>
    );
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
                  onClick={() =>
                    onConfirm({
                      kind: "disconnect",
                      id: connection.organizationId,
                      name: connection.name,
                    })
                  }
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
                  onRemove: () =>
                    onConfirm({ kind: "remove", id: person.actorId, name: person.name }),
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
