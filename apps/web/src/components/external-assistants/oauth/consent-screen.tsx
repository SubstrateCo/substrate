import type { ExternalAssistantConsentContext } from "@substrate/contracts/external-assistants";

import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import { AuthFrame } from "@/components/auth/auth-frame";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { assistantActor } from "@/lib/external-assistants/status";

/** The address a client's metadata came from, without the scheme: "chatgpt.com". */
const shownOrigin = (origin: string) => URL.parse(origin)?.host ?? origin;

/**
 * Asks the signed-in owner to let an app connect as one of their external assistants. The app's
 * name is its own claim, so the verified address shows beside it.
 */
export function ConsentScreen({
  context,
  decision,
  pending,
  error,
  onAllow,
  onCancel,
}: {
  context: ExternalAssistantConsentContext;
  /** Which button the owner pressed, while its request runs. */
  decision: "allow" | "cancel" | undefined;
  pending: boolean;
  error: Error | null;
  onAllow: () => void;
  onCancel: () => void;
}) {
  const { client, workspace, assistant } = context;
  const host = shownOrigin(client.origin);
  return (
    <AuthFrame
      title="Allow this connection?"
      description={
        <>
          <span className="font-medium text-foreground">{client.name ?? host}</span> at{" "}
          <span className="font-medium text-foreground" title={client.origin}>
            {host}
          </span>{" "}
          wants to connect. The name comes from the app itself.
        </>
      }
    >
      <Item variant="outline">
        <ItemMedia>
          <ActorAvatar actor={assistantActor(assistant)} size="md" />
        </ItemMedia>
        <ItemContent>
          <ItemTitle>
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate">{assistant.name}</span>
              <ProviderMark provider={assistant.provider} label />
            </span>
          </ItemTitle>
          <ItemDescription>External assistant in {workspace.name}</ItemDescription>
        </ItemContent>
      </Item>
      <p className="text-sm text-muted-foreground">
        This connection acts as {assistant.name} with your access in {workspace.name}. You can
        disconnect it in the assistant’s settings.
      </p>
      <FormMessage error={error} errorDescription="We couldn't finish this. Try again." />
      <div className="grid gap-2">
        <PendingButton
          size="lg"
          className="w-full"
          pending={pending && decision === "allow"}
          disabled={pending}
          onClick={onAllow}
        >
          Allow
        </PendingButton>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="w-full"
          disabled={pending}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
    </AuthFrame>
  );
}

/** Why the page cannot ask: a clear reason, never details about someone else's assistant. */
export function ConsentProblem({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <AuthFrame title={title} description={description}>
      {action && (
        <Button type="button" size="lg" className="w-full" onClick={action.onClick}>
          {action.label}
        </Button>
      )}
    </AuthFrame>
  );
}
