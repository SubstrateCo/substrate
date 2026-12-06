import { permissionLabels, type PermissionLevel } from "@substrate/contracts/access/levels";
import type { PickedRecipient } from "@substrate/contracts/people/picker";

import { useMutation } from "@tanstack/react-query";

import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { SharePeopleForm } from "./share-people-form";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { AccessList, type AccessPerson } from "@/components/people/access-list";
import { FieldDescription } from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

/** Another access section, such as a project's discussion agents, shown in its own tab. */
export type ShareAccessTab = { value: string; label: ReactNode; content: ReactNode };

function Count({ value }: { value: number }) {
  return <span className="text-muted-foreground tabular-nums">{value}</span>;
}

type Change = { people: AccessPerson[]; level: PermissionLevel | null };

/** Carries the people whose access changed before one change failed. */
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

/** Who can open a resource, in a sheet beside it: add people at the top, the full list below. */
export function ShareAccessSheet({
  name,
  idPrefix,
  description,
  effect,
  people,
  members,
  pending,
  canManage = true,
  labels = permissionLabels,
  ownerNoun = "owner",
  accessNote = "Direct access · These people’s agents use the same access.",
  onSave,
  onClose,
  onRestoreFocus,
  loading = false,
  loadError,
  onRetry,
  tabs = [],
}: {
  name: string;
  idPrefix: string;
  description: ReactNode;
  effect: (person: string, level: PermissionLevel | null) => string;
  people: readonly AccessPerson[];
  members: ComponentProps<typeof AccessList>["members"];
  pending: boolean;
  canManage?: boolean;
  labels?: Record<PermissionLevel, string>;
  ownerNoun?: string;
  accessNote?: ReactNode;
  onSave: (actorId: string, level: PermissionLevel | null) => Promise<void>;
  onClose: () => void;
  onRestoreFocus?: () => void;
  loading?: boolean;
  loadError?: Error | null;
  onRetry?: () => void;
  /** More access sections. With any, people and each section get their own tab. */
  tabs?: ShareAccessTab[];
}) {
  const descriptionId = useId();
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  const [recipients, setRecipients] = useState<PickedRecipient[]>([]);
  const [change, setChange] = useState<Change | null>(null);
  const [status, setStatus] = useState("");
  const removeRecipients = (completed: ReadonlySet<string>) =>
    setRecipients((current) =>
      current.filter((recipient) => !completed.has(recipient.person?.id ?? "")),
    );
  const mutation = useMutation<void, ShareAccessError, Change>({
    mutationFn: async (next) => {
      const completed = new Set<string>();
      try {
        for (const person of next.people) {
          await onSave(person.entityId, next.level);
          completed.add(person.entityId);
        }
      } catch (cause) {
        throw new ShareAccessError(completed, cause);
      }
    },
    onSuccess: (_, next) => {
      setStatus(next.level === null ? "Direct access removed." : "Access updated.");
      setChange(null);
      removeRecipients(new Set(next.people.map((person) => person.entityId)));
    },
    onError: (error, next) => {
      setChange({
        ...next,
        people: next.people.filter((person) => !error.completed.has(person.entityId)),
      });
      removeRecipients(error.completed);
    },
  });
  const busy = pending || mutation.isPending;
  const available = people.filter(
    (person) => !members.some((member) => member.actorEntityId === person.entityId),
  );
  const modal = modalDialogProps({ pending: busy, onClose, onRestoreFocus });
  const review = (next: Change) => {
    mutation.reset();
    setStatus("");
    setChange(next);
  };
  const apply = () => {
    if (!change || busy || !canManage) return;
    mutation.mutate(change);
  };
  // The form stays at the top and the list fills the rest of the sheet, so only the list scrolls.
  const peoplePanel = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 px-5 py-5 max-sm:px-4">
      {canManage && (
        <div className="shrink-0">
          <SharePeopleForm
            id={`${idPrefix}-people`}
            people={available}
            recipients={recipients}
            onRecipientsChange={setRecipients}
            labels={labels}
            pending={busy}
            onReview={(people, level) => review({ people, level })}
          />
          {status && (
            <p role="status" className="pt-2 text-sm text-muted-foreground">
              {status}
            </p>
          )}
        </div>
      )}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-2" aria-label="Access">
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
          fill
          people={people}
          members={members}
          pending={busy}
          labels={labels}
          ownerNoun={ownerNoun}
          onChange={
            canManage ? (person, next) => review({ people: [person], level: next }) : undefined
          }
          onRemove={canManage ? (person) => review({ people: [person], level: null }) : undefined}
        />
        {canManage && members.filter((member) => member.level === "owner").length === 1 && (
          <FieldDescription className="shrink-0">
            Add another {ownerNoun} before changing or removing the only {ownerNoun}.
          </FieldDescription>
        )}
      </section>
    </div>
  );
  let body = peoplePanel;
  if (loading)
    body = (
      <div className="px-5 py-5">
        <LoadingState label="Loading access" variant="compact" rows={2} />
      </div>
    );
  else if (loadError)
    body = (
      <div className="px-5 py-5">
        <ErrorState title="Couldn’t load access" variant="compact" onRetry={onRetry} />
      </div>
    );
  else if (tabs.length)
    body = (
      <Tabs defaultValue="people" className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 border-b px-5 max-sm:px-4">
          <TabsList variant="line" aria-label="Access sections">
            <TabsTrigger value="people">
              People <Count value={members.length} />
            </TabsTrigger>
            {tabs.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="people" className="flex min-h-0 flex-1 flex-col">
          {peoplePanel}
        </TabsContent>
        {tabs.map((tab) => (
          <TabsContent key={tab.value} value={tab.value} className="min-h-0 flex-1 overflow-y-auto">
            <div className="px-5 pt-3 pb-5 max-sm:px-4">{tab.content}</div>
          </TabsContent>
        ))}
      </Tabs>
    );
  return (
    <>
      {/* The sheet covers the whole app, top bar included, at the same layer as dialogs. */}
      {createPortal(
        <div ref={setLayer} className="pointer-events-none fixed inset-0 z-50" />,
        document.body,
      )}
      {layer && (
        <Sheet {...modal.root}>
          <SheetContent
            container={layer}
            side="right"
            aria-describedby={descriptionId}
            className="w-full sm:w-2xl"
            {...modal.content}
          >
            <div className="grid shrink-0 gap-1.5 border-b px-5 pt-5 pr-14 pb-4 max-sm:px-4">
              <SheetTitle>{canManage ? `Share ${name}` : `${name} access`}</SheetTitle>
              <p id={descriptionId} className="text-sm text-muted-foreground">
                {description}
              </p>
            </div>
            {body}
          </SheetContent>
        </Sheet>
      )}
      {change && (
        <ConfirmDialog
          title={change.level === null ? "Remove direct access?" : "Change access?"}
          description={
            change.people.length === 1
              ? effect(change.people[0]!.name, change.level)
              : `Share ${name} with ${change.people.length} people?`
          }
          destructive={change.level === null}
          confirmLabel={change.level === null ? "Remove access" : "Share"}
          pending={busy}
          error={mutation.error?.cause}
          errorDescription="Couldn’t change access. Any completed changes are saved. Try again for the remaining people."
          onClose={() => {
            setChange(null);
            mutation.reset();
          }}
          onConfirm={apply}
        >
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
