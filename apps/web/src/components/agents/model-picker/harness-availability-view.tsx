import type { HarnessInstallAction } from "@substrate/contracts/harness-runtime";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { TextLink } from "@/components/ui/text-link";
import type { HarnessSetupState } from "@/lib/agents/harness/harness-meta";
import { RefreshCw } from "lucide-react";

export type HarnessAvailabilityState =
  | { kind: "desktop-required" }
  | { kind: "checking" }
  | { kind: "error" }
  | { kind: "ready"; setup: HarnessSetupState };

type Described = {
  tone: string;
  text: string;
  action?: { kind: HarnessInstallAction; label: string; disabled?: boolean };
  docsUrl?: string;
};

function describe(label: string, state: HarnessAvailabilityState): Described {
  switch (state.kind) {
    case "desktop-required":
      return { tone: "bg-muted-foreground", text: "Desktop only" };
    case "checking":
      return { tone: "bg-muted-foreground", text: `Checking ${label}` };
    case "error":
      return { tone: "bg-destructive", text: "Couldn’t check availability." };
    case "ready":
      break;
  }
  const { setup } = state;
  switch (setup.kind) {
    case "available": {
      const text = `${label} available${setup.version ? ` · ${setup.version}` : ""}`;
      if (!setup.update) return { tone: "bg-success", text };
      if (setup.update.busy)
        return { tone: "bg-success", text: `${text} · Update after its sessions finish` };
      return {
        tone: "bg-success",
        text,
        action: {
          kind: "update",
          label: setup.update.latest ? `Update to ${setup.update.latest}` : "Update",
        },
      };
    }
    case "install":
      return {
        tone: "bg-destructive",
        text: `${label} isn’t installed on this desktop.`,
        action: { kind: "install", label: `Install ${label}` },
      };
    case "update-required":
      return {
        tone: "bg-destructive",
        text: setup.busy
          ? `This ${label} version is too old. Update it after its sessions finish.`
          : `This ${label} version is too old for Substrate.`,
        action: { kind: "update", label: `Update ${label}`, disabled: setup.busy },
      };
    case "missing":
      return { tone: "bg-destructive", text: setup.message, docsUrl: setup.docsUrl };
  }
}

export function HarnessAvailabilityView({
  label,
  state,
  refreshing,
  onRefresh,
  onInstall,
}: {
  label: string;
  state: HarnessAvailabilityState;
  refreshing: boolean;
  onRefresh?: () => void;
  onInstall?: (action: HarnessInstallAction) => void;
}) {
  const { tone, text, action, docsUrl } = describe(label, state);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {state.kind === "checking" ? (
        <Spinner aria-hidden="true" />
      ) : (
        <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${tone}`} />
      )}
      <span role="status" className="min-w-0 flex-1 wrap-anywhere">
        {text}
      </span>
      {docsUrl && <TextLink href={docsUrl}>{label} setup guide</TextLink>}
      {action && onInstall && (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={action.disabled}
          onClick={() => onInstall(action.kind)}
        >
          {action.label}
        </Button>
      )}
      {onRefresh && (
        <IconAction
          label="Check again"
          type="button"
          size="icon-xs"
          disabled={refreshing}
          onClick={onRefresh}
        >
          <RefreshCw className={refreshing ? "motion-safe:animate-spin" : ""} />
        </IconAction>
      )}
    </div>
  );
}
