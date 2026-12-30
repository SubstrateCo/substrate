import {
  permissionLabels,
  shareLevels,
  type PermissionLevel,
} from "@substrate/contracts/access/levels";
import type { PickedRecipient } from "@substrate/contracts/people/picker";
import type { RecordTypesWith } from "@substrate/contracts/records";

import { useMutation } from "@tanstack/react-query";

import { useState, type ComponentProps, type ReactNode } from "react";

import { AccessSheet } from "./access-sheet";
import { GeneralAccess } from "./general-access";
import { useGeneralAccess } from "./use-general-access";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { keepFocusOnPointerDown } from "@/components/feedback/dialogs/keep-focus";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { SelectField } from "@/components/forms/select-field";
import { PageTabBar } from "@/components/layout/page-layout";
import { AccessList, type AccessPerson } from "@/components/people/access-list";
import { PeoplePickerField } from "@/components/people/people-picker-field";
import { useUnfinishedRecipient } from "@/components/people/use-unfinished-recipient";
import { FieldDescription } from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type ShareAccessTab = { value: string; label: ReactNode; content: ReactNode };
type Change = { people: AccessPerson[]; level: PermissionLevel | null };

class ShareAccessError extends Error {
  readonly completed: ReadonlySet<string>;
  override readonly cause: Error;
  constructor(completed: ReadonlySet<string>, cause: unknown) {
    const error = cause instanceof Error ? cause : new Error("Couldn’t change access.");
    super(error.message);
    this.completed = completed;
    this.cause = error;
  }
}

