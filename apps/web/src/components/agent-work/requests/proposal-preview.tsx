import { hiddenRecordText } from "@substrate/contracts/agent-work/presentation/requests/proposal-labels";
import {
  proposalPreview,
  type PreviewValue,
} from "@substrate/contracts/agent-work/presentation/requests/proposal-preview";
import type {
  ProposalRecord as ProposalRecordOf,
  ProposalTarget as ProposalTargetOf,
  RecordKind,
} from "@substrate/contracts/agent-work/presentation/requests/proposal-target";

import { Link } from "@tanstack/react-router";

import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { MessageMarkdown } from "@/components/messaging/markdown/message-markdown";
import type { RecordLink } from "@/lib/navigation/record-links";

type ProposalRecord = ProposalRecordOf<RecordLink>;
type ProposalTarget = ProposalTargetOf<RecordLink>;

export function RecordName({ record, kind }: { record: ProposalRecord; kind: RecordKind }) {
  if (record.access === "loading")
    return (
      <span role="status" aria-label="Loading">
        <SkeletonText width="8rem" />
      </span>
    );
  if (record.access === "hidden")
    return <span className="text-muted-foreground">{hiddenRecordText[kind]}</span>;
  return record.link ? (
    <Link {...record.link} className="font-medium text-primary hover:underline">
      {record.label}
    </Link>
  ) : (
    <span className="font-medium">{record.label}</span>
  );
}

function PreviewValueView({ value }: { value: PreviewValue<RecordLink> }) {
  if (value.kind === "record") return <RecordName record={value.record} kind={value.recordKind} />;
  if (value.kind === "records")
    return (
      <div className="grid gap-1">
        {value.records.map(({ key, record }) => (
          <RecordName key={key} record={record} kind={value.recordKind} />
        ))}
      </div>
    );
  return value.markdown ? <MessageMarkdown body={value.text} /> : value.text;
}

export function ProposalPreview({ target }: { target: ProposalTarget }) {
  const { rows, quote } = proposalPreview(target);
  const fields = (
    <dl className="grid gap-1.5 text-sm">
      {rows.map((row, index) => (
        <div key={index} className="flex min-w-0 flex-col gap-1 sm:flex-row sm:gap-3">
          <dt className="shrink-0 text-muted-foreground sm:w-24">{row.label}</dt>
          <dd className="min-w-0 flex-1 wrap-anywhere">
            <PreviewValueView value={row.value} />
          </dd>
        </div>
      ))}
    </dl>
  );
  if (quote === undefined) return fields;
  return (
    <div className="grid gap-2">
      {fields}
      <blockquote className="rounded-lg border bg-inset px-3 py-2">
        <MessageMarkdown body={quote} />
      </blockquote>
    </div>
  );
}
