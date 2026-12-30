import {
  permissionLabels,
  permissionVerbs,
  shareLevels,
  type PermissionLevel,
} from "@substrate/contracts/access/levels";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { isAccessFailure } from "@/api/access-failure";
import type { InterfaceShareMissingSource, InterfaceSharePreview } from "@/api/interfaces/requests";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Tag } from "@/components/feedback/badges/tag";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { SelectField } from "@/components/forms/select-field";
import { AccessList } from "@/components/people/access-list";
import type { SelectableActor } from "@/components/people/actor-select";
import { ActorSelectField } from "@/components/people/actor-select-field";
import { AccessSheet, AccessSheetBody } from "@/components/records/management/access-sheet";
import { GeneralAccess } from "@/components/records/management/general-access";
import { useGeneralAccess } from "@/components/records/management/use-general-access";
import { Button } from "@/components/ui/button";
import { FieldDescription } from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import { tableLink } from "@/lib/navigation/record-links";
import {
  interfaceSharePeopleQueryOptions,
  interfaceSharePreviewQueryOptions,
  useShareInterface,
} from "@/queries/interfaces/options";
import { ArrowUpRight, Check, RefreshCw, TriangleAlert } from "lucide-react";

type ShareAction = PermissionLevel | "remove";

const shareOptions: { value: ShareAction; label: string }[] = [
  ...shareLevels("interface").map((value) => ({ value, label: permissionLabels[value] })),
  { value: "remove", label: "Remove direct access" },
];

function shareSubmitLabel(removing: boolean, limitedReady: boolean) {
  if (removing) return "Remove access";
  if (limitedReady) return "Share limited view";
  return "Share interface";
}

function shareConfirmDescription(input: {
  recipientName: string;
  interfaceName: string;
  action: ShareAction;
  limitedReady: boolean;
}) {
  if (input.action === "remove") {
    return `${input.recipientName} will lose their direct access to ${input.interfaceName}. Separate table grants stay unchanged.`;
  }
  if (input.limitedReady) {
    return `${input.recipientName} will be able to ${permissionVerbs[input.action]} ${input.interfaceName} with limited functionality because optional data sources are missing. No source table access is granted.`;
  }
  return `${input.recipientName} will be able to ${permissionVerbs[input.action]} ${input.interfaceName}. Sharing this interface does not grant access to any source table.`;
}

function useRecipientSearch(organizationId: string, enabled: boolean) {
  const [query, setQuery] = useState("");
  const [recipient, setRecipient] = useState<SelectableActor | null>(null);
  const people = useQuery({ ...interfaceSharePeopleQueryOptions(organizationId, query), enabled });
  const initialLoad = !query && !recipient;
  const actors: SelectableActor[] = (people.data ?? []).map((person) => ({
    entityId: person.entityId,
    name: person.title,
    type: "human",
  }));

  let status: ReactNode;
  if (people.error) {
    status = (
      <ErrorState
        title={initialLoad ? "Couldn’t load workspace people" : "Couldn’t search workspace people"}
        variant="compact"
        onRetry={isAccessFailure(people.error) ? undefined : () => void people.refetch()}
      />
    );
  } else if (people.isFetching) {
    status = "Searching people…";
  } else if (actors.length === 50) {
    status = "Showing 50 matches. Refine your search to find someone else.";
  }

  if (recipient && !actors.some((actor) => actor.entityId === recipient.entityId)) {
    actors.push(recipient);
  }

  return {
    recipient,
    initialLoad: initialLoad && people.isPending,
    initialError: initialLoad && people.error,
    actors,
    query,
    setQuery,
    status,
    choose(value: string | null) {
      setRecipient(actors.find((actor) => actor.entityId === value) ?? null);
      setQuery("");
    },
  };
}