export function ShareAccessSheet({
  entityId,
  name,
  recordType,
  description,
  effect,
  people,
  members,
  pending,
  canManage = true,
  accessNote = "Direct access · These people’s agents use the same access.",
  onSave,
  onReviewRemoval,
  onClose,
  onRestoreFocus,
  loading = false,
  loadError,
  onRetry,
  tabs = [],
}: {
  entityId: string;
  name: string;
  recordType: RecordTypesWith<"share", true>;
  description: ReactNode;
  effect: (person: string, level: PermissionLevel | null) => string;
  people: readonly AccessPerson[];
  members: ComponentProps<typeof AccessList>["members"];
  pending: boolean;
  canManage?: boolean;
  accessNote?: ReactNode;
  onSave: (actorId: string, level: PermissionLevel | null) => Promise<void>;
  onReviewRemoval?: (person: AccessPerson) => void;
  onClose: () => void;
  onRestoreFocus?: () => void;
  loading?: boolean;
  loadError?: Error | null;
  onRetry?: () => void;
  tabs?: ShareAccessTab[];
}) {
  const access = useGeneralAccess(entityId);
  const workspaceLevel = access.query.data?.workspaceLevel;
  const [recipients, setRecipients] = useState<PickedRecipient[]>([]);
  const [change, setChange] = useState<Change | null>(null);
  const dropCompleted = (done: ReadonlySet<string>) =>
    setRecipients((cur) => cur.filter((r) => !done.has(r.person?.id ?? "")));
  const mutation = useMutation<ReadonlySet<string>, ShareAccessError, Change>({
    mutationFn: async (next) => {
      const completed = new Set<string>();
      try {
        for (const person of next.people) {
          await onSave(person.entityId, next.level);
          completed.add(person.entityId);
        }
        return completed;
      } catch (cause) {
        throw new ShareAccessError(completed, cause);
      }
    },
    onSuccess: (completed) => {
      setChange(null);
      dropCompleted(completed);
    },
    onError: (error, next) => {
      setChange({ ...next, people: next.people.filter((p) => !error.completed.has(p.entityId)) });
      dropCompleted(error.completed);
    },
  });
  const busy = pending || mutation.isPending || access.mutation.isPending;
  const project = recordType === "project";
  const removing = change?.level === null;
  const levels = shareLevels(recordType);
  const available = people.filter((p) => !members.some((m) => m.actorEntityId === p.entityId));
  const review = (next: Change) => {
    mutation.reset();
    setChange(next);
  };
  const peoplePanel = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-5 max-sm:px-4">
      <GeneralAccess
        access={access}
        name={name}
        recordType={recordType}
        canManage={canManage}
        pending={busy}
      />
      {canManage && (
        <div className="shrink-0">
          <SharePeopleForm
            id={project ? "project-sharing-people" : "file-access-people"}
            levels={levels}
            people={available}
            recipients={recipients}
            onRecipientsChange={setRecipients}
            pending={busy}
            onReview={review}
          />
          {mutation.isSuccess && (
            <p role="status" className="pt-2 text-sm text-muted-foreground">
              {mutation.variables.level === null ? "Direct access removed." : "Access updated."}
            </p>
          )}
        </div>
      )}
      <section className="flex min-h-60 min-w-0 flex-1 flex-col gap-2" aria-label="Access">
        <div className="grid shrink-0 gap-1">
          <Heading level={3} variant="label">
            People with access
            {members.length > 0 && (
              <span className="font-normal text-muted-foreground tabular-nums">
                {" "}
                · {members.length}
              </span>
            )}
          </Heading>
          <FieldDescription>{accessNote}</FieldDescription>
        </div>
        <AccessList
          people={people}
          members={members}
          pending={busy}
          workspaceLevel={workspaceLevel}
          levels={levels}
          onChange={canManage ? (person, level) => review({ people: [person], level }) : undefined}
          onRemove={
            canManage
              ? (onReviewRemoval ?? ((person) => review({ people: [person], level: null })))
              : undefined
          }
        />
        {canManage && members.some((member) => member.isLastActiveOwner) && (
          <div className="shrink-0">
            <FieldDescription>
              Add another owner before changing or removing the only owner.
            </FieldDescription>
          </div>
        )}
      </section>
    </div>
  );
  let body = peoplePanel;
  if (loading || loadError) {
    body = (
      <div className="px-5 py-5">
        {loading ? (
          <LoadingState label="Loading access" variant="compact" rows={2} />
        ) : (
          <ErrorState title="Couldn’t load access" variant="compact" onRetry={onRetry} />
        )}
      </div>
    );
  } else if (tabs.length) {
    body = (
      <Tabs defaultValue="people" layout="fill" variant="line" contentLayout="column">
        <div className="shrink-0 px-5 max-sm:px-4">
          <PageTabBar variant="inline">
            <TabsList aria-label="Access sections">
              <TabsTrigger value="people">
                People <span className="text-muted-foreground tabular-nums">{members.length}</span>
              </TabsTrigger>
              {tabs.map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value}>
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </PageTabBar>
        </div>
        <TabsContent value="people">{peoplePanel}</TabsContent>
        {tabs.map((tab) => (
          <TabsContent key={tab.value} value={tab.value}>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-5 max-sm:px-4">
              {tab.content}
            </div>
          </TabsContent>
        ))}
      </Tabs>
    );
  }
  return (
    <>
      <AccessSheet
        title={canManage ? `Share ${name}` : `${name} access`}
        description={description}
        pending={busy}
        onClose={onClose}
        onRestoreFocus={onRestoreFocus}
      >
        {body}
      </AccessSheet>
      {change && (
        <ConfirmDialog
          title={removing ? "Remove direct access?" : "Change access?"}
          description={
            change.people.length === 1
              ? effect(change.people[0]!.name, change.level)
              : `Share ${name} with ${change.people.length} people?`
          }
          destructive={removing}
          confirmLabel={removing ? "Remove access" : "Share"}
          pending={busy}
          error={mutation.error?.cause}
          errorDescription="Couldn’t change access. Any completed changes are saved. Try again for the remaining people."
          onClose={() => {
            setChange(null);
            mutation.reset();
          }}
          onConfirm={() => {
            if (!busy && canManage) mutation.mutate(change);
          }}
        >
          {!project && workspaceLevel && (
            <FieldDescription>
              Workspace members keep at least {permissionLabels[workspaceLevel]} access.
            </FieldDescription>
          )}
          {change.people.length > 1 && (
            <ul className="grid gap-2 text-sm">
              {change.people.map((person) => (
                <li key={person.entityId}>{effect(person.name, change.level)}</li>
              ))}
            </ul>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

function SharePeopleForm({
  id,
  levels,
  people,
  recipients,
  onRecipientsChange,
  pending,
  onReview,
}: {
  id: string;
  levels: readonly PermissionLevel[];
  people: readonly AccessPerson[];
  recipients: PickedRecipient[];
  onRecipientsChange: (recipients: PickedRecipient[]) => void;
  pending: boolean;
  onReview: (change: Change) => void;
}) {
  const unfinished = useUnfinishedRecipient(id);
  const selected = recipients.flatMap((r) => {
    const person = people.find((p) => p.entityId === r.person?.id);
    return person ? [person] : [];
  });
  const [level, setLevel] = useState<PermissionLevel>("view");
  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending && !unfinished.refuse() && selected.length)
          onReview({ people: selected, level });
      }}
    >
      <PeoplePickerField
        label="Add people"
        unfinished={unfinished}
        unfinishedMessage="Choose a person from the list, or clear your search."
        people={people.map((person) => ({ ...person, id: person.entityId }))}
        allowEmail={false}
        value={recipients}
        onValueChange={onRecipientsChange}
        placeholder="Search people"
        disabled={pending}
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-40">
          <SelectField
            label="Access"
            value={level}
            onChange={setLevel}
            options={levels.map((value) => ({ value, label: permissionLabels[value] }))}
            disabled={pending}
          />
        </div>
        {selected.length > 0 && (
          <p role="status" className="flex h-8 items-center text-sm text-muted-foreground">
            {selected.length} chosen
          </p>
        )}
        <PendingButton
          type="submit"
          pending={pending}
          disabled={!selected.length && !unfinished.pendingText.trim()}
          onPointerDown={keepFocusOnPointerDown}
        >
          Review access
        </PendingButton>
      </div>
    </form>
  );
}
