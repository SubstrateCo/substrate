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
import { LoadingState } from "@/components/feedback/states/loading-state";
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
import { actorIdentity } from "@/lib/actors/identity";
import { resourceState } from "@/lib/resource-state";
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
  const channel = name ?? "a channel you can’t open";

  let loadNotice: ReactNode = null;
  if (load.status === "loading")
    loadNotice = <LoadingState label="Loading sharing" variant="compact" rows={2} />;
  else if (load.status === "unavailable")
    loadNotice = (
      <ErrorState
        title="Sharing unavailable"
        description="Only the channel owner, and admins of an organization it is shared with, can manage sharing."
      />
    );
  else if (load.status === "error")
    loadNotice = (
      <ErrorState
        title="Sharing unavailable"
        description="We couldn’t load sharing. Check your connection and try again."
        onRetry={() => void details.refetch()}
      />
    );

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
                .filter((c) => !c.disconnectedAt)
                .map((c) => c.organizationId)}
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
          {loadNotice}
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
  sharedWith: string[];
  pending: boolean;
  error?: Error | null;
  onShare: (partnerOrganizationId: string, onSuccess: () => void) => void;
}) {
  const connections = useQuery(connectionOptions(organizationId));
  const connectAction = useConnectionAction(organizationId);
  const [selected, setSelected] = useState("");
  const [connecting, setConnecting] = useState(false);
  const partners = (connections.data?.connections ?? []).filter(
    (c) =>
      c.approval === "active" && !c.disconnectedAt && !sharedWith.includes(c.partnerOrganizationId),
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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {data.connections.length > 0
                ? "This channel is shared with every connected organization."
                : "Your workspace isn’t connected to another organization yet."}
              {!data.admin && " An owner or admin can connect one in Settings."}
            </p>
            {data.admin && (
              <Button type="button" variant="outline" onClick={() => setConnecting(true)}>
                Connect an organization
              </Button>
            )}
          </div>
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
                  options={partners.map((p) => ({ value: p.partnerOrganizationId, label: p.name }))}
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
        <ConnectOrganizationDialog
          pending={connectAction.isPending}
          error={connectAction.error}
          onClose={() => setConnecting(false)}
          onRestoreFocus={() => {}}
          onInvite={(email) =>
            connectAction.mutate(
              { kind: "invite", email },
              {
                onSuccess: () => {
                  toast.success("Invitation sent. Share the channel after they accept.");
                  setConnecting(false);
                },
              },
            )
          }
        />
      )}
    </>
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
  const orgName = (id: string) => details.connections.find((c) => c.organizationId === id)?.name;
  const organizations = details.connections.filter((c) => !c.disconnectedAt);
  if (!organizations.length && !details.participants.length && !details.events.length)
    return (
      <p className="text-center text-sm text-muted-foreground">
        Not shared with any organization yet.
      </p>
    );
  return (
    <div className="grid gap-5">
      {organizations.length > 0 && (
        <section className="grid gap-1">
          <Heading level={3} variant="label">
            Shared with
          </Heading>
          <ul className="grid gap-0.5">
            {organizations.map((c) => (
              <Item key={c.organizationId} asChild size="xs">
                <li className="group/row">
                  <ItemMedia>
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted">
                      <Building2 aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    </span>
                  </ItemMedia>
                  <ItemContent>
                    <div className="flex min-w-0">
                      <ItemTitle>{c.name}</ItemTitle>
                    </div>
                    <ItemDescription>Members can join</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Button
                      size="sm"
                      variant="destructive-ghost"
                      disabled={pending}
                      onClick={() =>
                        onConfirm({ kind: "disconnect", id: c.organizationId, name: c.name })
                      }
                    >
                      Stop sharing
                    </Button>
                  </ItemActions>
                </li>
              </Item>
            ))}
          </ul>
        </section>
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
                meta={orgName(person.organizationId) ?? "Partner"}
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
