import type { AgentRequestView } from "@substrate/contracts/agent-work";
import {
  proposalDetailTask,
  proposalRecordIds,
  proposalTarget,
  type ProposalLookups,
  type ProposalTarget,
} from "@substrate/contracts/agent-work/presentation/requests/proposal-target";
import type { RecordLabel } from "@substrate/contracts/context/input";

import { useQueries, useQuery } from "@tanstack/react-query";

import { workLinks, type WorkLink } from "./links";
import { recordQueries } from "@/features/records/queries";
import type { QueryScope } from "@/queries/keys";
import { recordLabelsOptions } from "@/queries/workspace/options";

/** The record-labels route reads at most this many IDs at once. */
const labelBatch = 50;

/**
 * What an open proposal changes, with each record it names resolved to the owner's access:
 * loading, hidden, or its title and link. Null without a proposal.
 */
export function useProposalTarget(
  scope: QueryScope,
  request: AgentRequestView,
  { enabled = true }: { enabled?: boolean } = {},
): ProposalTarget<WorkLink> | null {
  const action = enabled ? request.proposal?.action : undefined;
  const ids = action ? proposalRecordIds(action) : [];
  const batches = Array.from({ length: Math.ceil(ids.length / labelBatch) }, (_, index) =>
    ids.slice(index * labelBatch, (index + 1) * labelBatch),
  );
  const reads = useQueries({
    queries: batches.map((batch) => recordLabelsOptions(scope, batch)),
  });
  const labels = new Map<string, RecordLabel>(
    reads.flatMap((read) => (read.data ?? []).map((label) => [label.id, label] as const)),
  );
  const pending = reads.some((read) => read.isPending);
  const failed = reads.some((read) => read.isError);
  const taskId = action && proposalDetailTask(action);
  const taskLabel = taskId ? labels.get(taskId) : undefined;
  const projectId = taskLabel?.type === "task" ? (taskLabel.location ?? undefined) : undefined;
  const detail = useQuery(recordQueries.project(scope, projectId));
  if (!action) return null;
  const lookups: ProposalLookups<WorkLink> = {
    links: workLinks,
    label: (id) => {
      const label = labels.get(id);
      if (label) return label;
      return pending && !failed ? undefined : null;
    },
    project: (id) => {
      if (id !== projectId) return null;
      if (detail.isPending) return undefined;
      return detail.error ? null : detail.data;
    },
  };
  return proposalTarget(action, lookups);
}
