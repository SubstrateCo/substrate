import type { ReferenceKind } from "@substrate/contracts/messaging/references";
import type { TaskStatus } from "@substrate/contracts/tasks";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IntentLink } from "@/components/layout/navigation/intent-link";
import { PersonCardTarget } from "@/components/messaging/people/person-card";
import { useHasPersonCard } from "@/components/messaging/people/person-card-context";
import { entityKinds } from "@/components/records/entity-kinds";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { Spinner } from "@/components/ui/spinner";
import { plainReferenceText } from "@/lib/messaging/reference-token";
import type { RecordLink } from "@/lib/navigation/record-links";
import type { NavigationIntent } from "@/queries/navigation/intent-prefetch";
import { AtSign, LockKeyhole } from "lucide-react";

export type WorkspaceReference = {
  id: string;
  kind: ReferenceKind;
  label: string;
  link?: RecordLink;
  intent?: NavigationIntent;
  status?: { value: TaskStatus; label: string };
};

const referenceClass =
  "inline-flex max-w-full items-baseline gap-1 rounded-md bg-accent px-1 align-baseline text-sm font-medium text-accent-foreground no-underline ring-1 ring-border ring-inset";
// Table cells size columns from their content, so a truncated label would claim its full width.
const labelClass = "truncate in-[td]:whitespace-normal";

export function EntityReference({
  reference,
  loading = false,
}: {
  reference?: WorkspaceReference;
  loading?: boolean;
}) {
  if (reference) return <ResolvedReference reference={reference} />;
  if (loading) return <LoadingReference />;
  return <UnavailableReference />;
}

function LoadingReference() {
  return (
    <span className={referenceClass} role="status" aria-label="Loading reference">
      <span className="flex shrink-0 self-center">
        <Spinner aria-hidden="true" />
      </span>
      <span className="truncate">Loading reference</span>
    </span>
  );
}

function UnavailableReference() {
  return (
    <span className={referenceClass}>
      <LockKeyhole aria-hidden="true" className="size-3.5 shrink-0 self-center opacity-70" />
      <span className="truncate">Unavailable reference</span>
    </span>
  );
}

function ResolvedReference({ reference }: { reference: WorkspaceReference }) {
  const hasPersonCard = useHasPersonCard();
  const label = plainReferenceText(reference.label);
  const { status, link } = reference;
  const content = <ReferenceContent reference={reference} label={label} />;
  const tooltip = status ? `${label} · ${status.label}` : label;
  if (link)
    return (
      <ActionTooltip label={tooltip}>
        <IntentLink
          {...link}
          intent={reference.intent}
          data-slot="entity-reference"
          className={`${referenceClass} hover:bg-row-selected focus-visible:outline-2 focus-visible:outline-ring`}
        >
          {content}
        </IntentLink>
      </ActionTooltip>
    );
  if ((reference.kind === "person" || reference.kind === "agent") && hasPersonCard)
    return (
      <PersonCardTarget actorId={reference.id} name={label}>
        <span className={`${referenceClass} hover:bg-row-selected`}>{content}</span>
      </PersonCardTarget>
    );
  return (
    <ActionTooltip label={tooltip}>
      <span className={referenceClass}>{content}</span>
    </ActionTooltip>
  );
}

function ReferenceContent({ reference, label }: { reference: WorkspaceReference; label: string }) {
  const { status } = reference;
  if (status)
    return (
      <>
        <span className="flex shrink-0 self-center [&>svg]:size-3.5">
          <TaskStatusIcon status={status.value} />
        </span>
        <span className={labelClass}>{label}</span>
        <span className="sr-only">, {status.label}</span>
      </>
    );
  const Icon = reference.kind === "person" ? AtSign : entityKinds[reference.kind].icon;
  return (
    <>
      <Icon aria-hidden="true" className="size-3.5 shrink-0 self-center opacity-70" />
      <span className={labelClass}>{label}</span>
    </>
  );
}
