import { useQuery } from "@tanstack/react-query";

import { useEffect, useRef, useState } from "react";

import { ManagedConnectionEditor } from "./managed-connection-editor";
import { ManagedToolsDialog } from "./managed-tools-dialog";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { ManagedMcpPreset } from "@/lib/agents/mcp/managed-presets";
import {
  managedMcpOptions,
  managedMcpProbeOptions,
  useManagedMcpMutations,
} from "@/queries/agents/managed-mcp";

export function ManagedMcpSetupDialog({
  tier,
  preset,
  connectionId: initialConnectionId,
  signInOnly = false,
  onClose,
  onComplete,
}: {
  tier: "workspace" | "personal";
  preset?: ManagedMcpPreset;
  connectionId?: string;
  signInOnly?: boolean;
  onClose: () => void;
  onComplete?: (connectionId: string) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const [connectionId, setConnectionId] = useState(initialConnectionId);
  const [openedAt, setOpenedAt] = useState<number>();
  const mutations = useManagedMcpMutations(userId, organizationId);
  const list = useQuery({
    ...managedMcpOptions(userId, organizationId),
    enabled: !!connectionId,
    refetchInterval: (query) => {
      const connection = query.state.data?.connections.find((item) => item.id === connectionId);
      return openedAt &&
        Date.now() - openedAt < 10 * 60_000 &&
        connection?.auth === "oauth" &&
        !connection.connected
        ? 2000
        : false;
    },
  });
  const connection = list.data?.connections.find((item) => item.id === connectionId);
  const { connect } = mutations;
  const requestLink = connect.mutate;
  const signInId =
    connection?.auth === "oauth" && !connection.connected ? connection.id : undefined;
  const needsTools = !signInId && !signInOnly && !!connection?.canManage;
  const discovery = useQuery({
    ...managedMcpProbeOptions(userId, organizationId, connectionId ?? ""),
    enabled: needsTools,
  });
  const requested = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!signInId || requested.current === signInId) return;
    requested.current = signInId;
    requestLink(signInId);
  }, [requestLink, signInId]);

  if (!connectionId)
    return (
      <ManagedConnectionEditor
        tier={tier}
        preset={preset}
        pending={mutations.create.isPending}
        error={mutations.create.error}
        onClose={onClose}
        onSave={(input) =>
          mutations.create.mutate(input, { onSuccess: (result) => setConnectionId(result.id) })
        }
      />
    );

  if (signInId && connection) {
    const modal = modalDialogProps({ onClose });
    const linkLabel = connect.error ? "Try again" : "Preparing sign-in…";
    return (
      <Dialog {...modal.root}>
        <DialogContent {...modal.content}>
          <DialogHeader>
            <DialogTitle>Sign in to {connection.name}</DialogTitle>
            <DialogDescription>
              {openedAt
                ? "Finish signing in through your browser. If you canceled or the link expired, get a new link."
                : "Connect your own account. Other workspace members won’t use your sign-in."}
            </DialogDescription>
          </DialogHeader>
          {(connect.error || list.error) && (
            <DialogBody>
              <FormMessage error={connect.error ?? list.error} />
            </DialogBody>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            {connect.data && !openedAt ? (
              <Button externalHref={connect.data.url} onClick={() => setOpenedAt(Date.now())}>
                Continue in your browser
              </Button>
            ) : (
              <Button
                disabled={connect.isIdle || connect.isPending}
                onClick={() => {
                  setOpenedAt(undefined);
                  requestLink(signInId);
                }}
              >
                {openedAt ? "Get a new link" : linkLabel}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const finish = () => {
    if (connection) onComplete?.(connection.id);
    onClose();
  };

  const discovered = needsTools && !discovery.isFetching ? discovery.data : undefined;
  if (connection && discovered)
    return (
      <ManagedToolsDialog
        key={discovery.dataUpdatedAt}
        connection={connection}
        tools={discovered.tools}
        descriptions={discovered.descriptions}
        revision={discovered.revision}
        hasAssignedAgents={discovered.hasAssignedAgents}
        pending={mutations.tools.isPending}
        error={mutations.tools.error}
        onClose={onClose}
        onDiscover={() => {
          mutations.tools.reset();
          void discovery.refetch();
        }}
        onSave={(input) =>
          mutations.tools.mutate({ connectionId: connection.id, ...input }, { onSuccess: finish })
        }
      />
    );

  if (connection && !needsTools)
    return (
      <FormDialog
        title={connection.name}
        saveLabel="Done"
        pending={false}
        onClose={onClose}
        onSubmit={finish}
      >
        <p className="text-sm text-muted-foreground">Your account is connected.</p>
      </FormDialog>
    );

  const loading = connection ? discovery.isFetching : list.isPending || list.isFetching;
  const discoveryError = discovery.error
    ? actionErrorMessage(discovery.error, "Check the connection and try again.")
    : "Check the connection and try again.";
  return (
    <FormDialog
      title={connection ? `Read tools on ${connection.name}` : "Connection setup"}
      saveLabel={connection ? "Save" : "Continue"}
      pending={false}
      disabled
      onClose={onClose}
      onSubmit={() => {}}
    >
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          {connection ? "Discovering read tools…" : "Loading connection…"}
        </p>
      ) : (
        <ErrorState
          variant="compact"
          title={connection ? "Couldn't discover tools" : "Couldn't load this connection"}
          description={connection ? discoveryError : undefined}
          onRetry={() => void (connection ? discovery.refetch() : list.refetch())}
        />
      )}
    </FormDialog>
  );
}
