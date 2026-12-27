import type { ReactNode } from "react";

import {
  useConnectAssistantFlow,
  type ConnectAssistantFlowParts,
  type ConnectAssistantFlowProps,
} from "./use-connect-assistant-flow";

/**
 * Connects an assistant the owner already uses elsewhere: the provider, a name, then its key and
 * setup prompt, then a live wait for its first contact. It has no chrome: a dialog or a page lays
 * out its parts with `layout`.
 */
export function ConnectAssistantFlow({
  layout,
  ...props
}: ConnectAssistantFlowProps & {
  layout: (parts: ConnectAssistantFlowParts) => ReactNode;
}) {
  return layout(useConnectAssistantFlow(props));
}
