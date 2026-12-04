import type {
  HarnessInspection,
  HarnessInstallAction,
  HarnessKind,
} from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import type { StartInstall } from "../install/harness-installer";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { TextLink } from "@/components/ui/text-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessLabel, harnessSetupState } from "@/lib/agents/harness/harness-meta";
import type { ModelCatalogState } from "@/lib/agents/harness/model-catalog-state";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessStatusQueryOptions } from "@/queries/agents/harness/status";
import { CircleAlert, Download, Laptop, RefreshCw } from "lucide-react";

type Described = {
  tone: string;
  text: string;
  action?: { kind: HarnessInstallAction; label: string; disabled?: boolean };
  docsUrl?: string;
};

function describe(label: string, inspection: HarnessInspection): Described {
  const setup = harnessSetupState(inspection);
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

export function HarnessAvailability({
  harness,
  onInstall,
}: {
  harness: HarnessKind;
  onInstall?: StartInstall;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const desktop = !!harnessBridge();
  const status = useQuery({
    ...harnessStatusQueryOptions(userId, organizationId),
    enabled: desktop,
  });
  const entry = status.data?.find((item) => item.harness === harness);
  const label = harnessLabel(harness);
  const refreshing = status.isFetching;
  const checking = desktop && status.isPending;
  let described: Described;
  if (!desktop) described = { tone: "bg-muted-foreground", text: "Desktop only" };
  else if (checking) described = { tone: "bg-muted-foreground", text: `Checking ${label}` };
  else if (status.isError || !entry)
    described = { tone: "bg-destructive", text: "Couldn’t check availability." };
  else described = describe(label, entry);
  const { tone, text, action, docsUrl } = described;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {checking ? (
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
          onClick={() => onInstall(harness, action.kind)}
        >
          {action.label}
        </Button>
      )}
      {desktop && (
        <IconAction
          label="Check again"
          type="button"
          size="icon-xs"
          disabled={refreshing}
          onClick={() => void status.refetch()}
        >
          <RefreshCw className={refreshing ? "motion-safe:animate-spin" : ""} />
        </IconAction>
      )}
    </div>
  );
}

function PickerNote({
  icon,
  children,
  action,
}: {
  icon: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 basis-48 items-start gap-2 text-xs text-muted-foreground sm:basis-0 [&>svg]:mt-px [&>svg]:size-4 [&>svg]:shrink-0">
      {icon}
      <div className="grid min-w-0 flex-1 gap-2">
        <p>{children}</p>
        {action}
      </div>
    </div>
  );
}

function UnavailableNote({
  label,
  inspection,
  onInstall,
}: {
  label: string;
  inspection?: HarnessInspection;
  onInstall?: (action: HarnessInstallAction) => void;
}) {
  const setup = inspection && harnessSetupState(inspection);
  if (setup?.kind === "install" || setup?.kind === "update-required") {
    const action = setup.kind === "install" ? "install" : "update";
    return (
      <PickerNote
        icon={<Laptop aria-hidden="true" />}
        action={
          onInstall && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="w-fit"
              disabled={setup.kind === "update-required" && setup.busy}
              onClick={() => onInstall(action)}
            >
              <Download aria-hidden="true" />
              {action === "install" ? `Install ${label}` : `Update ${label}`}
            </Button>
          )
        }
      >
        {setup.kind === "install"
          ? `${label} isn’t installed on this desktop.`
          : `This ${label} version is too old for Substrate.`}
      </PickerNote>
    );
  }
  if (setup?.kind === "missing")
    return (
      <PickerNote
        icon={<Laptop aria-hidden="true" />}
        action={
          <TextLink href={setup.docsUrl} className="w-fit">
            {label} setup guide
          </TextLink>
        }
      >
        {setup.message}
      </PickerNote>
    );
  return (
    <PickerNote icon={<Laptop aria-hidden="true" />}>
      {label} isn’t installed on this desktop. Install it, then refresh.
    </PickerNote>
  );
}

/** The model picker's note about its catalog: loading, an error, or how to set up the harness. */
export function ModelCatalogStatus({
  state,
  label,
  inspection,
  onRetry,
  onInstall,
}: {
  state: ModelCatalogState;
  label: string;
  inspection?: HarnessInspection;
  onRetry: () => void;
  onInstall?: (action: HarnessInstallAction) => void;
}) {
  switch (state.kind) {
    case "desktop-required":
      return (
        <PickerNote icon={<Laptop aria-hidden="true" />}>
          Open Substrate on your desktop to see {label}’s models. Until then, the agent uses the
          default model.
        </PickerNote>
      );
    case "error":
      return (
        <PickerNote
          icon={<CircleAlert aria-hidden="true" className="text-destructive" />}
          action={
            <Button type="button" size="xs" variant="outline" className="w-fit" onClick={onRetry}>
              <RefreshCw aria-hidden="true" />
              Try again
            </Button>
          }
        >
          <span role="alert">We couldn’t load {label}’s models.</span>
        </PickerNote>
      );
    case "unavailable":
      return <UnavailableNote label={label} inspection={inspection} onInstall={onInstall} />;
    case "loading":
      return <PickerNote icon={<Spinner aria-hidden="true" />}>Loading {label} models</PickerNote>;
    case "sign-in":
    case "ready":
      return null;
  }
}
