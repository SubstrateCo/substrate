import { referenceKindOf, type ReferenceKind } from "@substrate/contracts/messaging/references";
import type { TaskStatus } from "@substrate/contracts/tasks";

import { useContext, type MouseEvent } from "react";

import { ReferencesContext } from "./workspace-reference-node";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IntentLink } from "@/components/links/intent-link";
import { PersonCardTarget } from "@/components/messaging/people/person-card";
import { useHasPersonCard } from "@/components/messaging/people/person-card-context";
import { entityKinds } from "@/components/records/entity-kinds";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { useTaskPreviewFields } from "@/components/tasks/task-preview-fields";
import { Spinner } from "@/components/ui/spinner";
import { plainReferenceText, referenceKey } from "@/lib/messaging/reference-token";
import type { RecordLink } from "@/lib/navigation/record-links";
import type { NavigationIntent } from "@/queries/navigation/intent-prefetch";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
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

function ReferencePlaceholder({ loading }: { loading: boolean }) {
  if (loading)
    return (
      <span className={referenceClass} role="status" aria-label="Loading reference">
        <span className="flex shrink-0 self-center">
          <Spinner aria-hidden="true" />
        </span>
        <span className="truncate">Loading reference</span>
      </span>
    );
  return (
    <span className={referenceClass}>
      <LockKeyhole aria-hidden="true" className="size-3.5 shrink-0 self-center opacity-70" />
      <span className="truncate">Unavailable reference</span>
    </span>
  );
}

export function EntityReference({
  reference,
  loading = false,
}: {
  reference?: WorkspaceReference;
  loading?: boolean;
}) {
  const hasPersonCard = useHasPersonCard();
  const display = useTaskPreviewFields(reference?.kind === "task");
  if (!reference) return <ReferencePlaceholder loading={loading} />;
  const label = plainReferenceText(reference.label);
  const { link } = reference;
  const status = display.status ? reference.status : undefined;
  const Icon = reference.kind === "person" ? AtSign : entityKinds[reference.kind].icon;
  const content = (
    <>
      {status ? (
        <span className="flex shrink-0 self-center [&>svg]:size-3.5">
          <TaskStatusIcon status={status.value} />
        </span>
      ) : (
        <Icon aria-hidden="true" className="size-3.5 shrink-0 self-center opacity-70" />
      )}
      <span className={labelClass}>{label}</span>
      {status && <span className="sr-only">, {status.label}</span>}
    </>
  );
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

export function ReferenceNodeView({ node, editor, getPos }: NodeViewProps) {
  const references = useContext(ReferencesContext);
  const kind = referenceKindOf(String(node.attrs.kind));
  const reference = kind ? references.get(referenceKey(kind, String(node.attrs.id))) : undefined;
  return (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      className="inline-block max-w-full align-baseline [&>span]:max-w-64"
      data-reference-chip
      onMouseDown={(event: MouseEvent<HTMLSpanElement>) => {
        event.preventDefault();
        const position = getPos();
        if (position === undefined) return;
        editor.commands.setTextSelection(position + node.nodeSize);
        editor.view.focus();
      }}
    >
      <EntityReference
        reference={
          reference ? { id: reference.id, kind: reference.kind, label: reference.label } : undefined
        }
      />
    </NodeViewWrapper>
  );
}
