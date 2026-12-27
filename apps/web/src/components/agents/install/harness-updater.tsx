import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { CommandDialog, OutputLog } from "../command-output";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { TextLink } from "@/components/ui/text-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import {
  harnessInstallQueryOptions,
  useHarnessInstallMutations,
} from "@/queries/agents/harness/install";
import { harnessStatusQueryOptions } from "@/queries/agents/harness/status";
import { useHarnessTarget } from "@/queries/device/harness";
import { toast } from "sonner";

export type StartUpdate = (harness: HarnessKind) => void;

type ActiveUpdate = {
  harness: HarnessKind;
  attempt: AbortController;
  jobId?: string;
  deviceId?: string;
};

/**
 * Updates a harness CLI on this desktop with its own update command, after the owner confirms
 * it. Children get the starter only in the desktop app.
 */
export function HarnessUpdater({
  children,
  agentId,
}: {
  children: (update: StartUpdate | undefined) => ReactNode;
  agentId?: string;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const target = useHarnessTarget(organizationId, agentId);
  const desktop = target.available;
  const client = useQueryClient();
  const [active, setActive] = useState<ActiveUpdate>();
  const activeDeviceId = active ? active.deviceId : target.deviceId;
  const { start, cancel, refreshHarnesses } = useHarnessInstallMutations(
    userId,
    organizationId,
    activeDeviceId,
  );
  const status = useQuery({
    ...harnessStatusQueryOptions(userId, organizationId, target.deviceId),
    enabled: desktop,
  });
  const progressOptions = harnessInstallQueryOptions(
    userId,
    organizationId,
    active?.jobId,
    () => client.getQueryData(progressOptions.queryKey),
    activeDeviceId,
  );
  const progress = useQuery({ ...progressOptions, enabled: desktop && !!active?.jobId });
  const job = progress.data;
  const label = active ? harnessLabel(active.harness) : "";
  const ready = `${label}${job?.version ? ` ${job.version}` : ""} is ready`;

  const settledJobId = job && job.status !== "running" ? job.jobId : undefined;
  const announceCompletion = useEffectEvent(() => {
    void refreshHarnesses();
    if (job?.status === "succeeded") toast.success(ready);
  });
  useEffect(() => {
    if (settledJobId) announceCompletion();
  }, [settledJobId]);

  const begin = (harness: HarnessKind) => {
    start.reset();
    cancel.reset();
    const next = { harness, attempt: new AbortController(), deviceId: target.deviceId };
    setActive(next);
    return next;
  };
  const confirm = () => {
    if (!active) return;
    const { harness } = active;
    const next = begin(harness);
    start.mutate(
      { harness, action: "update" },
      {
        onSuccess: (state) => {
          if (next.attempt.signal.aborted) cancel.mutate(state.jobId);
          setActive((current) =>
            current?.attempt === next.attempt ? { ...current, jobId: state.jobId } : current,
          );
        },
      },
    );
  };
  const stop = () => {
    active?.attempt.abort();
    if (active) setActive({ ...active });
    if (active?.jobId && !cancel.isPending) cancel.mutate(active.jobId);
  };
  const close = () => {
    setActive(undefined);
    start.reset();
  };

  const error = start.error ?? cancel.error ?? progress.error;
  const errorDescription = `We couldn’t update ${label}. Try again.`;
  const inspection = status.data?.find((entry) => entry.harness === active?.harness);
  const command = inspection?.update?.command;
  const state = job?.status ?? "starting";
  const stopping = cancel.isPending || (start.isPending && active?.attempt.signal.aborted);

  return (
    <>
      {children(desktop ? begin : undefined)}
      {active &&
        (active.jobId || start.isPending ? (
          <CommandDialog
            title={`Update ${label}`}
            description="Keep Substrate open until this finishes."
            status={state}
            displayStatus={stopping ? "running" : state}
            messages={{
              starting: `Updating ${label}`,
              running: stopping ? `Stopping ${label} update` : `Updating ${label}`,
              succeeded: `${ready}.`,
              failed: job?.error ?? "It didn't finish. Check the output and try again.",
            }}
            error={error}
            errorDescription={errorDescription}
            onCancel={stop}
            onRetry={confirm}
            onClose={close}
          >
            {job?.outputTruncated && (
              <p className="text-sm text-muted-foreground">Earlier output was dropped.</p>
            )}
            <OutputLog output={job?.output ?? ""} label={`${label} update output`} />
            {progress.isError && (
              <Button type="button" variant="outline" onClick={() => void progress.refetch()}>
                Retry status check
              </Button>
            )}
          </CommandDialog>
        ) : (
          <ConfirmDialog
            title={`Update ${label}?`}
            description={`Substrate runs ${label}’s own update command on this desktop.`}
            confirmLabel="Update"
            confirmDisabled={!command}
            error={error}
            errorDescription={errorDescription}
            onConfirm={confirm}
            onClose={close}
          >
            {command ? (
              <CodeBlock size="sm" wrap>
                <CodeBlockContent aria-label="Command Substrate runs">{command}</CodeBlockContent>
              </CodeBlock>
            ) : (
              <p className="text-sm text-muted-foreground">
                Substrate can’t update {label} on this desktop.
              </p>
            )}
            {inspection?.docsUrl && (
              <p className="text-sm">
                <TextLink href={inspection.docsUrl}>{label} setup guide</TextLink>
              </p>
            )}
          </ConfirmDialog>
        ))}
    </>
  );
}
