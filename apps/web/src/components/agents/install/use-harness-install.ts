import type { HarnessInstallAction, HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useEffectEvent, useState } from "react";

import type { InstallDialogState } from "./install-dialog";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import {
  harnessInstallQueryOptions,
  useHarnessInstallMutations,
} from "@/queries/agents/harness/install";
import { harnessStatusQueryOptions } from "@/queries/agents/harness/status";
import { toast } from "sonner";

type ActiveInstall = { harness: HarnessKind; action: HarnessInstallAction; jobId?: string };

export function useHarnessInstall(userId: string, org: string, desktop: boolean) {
  const client = useQueryClient();
  const { start, cancel, refreshHarnesses } = useHarnessInstallMutations(userId, org);
  const [active, setActive] = useState<ActiveInstall>();
  const status = useQuery({ ...harnessStatusQueryOptions(userId, org), enabled: desktop });
  const progressOptions = harnessInstallQueryOptions(userId, org, active?.jobId, () =>
    client.getQueryData(progressOptions.queryKey),
  );
  const progress = useQuery({ ...progressOptions, enabled: desktop && !!active?.jobId });
  const job = progress.data;
  const label = active ? harnessLabel(active.harness) : "";

  const succeededJobId = job?.status === "succeeded" ? job.jobId : undefined;
  const announceSuccess = useEffectEvent(() => {
    void refreshHarnesses();
    toast.success(`${label} is ready`);
  });
  useEffect(() => {
    if (succeededJobId) announceSuccess();
  }, [succeededJobId]);

  function begin(harness: HarnessKind, action: HarnessInstallAction) {
    start.reset();
    setActive({ harness, action });
  }

  function confirm() {
    if (!active) return;
    const { harness, action } = active;
    start.reset();
    setActive({ harness, action });
    start.mutate(
      { harness, action },
      {
        onSuccess: (state) =>
          setActive((current) =>
            current?.harness === harness ? { ...current, jobId: state.jobId } : current,
          ),
      },
    );
  }

  const inspection = status.data?.find((entry) => entry.harness === active?.harness);
  let dialogState: InstallDialogState | undefined;
  if (active?.jobId || (active && start.isPending))
    dialogState = {
      phase: "job",
      status: progress.isError ? "failed" : (job?.status ?? "starting"),
      output: job?.output ?? "",
      version: job?.version,
      error: job?.error,
    };
  else if (active)
    dialogState = {
      phase: "confirm",
      command:
        active.action === "install" ? inspection?.install?.command : inspection?.update?.command,
      docsUrl: inspection?.docsUrl,
    };

  return {
    active,
    label,
    dialogState,
    error: start.error ?? progress.error,
    starting: start.isPending,
    begin,
    confirm,
    stop: () => {
      if (active?.jobId) cancel.mutate(active.jobId);
      setActive(undefined);
      start.reset();
    },
    retry: confirm,
    close: () => {
      if (job?.status && job.status !== "succeeded") void refreshHarnesses();
      setActive(undefined);
      start.reset();
    },
  };
}
