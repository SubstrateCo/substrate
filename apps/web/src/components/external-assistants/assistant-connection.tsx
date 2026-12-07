import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import { useId, useState } from "react";

import type { CardChange } from "./assistant-settings";
import { ConnectionSteps } from "./connection-steps";
import { SetupPromptButton } from "./setup-prompt-button";
import { SignInConnectionRow } from "./sign-in-connection-row";
import { WithReason } from "./with-reason";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag } from "@/components/feedback/badges/tag";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import {
  SettingsCard,
  SettingsRow,
  SettingsRows,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useCopyText } from "@/hooks/use-copy-text";
import { connectionSteps } from "@/lib/external-assistants/connection-steps";
import { shownKeyStart } from "@/lib/external-assistants/key";
import { providerLabel } from "@/lib/external-assistants/providers";
import { hasSetupPrompt } from "@/lib/external-assistants/setup-prompt";
import { formatRelativeTime } from "@/lib/format/date";
import { ChevronDown, Copy, KeyRound, PowerOff } from "lucide-react";
import { toast } from "sonner";

export const offReason = "Turn the assistant on to use this.";

function keyDescription({ keyPrefix, keyCreatedAt }: ExternalAssistantConfiguration["connection"]) {
  if (!keyPrefix)
    return "No key yet. Create one, then paste it into the assistant's connector form.";
  const start = shownKeyStart(keyPrefix);
  return keyCreatedAt ? `${start} · created ${formatRelativeTime(keyCreatedAt)}` : start;
}

/**
 * The assistant's own MCP URL, laid out as the Key row: the value as the row's one line, cut to
 * fit with the whole URL in a tooltip, and a labelled button that copies the whole URL.
 */
function ServerUrlRow({ mcpUrl }: { mcpUrl: string }) {
  const copy = useCopyText();
  return (
    <SettingsRow
      label="Server URL"
      description={
        <ActionTooltip label={mcpUrl}>
          <span className="block truncate">{mcpUrl}</span>
        </ActionTooltip>
      }
      control={
        <Button
          type="button"
          variant="outline"
          aria-busy={copy.isPending}
          onClick={() =>
            copy.mutate(mcpUrl, {
              onSuccess: () => toast.success("Server URL copied."),
              onError: () => toast.error("Couldn't copy the server URL."),
            })
          }
        >
          <Copy aria-hidden="true" />
          Copy URL
        </Button>
      }
    />
  );
}

function SetupPromptRow({
  assistant,
  mcpUrl,
  off,
}: {
  assistant: ExternalAssistantConfiguration;
  mcpUrl: string;
  off: boolean;
}) {
  if (!hasSetupPrompt(assistant.provider))
    return (
      <SettingsRow
        label="Setup prompt"
        description={`Connecting ${providerLabel(assistant.provider)} is not available yet.`}
        control={<Tag className="shrink-0">Coming soon</Tag>}
      />
    );
  return (
    <SettingsRow
      label="Setup prompt"
      description="Paste it into your assistant's chat. It has no key."
      control={
        <WithReason reason={off ? offReason : undefined}>
          <SetupPromptButton provider={assistant.provider} mcpUrl={mcpUrl} disabled={off} />
        </WithReason>
      }
    />
  );
}

/**
 * How the assistant connects. The switch and the key, or the sign-in connection, always show.
 * While setup is incomplete, the
 * server URL, the setup prompt and the steps show what to do next; once every step is done, they
 * fold behind one quiet row.
 */
export function AssistantConnection({
  assistant,
  mcpUrl,
  enabled,
  onKey,
}: {
  assistant: ExternalAssistantConfiguration;
  /** The assistant's own MCP URL. */
  mcpUrl: string;
  enabled: CardChange<boolean>;
  /** Opens the key dialog from the launching button. */
  onKey: (launcher: HTMLElement) => void;
}) {
  const id = useId();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const { connection, verifiedAt } = assistant;
  const off = !assistant.enabled;
  const steps = connectionSteps(assistant);
  const complete = steps.every((step) => step.done);
  // Off is a state of the switch, so it reads on the switch's own row, not in a framed notice.
  const toggle = (
    <SettingsToggle
      id={`${id}-enabled`}
      label="On"
      description={
        off ? (
          <span className="inline-flex items-center gap-1.5">
            <PowerOff aria-hidden="true" className="size-3.5 shrink-0" />
            This assistant is off. It cannot read or post here.
          </span>
        ) : (
          "When off, the assistant cannot read or post here."
        )
      }
      checked={enabled.pending ? !assistant.enabled : assistant.enabled}
      disabled={enabled.pending}
      onCheckedChange={(next) => {
        enabled.reset();
        enabled.save(next);
      }}
    />
  );
  // An assistant that signs in has no key: its row shows the allowed connection instead.
  const keyRow =
    connection.kind === "oauth" ? (
      <SignInConnectionRow assistant={assistant} />
    ) : (
      <SettingsRow
        label="Key"
        description={keyDescription(connection)}
        control={
          <Button type="button" variant="outline" onClick={(event) => onKey(event.currentTarget)}>
            <KeyRound aria-hidden="true" />
            {connection.keyPrefix ? "Replace key" : "Create key"}
          </Button>
        }
      />
    );
  const error = (
    <FormMessage
      error={enabled.error}
      errorDescription="We couldn't save that change. Try again."
    />
  );
  if (!complete)
    return (
      <SettingsSection title="Connection">
        <SettingsCard>
          <SettingsRows>
            {toggle}
            <ServerUrlRow mcpUrl={mcpUrl} />
            {keyRow}
            <SetupPromptRow assistant={assistant} mcpUrl={mcpUrl} off={off} />
          </SettingsRows>
          {error}
        </SettingsCard>
        <SettingsCard title="Setup progress">
          <ConnectionSteps steps={steps} />
        </SettingsCard>
      </SettingsSection>
    );
  return (
    <SettingsSection title="Connection">
      <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
        <SettingsCard>
          <SettingsRows>
            {toggle}
            {keyRow}
            <SettingsRow
              label="Setup"
              description={
                verifiedAt && (
                  <>
                    Complete · first reply <Timestamp value={verifiedAt} />
                  </>
                )
              }
              control={
                <CollapsibleTrigger asChild>
                  {/* The negative margin puts the chevron on the buttons' trailing edge above. */}
                  <Button
                    type="button"
                    variant="disclosure"
                    size="sm"
                    className="group/setup -mr-1.5"
                  >
                    {detailsOpen ? "Hide setup details" : "Show setup details"}
                    <ChevronDown
                      aria-hidden="true"
                      data-icon="inline-end"
                      className="transition-transform duration-150 ease-out group-data-[state=closed]/setup:-rotate-90"
                    />
                  </Button>
                </CollapsibleTrigger>
              }
            />
            {/* Inside the rows, so a divider separates the Setup row from what it reveals. */}
            <CollapsibleContent>
              <div className="grid min-w-0 gap-4 pt-2.5">
                <SettingsRows>
                  <ServerUrlRow mcpUrl={mcpUrl} />
                  <SetupPromptRow assistant={assistant} mcpUrl={mcpUrl} off={off} />
                </SettingsRows>
                <ConnectionSteps steps={steps} />
              </div>
            </CollapsibleContent>
          </SettingsRows>
          {error}
        </SettingsCard>
      </Collapsible>
    </SettingsSection>
  );
}
