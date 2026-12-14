import { useRouter, useRouterState } from "@tanstack/react-router";

import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { createSheetCoordinator } from "./sheet-coordinator";
import { WorkspaceSheetsContext, useWorkspaceSheets } from "./workspace-sheets-context";
import { panelBackHref, subscribePanelHistory } from "@/lib/navigation/panel-history";
import { confirmDiscardPanelDrafts } from "@/lib/navigation/unsaved-drafts";

export function WorkspaceSheets({ children }: { children: ReactNode }) {
  const router = useRouter();
  const href = useRouterState({ select: (state) => state.location.href });
  const [sheets] = useState(() => createSheetCoordinator(confirmDiscardPanelDrafts));
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => sheets.navigate(href), [sheets, href]);
  const previous = useSyncExternalStore(
    (listener) => subscribePanelHistory(router.history, listener),
    () => panelBackHref(router.history),
  );
  return (
    <WorkspaceSheetsContext
      value={{
        sheets,
        container,
        setContainer,
        back: previous
          ? () => {
              if (panelBackHref(router.history) === previous) router.history.back();
            }
          : undefined,
      }}
    >
      {children}
    </WorkspaceSheetsContext>
  );
}

export function WorkspaceSheetLayer() {
  const workspace = useWorkspaceSheets();
  return (
    <div ref={workspace?.setContainer} className="pointer-events-none absolute inset-0 z-20" />
  );
}
