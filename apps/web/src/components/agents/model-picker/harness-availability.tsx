import type { HarnessInspection, HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import type { StartUpdate } from "../install/harness-updater";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { TextLink } from "@/components/ui/text-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessLabel, harnessSetupState } from "@/lib/agents/harness/harness-meta";
import type { ModelCatalogState } from "@/lib/agents/harness/model-catalog-state";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessStatusQueryOptions, useHarnessRecheck } from "@/queries/agents/harness/status";
import { ArrowUpRight, CircleAlert, Laptop, RefreshCw } from "lucide-react";

type Described = {
  tone: string;
  text: string;
  update?: { label: string; disabled?: boolean };
  link?: { kind: "install" | "docs"; href: string };
};

function SetupLink({ label, link }: { label: string; link: NonNullable<Described["link"]> }) {
  if (link.kind === "docs") {
    return (
      <div className="grid w-fit">
        <TextLink href={link.href}>{label} setup guide</TextLink>
      </div>
    );
  }
  return (
    <div className="grid w-fit">
      <Button externalHref={link.href} size="xs" variant="outline">
        Install {label}
        <ArrowUpRight aria-hidden="true" data-icon="inline-end" />
      </Button>
    </div>
  );
}

function describeSetup(
  label: string,
  inspection: HarnessInspection,
  actionVerb: string,
): Described {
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
        update: { label: setup.update.latest ? `Update to ${setup.update.latest}` : "Update" },
      };
    }
    case "install":
      return {
        tone: "bg-destructive",
        text: `${label} isn’t installed on this desktop. Install it, then ${actionVerb}.`,
        link: { kind: "install", href: setup.docsUrl },
      };
    case "update-required":
      return {
        tone: "bg-destructive",
        text: setup.busy
          ? `This ${label} version is too old. Update it after its sessions finish.`
          : `This ${label} version is too old for Substrate.`,
        update: { label: `Update ${label}`, disabled: setup.busy },
      };
    case "missing":
      return {
        tone: "bg-destructive",
        text: setup.message,
        link: { kind: "docs", href: setup.docsUrl },
      };
  }
}

export function HarnessAvailability({
  harness,
  onUpdate,
  compact,
}: {
  harness: HarnessKind;
  onUpdate?: StartUpdate;
  compact?: boolean;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const desktop = !!harnessBridge();
  const status = useQuery({
    ...harnessStatusQueryOptions(userId, organizationId),
    enabled: desktop,
  });
  const recheck = useHarnessRecheck(userId, organizationId);
  const entry = status.data?.find((item) => item.harness === harness);
  const label = harnessLabel(harness);
  const checking = desktop && !entry && !status.isError && !recheck.isError;
  const refreshing = checking || status.isFetching || recheck.isPending;

  let described: Described;
  if (!desktop)
    described = {
      tone: "bg-muted-foreground",
      text: `Set up ${label} on the desktop where this agent runs.`,
    };
  else if (checking) described = { tone: "bg-muted-foreground", text: `Checking ${label}` };
  else if (status.isError || recheck.isError || !entry)
    described = { tone: "bg-destructive", text: "Couldn’t check availability." };
  else described = describeSetup(label, entry, "check again");

  const versionOnly =
    compact && entry?.available && !entry.update && !status.isError && !recheck.isError;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {!versionOnly &&
        (checking ? (
          <Spinner aria-hidden="true" />
        ) : (
          <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${described.tone}`} />
        ))}
      <span role="status" className="min-w-0 flex-1 wrap-anywhere">
        {versionOnly ? entry.version && `Version ${entry.version}` : described.text}
      </span>
      {described.link && <SetupLink label={label} link={described.link} />}
      {described.update && onUpdate && (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={described.update.disabled}
          onClick={() => onUpdate(harness)}
        >
          {described.update.label}
        </Button>
      )}
      {desktop && (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={refreshing}
          onClick={() => recheck.mutate()}
        >
          <RefreshCw className={refreshing ? "motion-safe:animate-spin" : ""} />
          Check again
        </Button>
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

/** The model picker's note about its catalog: loading, an error, or how to set up the harness. */
export function ModelCatalogStatus({
  state,
  label,
  inspection,
  onRetry,
}: {
  state: ModelCatalogState;
  label: string;
  inspection?: HarnessInspection;
  onRetry: () => void;
}) {
  switch (state.kind) {
    case "desktop-required":
      return (
        <PickerNote icon={<Laptop aria-hidden="true" />}>
          Open Substrate on the agent’s home desktop to browse {label}’s models.
        </PickerNote>
      );
    case "error":
      return (
        <PickerNote
          icon={<CircleAlert aria-hidden="true" className="text-destructive" />}
          action={
            <div className="flex w-fit shrink-0">
              <Button type="button" size="xs" variant="outline" onClick={onRetry}>
                <RefreshCw aria-hidden="true" /> Try again
              </Button>
            </div>
          }
        >
          <span role="alert">We couldn’t load {label}’s models.</span>
        </PickerNote>
      );
    case "unavailable": {
      const described = inspection
        ? describeSetup(label, inspection, "refresh")
        : { text: `${label} isn’t installed on this desktop. Install it, then refresh.` };
      return (
        <PickerNote
          icon={<Laptop aria-hidden="true" />}
          action={
            "link" in described &&
            described.link && <SetupLink label={label} link={described.link} />
          }
        >
          {described.text}
        </PickerNote>
      );
    }
    case "loading":
      return <PickerNote icon={<Spinner aria-hidden="true" />}>Loading {label} models</PickerNote>;
    case "sign-in":
    case "ready":
      return null;
  }
}
