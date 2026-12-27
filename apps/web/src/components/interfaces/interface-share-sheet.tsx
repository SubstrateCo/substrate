import {
  permissionLabels,
  permissionVerbs,
  type PermissionLevel,
} from "@substrate/contracts/access/levels";

import { useQuery } from "@tanstack/react-query";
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
import type { SelectableActor } from "@/components/people/actor-select";
import { ActorSelectField } from "@/components/people/actor-select-field";
import { AccessSheet, AccessSheetBody } from "@/components/records/management/access-sheet";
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

type ShareAction = Exclude<PermissionLevel, "comment"> | "remove";

const shareOptions: { value: ShareAction; label: string }[] = [
  { value: "view", label: permissionLabels.view },
  { value: "edit", label: permissionLabels.edit },
  { value: "owner", label: permissionLabels.owner },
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

export function InterfaceShareSheet({
  organizationId,
  interfaceId,
  name,
  onClose,
}: {
  organizationId: string;
  interfaceId: string;
  name: string;
  onClose: () => void;
}) {
  const [peopleSearch, setPeopleSearch] = useState("");
  const peopleQuery = useQuery(interfaceSharePeopleQueryOptions(organizationId, peopleSearch));
  const [recipient, setRecipient] = useState<SelectableActor | null>(null);
  const recipientId = recipient?.entityId ?? null;
  const [action, setAction] = useState<ShareAction>("view");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [status, setStatus] = useState("");
  const share = useShareInterface(organizationId, interfaceId);

  const actors = (peopleQuery.data ?? []).map((person) => ({
    entityId: person.entityId,
    name: person.title,
    type: "human" as const,
  }));
  const selectableActors =
    recipient && !actors.some((actor) => actor.entityId === recipientId)
      ? [...actors, recipient]
      : actors;
  const removing = action === "remove";

  const preview = useQuery({
    ...interfaceSharePreviewQueryOptions(organizationId, interfaceId, recipientId ?? ""),
    enabled: Boolean(recipientId) && !removing,
  });

  const missing = preview.data?.missing ?? [];
  const requiredMissing = missing.filter((source) => !source.optional);
  const optionalMissing = missing.filter((source) => source.optional);
  const orderedMissing = [...requiredMissing, ...optionalMissing];
  const ready = preview.status === "success" && preview.data.ready;
  const limitedReady = ready && optionalMissing.length > 0;
  const canSubmit = Boolean(recipient) && !share.isPending && (removing || ready);

  const submitLabel = shareSubmitLabel(removing, limitedReady);
  const confirmTitle = removing ? "Remove direct access?" : `Share ${name}?`;
  const confirmDescription = recipient
    ? shareConfirmDescription({
        recipientName: recipient.name,
        interfaceName: name,
        action,
        limitedReady,
      })
    : "";

  let peopleStatus: ReactNode;
  if (peopleQuery.error) {
    peopleStatus = (
      <ErrorState
        title="Couldn’t search workspace people"
        variant="compact"
        onRetry={isAccessFailure(peopleQuery.error) ? undefined : () => void peopleQuery.refetch()}
      />
    );
  } else if (peopleQuery.isFetching) {
    peopleStatus = "Searching people…";
  } else if (actors.length === 50) {
    peopleStatus = "Showing 50 matches. Refine your search to find someone else.";
  }

  let body: ReactNode;
  if (peopleQuery.isPending && !peopleSearch && !recipient) {
    body = <LoadingState label="Loading workspace people" variant="compact" rows={2} />;
  } else if (peopleQuery.error && !peopleSearch && !recipient) {
    body = (
      <ErrorState
        title="Couldn’t load workspace people"
        variant="compact"
        onRetry={isAccessFailure(peopleQuery.error) ? undefined : () => void peopleQuery.refetch()}
      />
    );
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
            actors={selectableActors}
            query={peopleSearch}
            onQueryChange={setPeopleSearch}
            status={peopleStatus}
            disabled={share.isPending}
            onChange={(value) => {
              setRecipient(selectableActors.find((actor) => actor.entityId === value) ?? null);
              setPeopleSearch("");
              setStatus("");
              share.reset();
            }}
          />
          <SelectField
            label="Access"
            value={action}
            options={shareOptions}
            disabled={share.isPending}
            onChange={(value) => {
              setAction(value);
              setStatus("");
              share.reset();
            }}
          />
        </div>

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
            pending={preview.isPending}
            fetching={preview.isFetching}
            error={preview.error}
            data={preview.data}
            orderedMissing={orderedMissing}
            onRecheck={() => void preview.refetch()}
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
              share.reset();
              setStatus("");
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
        title={`Share ${name}`}
        description="Sharing an interface does not grant access to its data sources. Each person sees only the records they can already open."
        pending={share.isPending}
        onClose={onClose}
      >
        <AccessSheetBody>{body}</AccessSheetBody>
      </AccessSheet>
      {confirmOpen && recipient && (
        <ConfirmDialog
          title={confirmTitle}
          description={confirmDescription}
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
            void share
              .mutateAsync({
                actorEntityId: recipient.entityId,
                level: removing ? null : action,
              })
              .then(() => {
                setConfirmOpen(false);
                setStatus(
                  removing
                    ? `Removed direct access for ${recipient.name}.`
                    : `Updated access for ${recipient.name}.`,
                );
              })
              .catch(() => {});
          }}
        />
      )}
    </>
  );
}

function SharePreviewSection({
  organizationId,
  recipientName,
  pending,
  fetching,
  error,
  data,
  orderedMissing,
  onRecheck,
  onNavigate,
}: {
  organizationId: string;
  recipientName: string;
  pending: boolean;
  fetching: boolean;
  error: Error | null;
  data: InterfaceSharePreview | undefined;
  orderedMissing: readonly InterfaceShareMissingSource[];
  onRecheck: () => void;
  onNavigate: () => void;
}) {
  let content: ReactNode;
  if (pending) {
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
  } else if (data?.ready && orderedMissing.length === 0) {
    content = (
      <InlineNotice icon={Check}>
        {recipientName} can already view every data source this interface reads.
      </InlineNotice>
    );
  } else if (data) {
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
        {!pending && !isAccessFailure(error) && (
          <Button type="button" variant="outline" size="xs" disabled={fetching} onClick={onRecheck}>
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
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground">{sourceName}</span>
        <Tag>{source.optional ? "Optional" : "Required"}</Tag>
      </div>
      <p className="text-xs text-muted-foreground">
        {source.tableId && source.canGrant
          ? `Granting access to ${sourceName} exposes the entire table, including rows and columns outside this interface.`
          : "You cannot grant access to this source here. Ask its owner to review access or verify that its app is enabled."}
      </p>
      {source.tableId && source.canGrant && (
        <div>
          <Button variant="outline" size="xs" asChild>
            <Link {...tableLink(organizationId, source.tableId)} onClick={onNavigate}>
              Open table
              <ArrowUpRight aria-hidden="true" />
            </Link>
          </Button>
        </div>
      )}
    </li>
  );
}
