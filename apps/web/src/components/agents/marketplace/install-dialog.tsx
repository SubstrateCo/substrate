import type { MarketplaceTemplate } from "@substrate/contracts/agents/marketplace";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useId, useState } from "react";

import { saveAgent, setAgentAvatar } from "@/api/agents/requests";
import { ModelList } from "@/components/agents/model-picker/model-list";
import { HarnessSetup } from "@/components/agents/runtime/harness-setup";
import { RuntimeChoice } from "@/components/agents/runtime/runtime-choice";
import { useHarnessReadiness } from "@/components/agents/runtime/use-harness-readiness";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { NativeField } from "@/components/forms/native-form";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { defaultHarness } from "@/lib/agents/harness/harness-readiness";
import { setUpBlueprint } from "@/lib/agents/install-blueprint";
import { desktopLocalConfiguration } from "@/lib/desktop/agents/local-configuration";
import { desktopMcpConnections } from "@/lib/desktop/agents/mcp-connections";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { invalidateAgents } from "@/queries/agents/mutations";

export function MarketplaceInstallDialog({
  template,
  onClose,
  onInstalled,
  onRestoreFocus,
}: {
  template: MarketplaceTemplate;
  onClose: () => void;
  onInstalled: (agentId: string) => void;
  onRestoreFocus: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const client = useQueryClient();
  const id = useId();
  const [name, setName] = useState(template.name);
  const [picked, setPicked] = useState<HarnessKind>();
  const [model, setModel] = useState<string>();
  /** The agent this dialog created. A retry sets up the same agent again. */
  const [created, setCreated] = useState<{ id: string; harness: HarnessKind }>();
  const { readiness } = useHarnessReadiness();
  const harness = created?.harness ?? picked ?? defaultHarness(readiness);
  const models = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness ?? "opencode"),
    enabled: !!harnessBridge() && !!harness,
  });
  const choices = models.data?.models ?? [];
  const selectedModel = model ?? choices.find((entry) => entry.isDefault)?.id ?? choices[0]?.id;
  const install = useMutation({
    mutationFn: async (runtime: HarnessKind) => {
      let agent = created;
      if (!agent) {
        const saved = await saveAgent({
          name,
          instructions: template.instructions,
          harness: runtime,
          model: selectedModel,
          enabled: false,
        });
        agent = { id: saved.id, harness: runtime };
        setCreated(agent);
        await setAgentAvatar({ id: saved.id, avatar: template.avatar });
      }
      const local = desktopLocalConfiguration(agent.harness, agent.id);
      const mcp = desktopMcpConnections(organizationId);
      if (!local || !mcp) throw new Error("Finish setup on this agent's home desktop.");
      await setUpBlueprint(template, agent.id, local, mcp);
      return agent.id;
    },
    onSuccess: onInstalled,
    onSettled: () => invalidateAgents(client, userId),
  });
  const ready = !!harness && readiness[harness] === "ready" && !!selectedModel;
  const failed = !!created && install.isError;
  return (
    <FormDialog
      title={`Add ${template.name}`}
      description="Creates a paused agent on this desktop. Nothing runs, sends a message or schedules a routine."
      saveLabel={failed ? "Retry setup" : "Add agent"}
      pending={install.isPending}
      disabled={!ready}
      error={install.error}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      nativeValidation
      onSubmit={() => {
        if (harness) install.mutate(harness);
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
        disabled={!!created}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <p className="text-sm text-muted-foreground">{template.boundary}</p>
      <p className="text-sm text-muted-foreground">
        {template.skills.length} {template.skills.length === 1 ? "skill" : "skills"} ·{" "}
        {template.routines.length} routine {template.routines.length === 1 ? "draft" : "drafts"},
        all off · No extra account
      </p>
      {failed ? (
        <p className="text-sm text-muted-foreground">
          The agent exists, but its skills are not all written yet. Retry setup, or close this and
          manage the agent in its settings.
        </p>
      ) : (
        <>
          <RuntimeChoice
            value={harness}
            readiness={readiness}
            onValueChange={(next) => {
              setPicked(next);
              setModel(undefined);
            }}
          />
          {harness && <HarnessSetup harness={harness} />}
          {harness && (
            <ModelList inline harness={harness} model={selectedModel} onSelect={setModel} />
          )}
        </>
      )}
      {!harnessBridge() && (
        <p className="text-sm text-muted-foreground">
          Open Substrate on the desktop where this agent will run to add it.
        </p>
      )}
    </FormDialog>
  );
}
