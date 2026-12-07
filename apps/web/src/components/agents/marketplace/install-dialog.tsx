import type { AgentConfiguration } from "@substrate/contracts/agents";
import {
  installMarketplaceAgentInput,
  type MarketplaceTemplate,
} from "@substrate/contracts/agents/marketplace";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useId, useState } from "react";

import { ModelList } from "@/components/agents/model-picker/model-list";
import { HarnessSetup } from "@/components/agents/runtime/harness-setup";
import { RuntimeChoice } from "@/components/agents/runtime/runtime-choice";
import { useHarnessReadiness } from "@/components/agents/runtime/use-harness-readiness";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { NativeField } from "@/components/forms/native-form";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { defaultHarness } from "@/lib/agents/harness/harness-readiness";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { useMarketplaceActions } from "@/queries/agents/marketplace";

export function MarketplaceInstallDialog({
  template,
  anotherCopy,
  onClose,
  onInstalled,
  onRestoreFocus,
}: {
  template: MarketplaceTemplate;
  anotherCopy: boolean;
  onClose: () => void;
  onInstalled: (agent: AgentConfiguration) => void;
  onRestoreFocus: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const id = useId();
  const [name, setName] = useState(template.name);
  const [requestId] = useState(() => crypto.randomUUID());
  const [picked, setPicked] = useState<HarnessKind>();
  const [model, setModel] = useState<string>();
  const [validation, setValidation] = useState<string>();
  const { readiness } = useHarnessReadiness();
  const harness = picked ?? defaultHarness(readiness);
  const models = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness ?? "opencode"),
    enabled: !!harnessBridge() && !!harness,
  });
  const choices = models.data?.models ?? [];
  const selectedModel = model ?? choices.find((entry) => entry.isDefault)?.id ?? choices[0]?.id;
  const { install } = useMarketplaceActions(userId);
  const ready = !!harness && readiness[harness] === "ready" && !!selectedModel;
  return (
    <FormDialog
      title={`Add ${template.name}`}
      description="Creates a paused agent on this desktop. Nothing runs, sends a message or schedules a routine."
      saveLabel="Add agent"
      pending={install.isPending}
      disabled={!ready}
      error={validation ?? install.error}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      nativeValidation
      onSubmit={() => {
        const parsed = installMarketplaceAgentInput.safeParse({
          requestId,
          organizationId,
          templateId: template.id,
          version: template.version,
          name,
          harness,
          model: selectedModel,
          anotherCopy,
        });
        if (!parsed.success) {
          setValidation(parsed.error.issues[0]?.message);
          return;
        }
        setValidation(undefined);
        install.mutate(parsed.data, { onSuccess: onInstalled });
      }}
    >
      <NativeField
        id={`${id}-name`}
        label="Agent name"
        required
        missingMessage="Enter an agent name."
        autoFocus
        maxLength={80}
        pattern=".*\S.*"
        title="Enter an agent name."
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <p className="text-sm text-muted-foreground">{template.boundary}</p>
      <p className="text-sm text-muted-foreground">
        {template.skills.length} skills · {template.routines.length} routine drafts, all off · No
        extra account
      </p>
      <RuntimeChoice
        value={harness}
        readiness={readiness}
        onValueChange={(next) => {
          setPicked(next);
          setModel(undefined);
        }}
      />
      {harness && <HarnessSetup harness={harness} />}
      {harness && <ModelList inline harness={harness} model={selectedModel} onSelect={setModel} />}
      {!harnessBridge() && (
        <p className="text-sm text-muted-foreground">
          Open Substrate on the desktop where this agent will run to add it.
        </p>
      )}
    </FormDialog>
  );
}
