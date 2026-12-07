import type { ReactNode } from "react";

import {
  useConnectAssistantFlow,
  type ConnectAssistantFlowParts,
  type ConnectAssistantFlowProps,
} from "./use-connect-assistant-flow";

function StackedLayout(parts: ConnectAssistantFlowParts) {
  return (
    <form {...parts.formProps} className="grid min-w-0 gap-6">
      {parts.stepList}
      <p className="text-sm text-muted-foreground">{parts.description}</p>
      <div className="grid min-w-0 gap-4">{parts.body}</div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>{parts.back}</div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          {parts.secondary}
          {parts.primary}
        </div>
      </div>
    </form>
  );
}

/**
 * Connects an assistant the owner already uses elsewhere: the provider, a name, then its key and
 * setup prompt, then a live wait for its first contact. It has no chrome: a dialog or a page lays
 * out its parts with `layout`.
 */
export function ConnectAssistantFlow({
  layout = StackedLayout,
  ...props
}: ConnectAssistantFlowProps & {
  /** How the frame lays out the parts. Defaults to a plain stacked form for a page. */
  layout?: (parts: ConnectAssistantFlowParts) => ReactNode;
}) {
  return layout(useConnectAssistantFlow(props));
}
