import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { HarnessIcon } from "./harness-icon";
import { defaultModelLabel, ModelList, sameModelLabel } from "./model-list";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import { withSavedModel } from "@/lib/agents/harness/model-choices";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { ChevronDown } from "lucide-react";

/** Picks a model of the agent's harness. The harness itself is chosen on its own. */
export function ModelPicker({
  local,
  id,
  agentId,
  harness,
  model,
  disabled,
  onChange,
  memory = false,
}: {
  local: boolean;
  id?: string;
  agentId?: string;
  harness: HarnessKind;
  model?: string;
  disabled: boolean;
  memory?: boolean;
  onChange: (model: string | undefined) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const [open, setOpen] = useState(false);
  // The closed picker needs only the saved model's label.
  const catalog = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness, agentId),
    enabled: local && !!harnessBridge(),
  });
  const { saved } = withSavedModel((local && catalog.data?.models) || [], model);
  const modelName = saved?.name ?? (memory ? sameModelLabel : defaultModelLabel);
  const label = harnessLabel(harness);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="grid min-w-0 grid-cols-1">
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            size="selection"
            disabled={disabled}
            aria-label={`${memory ? "Memory model" : "Model"}: ${modelName}, ${label}`}
          >
            <HarnessIcon harness={harness} />
            <span className="grid min-w-0 flex-1 gap-0.5 text-left">
              <span className="truncate">{modelName}</span>
              <span className="truncate text-xs font-normal text-muted-foreground">{label}</span>
            </span>
            <ChevronDown aria-hidden="true" className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
      </div>
      <PopoverContent
        variant="reference"
        align="start"
        side="bottom"
        collisionPadding={8}
        width="content"
        aria-label="Choose a model"
      >
        <div className="flex max-h-(--radix-popover-content-available-height) min-h-0 w-88 max-w-full min-w-0 flex-col sm:w-(--radix-popover-trigger-width) sm:min-w-88">
          <ModelList
            local={local}
            agentId={agentId}
            harness={harness}
            model={model}
            memory={memory}
            onSelect={(next) => {
              onChange(next);
              setOpen(false);
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
