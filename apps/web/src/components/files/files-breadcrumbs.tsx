import { Link, useCanGoBack, useRouter, type RouterHistory } from "@tanstack/react-router";

import { useSyncExternalStore } from "react";

import { fileViews } from "./file-presentation";
import {
  filesNavigationSearch,
  folderAncestors,
  type FilesNavigationProps,
} from "./files-navigation";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import { ArrowLeft, ArrowRight, ChevronRight } from "lucide-react";

const histories = new WeakMap<RouterHistory, ReturnType<typeof observeHistory>>();

function observeHistory(history: RouterHistory) {
  let furthest = history.location.state.__TSR_index;
  const listeners = new Set<() => void>();
  history.subscribe(({ location, action }) => {
    const index = location.state.__TSR_index;
    furthest = action.type === "PUSH" ? index : Math.max(furthest, index);
    listeners.forEach((listener) => listener());
  });
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => history.location.state.__TSR_index < furthest,
  };
}

export function FilesBreadcrumbs({ organizationId, folder, view }: FilesNavigationProps) {
  const { history } = useRouter();
  const canGoBack = useCanGoBack();
  let observed = histories.get(history);
  if (!observed) {
    observed = observeHistory(history);
    histories.set(history, observed);
  }
  const canGoForward = useSyncExternalStore(observed.subscribe, observed.getSnapshot);
  return (
    <span className="inline-flex max-w-2/5 min-w-0 items-center gap-2 align-middle">
      <span role="group" aria-label="Navigation history" className="inline-flex shrink-0 gap-0.5">
        <IconAction
          label="Go back"
          size="icon-xs"
          disabled={!canGoBack}
          onClick={() => history.back()}
        >
          <ArrowLeft aria-hidden="true" />
        </IconAction>
        <IconAction
          label="Go forward"
          size="icon-xs"
          disabled={!canGoForward}
          onClick={() => history.forward()}
        >
          <ArrowRight aria-hidden="true" />
        </IconAction>
      </span>
      {folder && (
        <span
          role="navigation"
          aria-label="Folder path"
          className="inline-flex min-w-0 items-center gap-0.5"
        >
          <Button variant="ghost" size="sm" asChild>
            <Link to="/files" search={filesNavigationSearch(organizationId, view)}>
              {fileViews.find((item) => item.key === view)?.label}
            </Link>
          </Button>
          <span className="inline-flex min-w-0 items-center gap-0.5 overflow-x-auto">
            {folderAncestors(folder).map((ancestor) => (
              <span key={ancestor.entityId} className="inline-flex shrink-0 items-center gap-0.5">
                <ChevronRight aria-hidden="true" className="size-3 text-muted-foreground" />
                <Button variant="ghost" size="sm" asChild>
                  <Link
                    to="/files"
                    search={filesNavigationSearch(organizationId, view, ancestor.entityId)}
                  >
                    {ancestor.name}
                  </Link>
                </Button>
              </span>
            ))}
          </span>
          <ChevronRight aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
        </span>
      )}
    </span>
  );
}
