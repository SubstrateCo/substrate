import { DealPipeline } from "./deal-pipeline";
import type { RecordPipelineProps } from "@/components/records/collection/record-collection";
import { pipelineDealLimit } from "@/queries/crm/options";

export function RecordPipeline({ stages, board, onCreate }: RecordPipelineProps) {
  return (
    <>
      <DealPipeline stages={stages} deals={board?.deals ?? []} onCreate={onCreate} />
      {board?.truncated && (
        <p className="text-sm text-muted-foreground">
          The board shows the first {pipelineDealLimit.toLocaleString()} open deals. Search or use
          the list to find others.
        </p>
      )}
    </>
  );
}
