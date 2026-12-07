import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import { useState } from "react";

import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { SettingsRow } from "@/components/layout/settings-section";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { connectionCopy } from "@/lib/external-assistants/connection-copy";
import { appLabel } from "@/lib/external-assistants/providers";
import { useDisconnectExternalAssistant } from "@/queries/external-assistants/mutations";
import { Unlink } from "lucide-react";
import { toast } from "sonner";

/**
 * In place of the Key row for an assistant that signs in: whether its owner allowed a connection,
 * and since when. Disconnect ends it at once; the assistant's app must sign in again.
 */
export function SignInConnectionRow({ assistant }: { assistant: ExternalAssistantConfiguration }) {
  const { userId, organizationId } = useWorkspaceScope();
  const disconnect = useDisconnectExternalAssistant(userId, organizationId);
  const [confirming, setConfirming] = useState(false);
  const { connectedAt } = assistant.connection;
  const app = appLabel(assistant.provider);
  return (
    <>
      <SettingsRow
        label="Sign-in connection"
        description={
          connectedAt ? (
            <>
              Connected · since <Timestamp value={connectedAt} />
            </>
          ) : (
            connectionCopy.oauth.next(app)
          )
        }
        control={
          connectedAt && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                disconnect.reset();
                setConfirming(true);
              }}
            >
              <Unlink aria-hidden="true" />
              Disconnect
            </Button>
          )
        }
      />
      {confirming && (
        <ConfirmDialog
          title={`Disconnect ${assistant.name}?`}
          description={`${app} must sign in again to reconnect.`}
          confirmLabel="Disconnect"
          destructive
          pending={disconnect.isPending}
          error={disconnect.error}
          errorDescription="We couldn't disconnect this assistant. Try again."
          onConfirm={() =>
            disconnect.mutate(assistant.id, {
              onSuccess: () => {
                toast.success(`${assistant.name} disconnected.`);
                setConfirming(false);
              },
            })
          }
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}
