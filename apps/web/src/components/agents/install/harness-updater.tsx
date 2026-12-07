import { harnessLabel } from "@substrate/contracts/agents/presentation/harness-meta";
import type { HarnessInstallStatus, HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { CommandFooter, CommandStatus, OutputLog, type StatusLine } from "../command-output";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { TextLink } from "@/components/ui/text-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessBridge } from "@/lib/desktop/bridges";
import {
  harnessInstallQueryOptions,
  useHarnessInstallMutations,
} from "@/queries/agents/harness/install";
import { harnessStatusQueryOptions } from "@/queries/agents/harness/status";
import { CircleAlert, CircleCheck, CircleSlash } from "lucide-react";
import { toast } from "sonner";

export type StartUpdate = (harness: HarnessKind) => void;

type ActiveUpdate = { harness: HarnessKind; jobId?: string };

type UpdateJob = {
  status: HarnessInstallStatus | "starting";
  output: string;
  version?: string;
  error?: string;
};

function statusLine(label: string, state: UpdateJob): StatusLine {
  switch (state.status) {
    case "starting":
    case "running":
      return { icon: <Spinner aria-hidden="true" />, text: `Updating ${label}` };
    case "succeeded":
      return {
        icon: <CircleCheck aria-hidden="true" className="text-success" />,
        text: `${label}${state.version ? ` ${state.version}` : ""} is ready.`,
      };
    case "failed":
      return {
        icon: <CircleAlert aria-hidden="true" className="text-destructive" />,
        text: state.error ?? "It didn’t finish. Check the output and try again.",
      };
    case "cancelled":
      return { icon: <CircleSlash aria-hidden="true" />, text: "Cancelled" };
  }
}

/**
 * Updates a harness CLI on this desktop with its own update command, after the owner confirms
 * it. Children get the starter only in the desktop app.
 */
export function HarnessUpdater({
  children,
}: {
  children: (update: StartUpdate | undefined) => ReactNode;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const desktop = !!harnessBridge();
  const client = useQueryClient();
  const { start, cancel, refreshHarnesses } = useHarnessInstallMutations(userId, organizationId);
  const [active, setActive] = useState<ActiveUpdate>();
  const status = useQuery({
    ...harnessStatusQueryOptions(userId, organizationId),
    enabled: desktop,
  });
  const progressOptions = harnessInstallQueryOptions(userId, organizationId, active?.jobId, () =>
    client.getQueryData(progressOptions.queryKey),
  );
  const progress = useQuery({ ...progressOptions, enabled: desktop && !!active?.jobId });
  const job = progress.data;
  const label = active ? harnessLabel(active.harness) : "";

  const succeededJobId = job?.status === "succeeded" ? job.jobId : undefined;
  const announceSuccess = useEffectEvent(() => {
    void refreshHarnesses();
    toast.success(`${label} is up to date`);
  });
  useEffect(() => {
    if (succeededJobId) announceSuccess();
  }, [succeededJobId]);

  function begin(harness: HarnessKind) {
    start.reset();
    setActive({ harness });
  }

  function confirm() {
    if (!active) return;
    const { harness } = active;
    start.reset();
    setActive({ harness });
    start.mutate(
      { harness, action: "update" },
      {
        onSuccess: (state) =>
          setActive((current) =>
            current?.harness === harness ? { ...current, jobId: state.jobId } : current,
          ),
      },
    );
  }

  const stop = () => {
    if (active?.jobId) cancel.mutate(active.jobId);
    setActive(undefined);
    start.reset();
  };
  const close = () => {
    if (job?.status && job.status !== "succeeded") void refreshHarnesses();
    setActive(undefined);
    start.reset();
  };

  function dialog() {
    const message = (
      <FormMessage
        error={start.error ?? progress.error}
        errorDescription={`We couldn’t update ${label}. Try again.`}
      />
    );
    if (active?.jobId || start.isPending) {
      const state: UpdateJob = {
        status: progress.isError ? "failed" : (job?.status ?? "starting"),
        output: job?.output ?? "",
        version: job?.version,
        error: job?.error,
      };
      const running = state.status === "starting" || state.status === "running";
      return (
        <Dialog open onOpenChange={(open) => !open && (running ? stop() : close())}>
          <DialogContent size="lg">
            <DialogHeader>
              <DialogTitle>Update {label}</DialogTitle>
              <DialogDescription>Keep Substrate open until this finishes.</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <CommandStatus status={statusLine(label, state)} />
              <OutputLog output={state.output} label={`${label} update output`} />
              {message}
            </DialogBody>
            <DialogFooter>
              <CommandFooter
                status={state.status}
                onCancel={stop}
                onRetry={confirm}
                onClose={close}
              />
            </DialogFooter>
          </DialogContent>
        </Dialog>
      );
    }
    const inspection = status.data?.find((entry) => entry.harness === active?.harness);
    const command = inspection?.update?.command;
    const docsUrl = inspection?.docsUrl;
    return (
      <Dialog open onOpenChange={(open) => !open && close()}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>Update {label}?</DialogTitle>
            <DialogDescription>
              Substrate runs {label}’s own update command on this desktop.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {command ? (
              <CodeBlock size="sm">
                <CodeBlockContent aria-label="Command Substrate runs" wrap>
                  {command}
                </CodeBlockContent>
              </CodeBlock>
            ) : (
              <p className="text-sm text-muted-foreground">
                Substrate can’t update {label} on this desktop.
              </p>
            )}
            {docsUrl && (
              <p className="text-sm">
                <TextLink href={docsUrl}>{label} setup guide</TextLink>
              </p>
            )}
            {message}
          </DialogBody>
          <DialogFooter>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="outline" onClick={close}>
                Cancel
              </Button>
              <PendingButton
                type="button"
                pending={start.isPending}
                disabled={!command}
                onClick={confirm}
              >
                Update
              </PendingButton>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <>
      {children(desktop ? begin : undefined)}
      {active && dialog()}
    </>
  );
}
