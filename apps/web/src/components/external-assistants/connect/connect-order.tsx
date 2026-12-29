import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import type { ReactNode } from "react";

import { KeyReveal, ServerUrlReveal } from "../key-reveal";
import { SetupPromptButton } from "../setup-prompt-button";
import type { useIssuedKey } from "../use-issued-key";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Spinner } from "@/components/ui/spinner";
import { appLabel } from "@/lib/external-assistants/providers";

export function LoadingServerUrl() {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner aria-hidden="true" />
      Loading the server URL.
    </p>
  );
}

/**
 * What the owner does in the assistant, in order. The list gives screen readers the numbers; the
 * markers match the connection steps.
 */
export function ConnectOrder({
  provider,
  mcpUrl,
  signsIn,
  issued,
}: {
  provider: ExternalProvider;
  mcpUrl: string | undefined;
  signsIn: boolean;
  issued: Pick<ReturnType<typeof useIssuedKey>, "key" | "pending" | "error">;
}) {
  return (
    <ol aria-label="Connect your assistant" className="grid min-w-0 gap-4">
      <ConnectOrderItem
        number={1}
        title={signsIn ? "Copy this URL." : "Paste this URL into your assistant’s connector."}
      >
        {mcpUrl ? <ServerUrlReveal value={mcpUrl} /> : <LoadingServerUrl />}
      </ConnectOrderItem>
      {signsIn ? (
        <>
          <ConnectOrderItem
            number={2}
            title={`In ${appLabel(provider)}, add a connector with this URL.`}
          />
          <ConnectOrderItem number={3} title="Sign in to Substrate and allow the connection." />
        </>
      ) : (
        <>
          <ConnectOrderItem
            number={2}
            title="Paste this key into its secure form. You can’t see it again."
          >
            {issued.key ? (
              <KeyReveal value={issued.key} />
            ) : (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                {issued.pending && <Spinner aria-hidden="true" />}
                {issued.pending ? "Creating the key." : "No key yet."}
              </p>
            )}
            <FormMessage
              error={issued.error}
              errorDescription="We couldn't create a key. Try again."
            />
          </ConnectOrderItem>
          <ConnectOrderItem number={3} title="Paste the setup prompt into its chat.">
            <div>{mcpUrl && <SetupPromptButton provider={provider} mcpUrl={mcpUrl} />}</div>
          </ConnectOrderItem>
        </>
      )}
    </ol>
  );
}

/** One thing to do, then the value to copy for it, if any, set in under the text. */
function ConnectOrderItem({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children?: ReactNode;
}) {
  return (
    <li className="grid min-w-0 gap-2">
      <p className="flex min-w-0 items-start gap-2 text-sm font-medium">
        <span
          aria-hidden="true"
          className="grid size-5 shrink-0 place-items-center rounded-full border text-xs text-muted-foreground tabular-nums"
        >
          {number}
        </span>
        <span className="min-w-0">{title}</span>
      </p>
      {children && <div className="grid min-w-0 gap-2 pl-7">{children}</div>}
    </li>
  );
}