export function InterfaceShareSheet({
  canManage,
  organizationId,
  interfaceId,
  name,
  onClose,
}: {
  canManage: boolean;
  organizationId: string;
  interfaceId: string;
  name: string;
  onClose: () => void;
}) {
  const people = useRecipientSearch(organizationId, canManage);
  const { recipient } = people;
  const recipientId = recipient?.entityId ?? null;
  const [action, setAction] = useState<ShareAction>("view");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [status, setStatus] = useState("");
  const share = useShareInterface(organizationId, interfaceId);
  const access = useGeneralAccess(interfaceId);
  const workspaceLevel = access.query.data?.workspaceLevel;
  const grants = access.query.data && "members" in access.query.data ? access.query.data : null;
  const onlyOwner = grants?.members.some(
    (member) => member.actorEntityId === recipientId && member.isLastActiveOwner,
  );
  const busy = share.isPending || access.mutation.isPending;
  function resetShare() {
    setStatus("");
    share.reset();
  }

  const removing = action === "remove";

  const preview = useQuery({
    ...interfaceSharePreviewQueryOptions(organizationId, interfaceId, recipientId ?? ""),
    enabled: canManage && Boolean(recipientId) && !removing,
  });

  const ready = preview.isSuccess && preview.data.ready;
  const limitedReady = ready && preview.data.missing.some((source) => source.optional);
  const canSubmit = canManage && Boolean(recipient) && !busy && !onlyOwner && (removing || ready);

  const submitLabel = shareSubmitLabel(removing, limitedReady);

  let body: ReactNode;
  if (people.initialLoad) {
    body = <LoadingState label="Loading workspace people" variant="compact" rows={2} />;
  } else if (people.initialError) {
    body = people.status;
  } else {
    body = (
      <div className="flex min-w-0 flex-col gap-6">
        <div className="grid min-w-0 gap-4">
          <ActorSelectField
            label="Person"
            placeholder="Choose a person"
            searchLabel="Search people"
            unassigned={false}
            value={recipientId}
            actors={people.actors}
            query={people.query}
            onQueryChange={people.setQuery}
            status={people.status}
            disabled={busy}
            onChange={(value) => {
              people.choose(value);
              resetShare();
            }}
          />
          <SelectField
            label="Access"
            value={action}
            options={shareOptions}
            disabled={busy}
            onChange={(value) => {
              setAction(value);
              resetShare();
            }}
          />
        </div>

        {onlyOwner && (
          <FieldDescription>
            Add another owner before changing or removing the only owner.
          </FieldDescription>
        )}
        {recipient && removing && (
          <FieldDescription>
            Removing direct interface access works even when data sources are unavailable, and does
            not revoke separate table access.
          </FieldDescription>
        )}

        {recipient && !removing && (
          <SharePreviewSection
            organizationId={organizationId}
            recipientName={recipient.name}
            preview={preview}
            onNavigate={onClose}
          />
        )}

        <div className="flex flex-col gap-2">
          <PendingButton
            type="button"
            variant={removing ? "destructive" : "default"}
            pending={share.isPending}
            disabled={!canSubmit}
            onClick={() => {
              resetShare();
              setConfirmOpen(true);
            }}
          >
            {submitLabel}
          </PendingButton>
          {status && (
            <p role="status" className="text-sm text-muted-foreground">
              {status}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      <AccessSheet
        title={canManage ? `Share ${name}` : `View access to ${name}`}
        description="Sharing an interface does not grant access to its data sources. Each person sees only the records they can already open."
        pending={busy}
        onClose={onClose}
      >
        <AccessSheetBody>
          <GeneralAccess
            access={access}
            name={name}
            recordType="interface"
            canManage={canManage}
            pending={busy}
          />
          {canManage && body}
          {grants && (
            <section className="flex min-h-60 flex-col gap-2">
              <Heading level={3} variant="label">
                People with access
              </Heading>
              <AccessList
                people={grants.people.map((person) => ({ ...person, email: "" }))}
                members={grants.members}
                pending={busy}
                levels={shareLevels("interface")}
                workspaceLevel={workspaceLevel}
              />
            </section>
          )}
        </AccessSheetBody>
      </AccessSheet>
      {canManage && confirmOpen && recipient && (
        <ConfirmDialog
          title={removing ? "Remove direct access?" : `Share ${name}?`}
          description={shareConfirmDescription({
            recipientName: recipient.name,
            interfaceName: name,
            action,
            limitedReady,
          })}
          destructive={removing}
          confirmLabel={submitLabel}
          pending={share.isPending}
          error={share.error}
          errorDescription={
            removing
              ? "Couldn’t remove access. Try again."
              : "Couldn’t share this interface. Review missing sources and try again."
          }
          onClose={() => {
            setConfirmOpen(false);
            share.reset();
          }}
          onConfirm={() => {
            share.mutate(
              { actorEntityId: recipient.entityId, level: removing ? null : action },
              {
                onSuccess: () => {
                  setConfirmOpen(false);
                  setStatus(
                    removing
                      ? `Removed direct access for ${recipient.name}.`
                      : `Updated access for ${recipient.name}.`,
                  );
                },
              },
            );
          }}
        >
          {workspaceLevel && (
            <FieldDescription>
              Workspace members keep at least {permissionLabels[workspaceLevel]} access.
            </FieldDescription>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

function SharePreviewSection({
  organizationId,
  recipientName,
  preview,
  onNavigate,
}: {
  organizationId: string;
  recipientName: string;
  preview: UseQueryResult<InterfaceSharePreview>;
  onNavigate: () => void;
}) {
  const { data, error, isPending, isFetching } = preview;
  const onRecheck = () => void preview.refetch();
  let content: ReactNode;
  if (isPending) {
    content = <LoadingState label="Checking source access" variant="compact" rows={2} />;
  } else if (error) {
    content = isAccessFailure(error) ? (
      <ErrorState
        variant="compact"
        title="Owner access required"
        description="Only an owner of this interface can review source access or share it."
      />
    ) : (
      <ErrorState variant="compact" title="Couldn’t check source access" onRetry={onRecheck} />
    );
  } else if (data.ready && data.missing.length === 0) {
    content = (
      <InlineNotice icon={Check}>
        {recipientName} can already view every data source this interface reads.
      </InlineNotice>
    );
  } else {
    const orderedMissing = data.missing.toSorted((a, b) => Number(a.optional) - Number(b.optional));
    content = (
      <div className="flex min-w-0 flex-col gap-3">
        <InlineNotice icon={TriangleAlert} tone="warning">
          {data.ready
            ? `${recipientName} is missing optional data sources and will see a limited view. Sharing this interface does not grant access to any table.`
            : `${recipientName} cannot open this interface until required data sources are accessible. No table access is granted automatically.`}
        </InlineNotice>
        <ul
          aria-label="Missing data sources"
          className="divide-y divide-border border-t border-b border-border"
        >
          {orderedMissing.map((source, index) => (
            <MissingSourceRow
              key={source.tableId ?? `unavailable-${index}`}
              organizationId={organizationId}
              source={source}
              onNavigate={onNavigate}
            />
          ))}
        </ul>
      </div>
    );
  }

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label="Source access review">
      <div className="flex items-center justify-between gap-2">
        <Heading level={3} variant="label">
          Source access check
        </Heading>
        {!isPending && !isAccessFailure(error) && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={isFetching}
            onClick={onRecheck}
          >
            <RefreshCw aria-hidden="true" />
            Recheck access
          </Button>
        )}
      </div>
      {content}
    </section>
  );
}

function MissingSourceRow({
  organizationId,
  source,
  onNavigate,
}: {
  organizationId: string;
  source: InterfaceShareMissingSource;
  onNavigate: () => void;
}) {
  const sourceName = source.name ?? "Unavailable data source";
  const grantTableId = source.canGrant && source.tableId;
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground">{sourceName}</span>
        <Tag>{source.optional ? "Optional" : "Required"}</Tag>
      </div>
      <p className="text-xs text-muted-foreground">
        {grantTableId
          ? `Granting access to ${sourceName} exposes the entire table, including rows and columns outside this interface.`
          : "You cannot grant access to this source here. Ask its owner to review access or verify that its app is enabled."}
      </p>
      {grantTableId && (
        <div>
          <Button variant="outline" size="xs" asChild>
            <Link {...tableLink(organizationId, grantTableId)} onClick={onNavigate}>
              Open table
              <ArrowUpRight aria-hidden="true" />
            </Link>
          </Button>
        </div>
      )}
    </li>
  );
}
