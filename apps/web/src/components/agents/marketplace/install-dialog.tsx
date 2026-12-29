import {
  marketplaceConnectionMatches,
  marketplaceEndpointMatches,
  type MarketplaceTemplate,
} from "@substrate/contracts/agents/marketplace";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useId, useState } from "react";

import { connectionOptionValue, useCapabilityConnections } from "./use-capability-connections";
import { saveAgent, updateAgent } from "@/api/agents/requests";
import { requireDevice } from "@/api/device/runtime";
import { ManagedMcpSetupDialog } from "@/components/agents/mcp/managed-mcp-setup-dialog";
import { RuntimeModelFields } from "@/components/agents/runtime/runtime-choice";
import { useRuntimeSelection } from "@/components/agents/runtime/use-harness-readiness";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LabeledField } from "@/components/forms/labeled-field";
import { NativeField } from "@/components/forms/native-form";
import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { setUpBlueprint } from "@/lib/agents/install-blueprint";
import {
  managedCatalogEntries,
  managedCatalogPreset,
  type ManagedMcpPreset,
} from "@/lib/agents/mcp/managed-presets";
import { desktopLocalConfiguration } from "@/lib/desktop/agents/local-configuration";
import { desktopMcpConnections } from "@/lib/desktop/agents/mcp-connections";
import { localDeviceBridge } from "@/lib/desktop/bridges";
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
  const [adding, setAdding] = useState<{ requirementId: string; preset: ManagedMcpPreset }>();
  const connections = useCapabilityConnections(userId, organizationId, template.requirements);
  const [created, setCreated] = useState<{
    id: string;
    harness: HarnessKind;
    avatarSaved?: boolean;
  }>();
  const { readiness, harness, model, models, setModel, selectHarness } = useRuntimeSelection({
    lockedHarness: created?.harness,
  });
  const selectedModel = model ?? models.find((entry) => entry.isDefault)?.id ?? models[0]?.id;
  const install = useMutation({
    mutationFn: async (runtime: HarnessKind) => {
      let agent = created;
      if (!agent) {
        const saved = await saveAgent({
          name,
          homeDeviceId: requireDevice(organizationId).device.deviceId,
          instructions: template.instructions,
          harness: runtime,
          model: selectedModel,
          enabled: false,
        });
        agent = { id: saved.id, harness: runtime };
        setCreated(agent);
      }
      if (!agent.avatarSaved) {
        await updateAgent({ id: agent.id, avatar: template.avatar });
        agent = { ...agent, avatarSaved: true };
        setCreated(agent);
      }
      const local = desktopLocalConfiguration(agent.harness, agent.id);
      const packages = skillPackageController(agent.id, agent.harness, true);
      const mcp = desktopMcpConnections(organizationId, agent.id);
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
  const runtimeReady = !!harness && readiness[harness] === "ready" && !!selectedModel;
  const ready = runtimeReady && connections.ready;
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
        {connections.views
          .filter((candidate) => candidate.probeError)
          .map((candidate) => (
            <ErrorState
              key={candidate.id}
              variant="compact"
              title={`Couldn’t check ${candidate.name}`}
              description={`${candidate.providerId} · ${candidate.endpoint}. ${candidate.probeError}`}
              onRetry={connections.loading ? undefined : () => void connections.refresh()}
            />
          ))}
        {template.requirements.map((requirement) => {
          const provider = managedCatalogEntries.find((entry) =>
            marketplaceEndpointMatches(requirement, entry.url),
          );
          const options = [
            ...connections.views
              .filter((candidate) => marketplaceConnectionMatches(requirement, candidate))
              .map((candidate) => ({
                value: connectionOptionValue(candidate),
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
          ];
          return (
            <LabeledField
              key={requirement.id}
              id={`${id}-${requirement.id}`}
              label={`${requirement.name} · ${requirement.optional ? "Optional" : "Required"}`}
              description={requirement.capabilities
                .map((capability) => capability.id.replaceAll("-", " "))
                .join(" · ")}
              renderControl={({ id: controlId }) => (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <OptionSelect
                      value={connections.choices[requirement.id] ?? ""}
                      disabled={install.isPending || connections.loading}
                      trigger={{ id: controlId }}
                      placeholder={
                        connections.loading ? "Loading connections…" : "Choose connection"
                      }
                      options={options}
                      onChange={(value) => connections.select(requirement.id, value)}
                    />
                  </div>
                  {provider && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={install.isPending}
                      onClick={() =>
                        setAdding({
                          requirementId: requirement.id,
                          preset: managedCatalogPreset(provider),
                        })
                      }
                    >
                      Add personal connection
                    </Button>
                  )}
                </div>
              )}
            />
          );
        })}
        {failed ? (
          <p className="text-sm text-muted-foreground">
            Setup is incomplete. Retry here or finish in agent settings.
          </p>
        ) : (
          <RuntimeModelFields
            harness={harness}
            readiness={readiness}
            model={selectedModel}
            onHarnessChange={selectHarness}
            onModelChange={setModel}
          />
        )}
        {!localDeviceBridge() && (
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
