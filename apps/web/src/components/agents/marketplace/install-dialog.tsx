import {
  marketplaceConnectionMatches,
  marketplaceEndpointMatches,
  type MarketplaceTemplate,
} from "@substrate/contracts/agents/marketplace";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useId, useState } from "react";

import { CapabilityPicker } from "./capability-picker";
import { useCapabilityConnections } from "./use-capability-connections";
import { saveAgent, setAgentAvatar } from "@/api/agents/requests";
import { ManagedMcpSetupDialog } from "@/components/agents/mcp/managed-mcp-setup-dialog";
import { ModelList } from "@/components/agents/model-picker/model-list";
import { HarnessSetup } from "@/components/agents/runtime/harness-setup";
import { RuntimeChoice } from "@/components/agents/runtime/runtime-choice";
import { useHarnessReadiness } from "@/components/agents/runtime/use-harness-readiness";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { NativeField } from "@/components/forms/native-form";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { defaultHarness } from "@/lib/agents/harness/harness-readiness";
import { setUpBlueprint } from "@/lib/agents/install-blueprint";
import {
  managedCatalogEntries,
  managedCatalogPreset,
  type ManagedMcpPreset,
} from "@/lib/agents/mcp/managed-presets";
import { desktopLocalConfiguration } from "@/lib/desktop/agents/local-configuration";
import { desktopMcpConnections } from "@/lib/desktop/agents/mcp-connections";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { invalidateAgents } from "@/queries/agents/mutations";
import { skillPackageController } from "@/queries/agents/skill-catalog";

const connectionTierLabels = {
  workspace: "Workspace",
  personal: "Personal",
  desktop: "This desktop",
};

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
  const [adding, setAdding] = useState<{ requirementId: string; preset: ManagedMcpPreset }>();
  const connections = useCapabilityConnections(userId, organizationId, template.requirements);
  /** Created identity, retained for this dialog's lifetime. */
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
      const packages = skillPackageController(agent.id, agent.harness, true);
      const mcp = desktopMcpConnections(organizationId);
      if (!local || !packages || !mcp)
        throw new Error("Finish setup on this agent's home desktop.");
      await setUpBlueprint(template, agent.id, { ...local, installSkill: packages.install }, mcp, {
        selections: connections.selections,
        managed: connections.managedPort,
      });
      return agent.id;
    },
    onSuccess: (agentId) => onInstalled(agentId),
    onSettled: () => invalidateAgents(client, userId),
  });
  const ready = !!harness && readiness[harness] === "ready" && !!selectedModel && connections.ready;
  const failed = !!created && install.isError;
  return (
    <>
      <FormDialog
        title={`Add ${template.name}`}
        description="Starts paused on this desktop."
        saveLabel={failed ? "Retry setup" : "Add agent"}
        pending={install.isPending}
        disabled={!ready}
        error={install.error}
        onClose={onClose}
        onRestoreFocus={onRestoreFocus}
        nativeValidation
        onSubmit={() => {
          if (harness && ready) install.mutate(harness);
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
          all off
        </p>
        {connections.error && (
          <ErrorState
            variant="compact"
            title="Couldn't load compatible connections"
            onRetry={() => void connections.refresh()}
          />
        )}
        {template.requirements.map((requirement) => {
          const provider = managedCatalogEntries.find((entry) =>
            marketplaceEndpointMatches(requirement, entry.url),
          );
          return (
            <CapabilityPicker
              key={requirement.id}
              id={`${id}-${requirement.id}`}
              name={requirement.name}
              description={requirement.capabilities
                .map((capability) => capability.id.replaceAll("-", " "))
                .join(" · ")}
              required={!requirement.optional}
              value={connections.choices[requirement.id] ?? ""}
              options={[
                ...connections.views
                  .filter((candidate) => marketplaceConnectionMatches(requirement, candidate))
                  .map((candidate) => ({
                    value: `${candidate.tier === "desktop" ? "desktop" : "managed"}:${candidate.id}`,
                    label: `${candidate.name} · ${connectionTierLabels[candidate.tier]}`,
                  })),
                ...(requirement.localOption
                  ? [
                      {
                        value: "local",
                        label: `${requirement.localOption.name} · Keyless · This desktop`,
                      },
                    ]
                  : []),
                ...(requirement.optional ? [{ value: "skip", label: "Skip for now" }] : []),
              ]}
              loading={connections.loading}
              disabled={install.isPending}
              onChange={(value) => connections.select(requirement.id, value)}
              onAdd={
                provider
                  ? () =>
                      setAdding({
                        requirementId: requirement.id,
                        preset: managedCatalogPreset(provider),
                      })
                  : undefined
              }
            />
          );
        })}
        {failed ? (
          <p className="text-sm text-muted-foreground">
            Setup is incomplete. Retry here or finish in agent settings.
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
      {adding && (
        <ManagedMcpSetupDialog
          tier="personal"
          preset={adding.preset}
          onClose={() => setAdding(undefined)}
          onComplete={(connectionId) => {
            connections.select(adding.requirementId, `managed:${connectionId}`);
            setAdding(undefined);
            void connections.refresh();
          }}
        />
      )}
    </>
  );
}
