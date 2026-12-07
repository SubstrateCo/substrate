import { harnessLabel } from "@substrate/contracts/agents/presentation/harness-meta";
import {
  defaultModelLabel,
  sameModelLabel,
} from "@substrate/contracts/agents/presentation/new-agent-steps";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import type { StartUpdate } from "../install/harness-updater";
import type { StartSignIn } from "../sign-in/harness-account";
import { HarnessIcon } from "./harness-icon";
import { ModelList } from "./model-list";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { withSavedModel } from "@/lib/agents/harness/model-choices";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { ChevronDown } from "lucide-react";

/** Picks a model of the agent's harness. The harness itself is chosen on its own. */
export function ModelPicker({
  id,
  agentId,
  harness,
  model,
  disabled,
  onChange,
  onSignIn,
  onUpdate,
  memory = false,
}: {
  id?: string;
  agentId?: string;
  harness: HarnessKind;
  model?: string;
  disabled: boolean;
  memory?: boolean;
  onChange: (model: string | undefined) => void;
  onSignIn?: StartSignIn;
  onUpdate?: StartUpdate;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const [open, setOpen] = useState(false);
  // The closed picker needs only the saved model's label.
  const catalog = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness, agentId),
    enabled: !!harnessBridge(),
  });
  const { saved } = withSavedModel(catalog.data?.models ?? [], model);
  const modelName = saved?.name ?? (memory ? sameModelLabel : defaultModelLabel);
  const label = harnessLabel(harness);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          size="selection"
          disabled={disabled}
          aria-label={`${memory ? "Memory model" : "Model"}: ${modelName}, ${label}`}
          className="w-full justify-start text-left"
        >
          <HarnessIcon harness={harness} />
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="truncate">{modelName}</span>
            <span className="truncate text-xs font-normal text-muted-foreground">{label}</span>
          </span>
          <ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        variant="reference"
        align="start"
        side="bottom"
        collisionPadding={8}
        className="max-h-(--radix-popover-content-available-height) w-88 max-w-(--radix-popover-content-available-width) sm:w-(--radix-popover-trigger-width) sm:min-w-88"
        aria-label="Choose a model"
      >
        <ModelList
          agentId={agentId}
          harness={harness}
          model={model}
          memory={memory}
          onSelect={(next) => {
            onChange(next);
            setOpen(false);
          }}
          onSignIn={
            onSignIn &&
            ((nextHarness, method) => {
              setOpen(false);
              onSignIn(nextHarness, method);
            })
          }
          onUpdate={
            onUpdate &&
            ((nextHarness) => {
              setOpen(false);
              onUpdate(nextHarness);
            })
          }
        />
      </PopoverContent>
    </Popover>
  );
}
