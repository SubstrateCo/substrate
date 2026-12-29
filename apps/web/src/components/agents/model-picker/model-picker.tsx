import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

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
export function ModelPicker(props: {
  local: boolean;
  id: string;
  agentId: string;
  harness: HarnessKind;
  model?: string;
  disabled: boolean;
  memory: boolean;
  onChange: (model: string | undefined) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const [open, setOpen] = useState(false);
  const catalog = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, props.harness, props.agentId),
    enabled: props.local && !!harnessBridge(),
  });
  const { saved, choices } = withSavedModel(
    (props.local && catalog.data?.models) || [],
    props.model,
  );
  const resolved = choices.find((choice) => choice.isDefault)?.name;
  const fallback = resolved ? `Default · ${resolved}` : defaultModelLabel;
  const modelName = saved?.name ?? (props.memory ? sameModelLabel : fallback);
  const label = harnessLabel(props.harness);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="grid min-w-0 grid-cols-1">
        <PopoverTrigger asChild>
          <Button
            id={props.id}
            type="button"
            variant="field"
            disabled={props.disabled}
            aria-label={`${props.memory ? "Memory model" : "Model"}: ${modelName}, ${label}`}
          >
            <span className="truncate">{modelName}</span>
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
        <div className="flex max-h-(--radix-popover-content-available-height) min-h-0 w-(--radix-popover-trigger-width) max-w-full min-w-0 flex-col">
          <ModelList
            local={props.local}
            agentId={props.agentId}
            harness={props.harness}
            model={props.model}
            memory={props.memory}
            onSelect={(next) => {
              props.onChange(next);
              setOpen(false);
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
