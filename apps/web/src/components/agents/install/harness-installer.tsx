import type { HarnessInstallAction, HarnessKind } from "@substrate/contracts/harness-runtime";

import type { ReactNode } from "react";

import { InstallDialog } from "./install-dialog";
import { useHarnessInstall } from "./use-harness-install";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessBridge } from "@/lib/desktop/bridges";

export type StartInstall = (harness: HarnessKind, action: HarnessInstallAction) => void;

/**
 * Installs or updates a harness CLI on this desktop after the owner confirms the vendor command.
 * Children get the starter only in the desktop app.
 */
export function HarnessInstaller({
  children,
}: {
  children: (install: StartInstall | undefined) => ReactNode;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const desktop = !!harnessBridge();
  const install = useHarnessInstall(userId, organizationId, desktop);
  return (
    <>
      {children(desktop ? install.begin : undefined)}
      {install.active && install.dialogState && (
        <InstallDialog
          label={install.label}
          action={install.active.action}
          state={install.dialogState}
          error={install.error}
          starting={install.starting}
          onConfirm={install.confirm}
          onCancel={install.stop}
          onRetry={install.retry}
          onClose={install.close}
        />
      )}
    </>
  );
}
