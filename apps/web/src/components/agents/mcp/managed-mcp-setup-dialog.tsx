import { GOOGLE_WORKSPACE_ENDPOINT } from "@substrate/contracts/mcp-connections/google";

import { useQuery } from "@tanstack/react-query";

import { useEffect, useRef, useState } from "react";

import { GoogleWorkspaceSetup } from "./google-workspace-setup";
import { ManagedConnectionEditor } from "./managed-connection-editor";
import { ManagedToolsDialog } from "./managed-tools-dialog";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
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
import { resourceState } from "@/lib/resource-state";
import {
  managedMcpOptions,
  managedMcpProbeOptions,
  useManagedMcpSetup,
} from "@/queries/agents/managed-mcp";

type SetupProps = {
  tier: "workspace" | "personal";
  preset?: ManagedMcpPreset;
  connectionId?: string;
  signInOnly?: boolean;
  advanced?: boolean;
  onClose: () => void;
  onComplete?: (connectionId: string) => void;
};

export function ManagedMcpSetupDialog(props: SetupProps) {
  const { userId, organizationId } = useWorkspaceScope();
  const key = JSON.stringify([
    userId,
    organizationId,
    props.tier,
    props.connectionId,
    props.preset?.setup.endpoint,
  ]);
  return <ManagedMcpSetup key={key} {...props} />;
}

function ManagedMcpSetup(props: SetupProps) {
  const { userId, organizationId } = useWorkspaceScope();
  const [connectionId, setConnectionId] = useState(props.connectionId);
  const [openedAt, setOpenedAt] = useState<number>();
  const mutations = useManagedMcpSetup(userId, organizationId);
  const list = useQuery({
    ...managedMcpOptions(userId, organizationId),
    enabled: !!connectionId,
    refetchInterval: (query) => {
      const item = query.state.data?.connections.find((entry) => entry.id === connectionId);
      const active = !!openedAt && Date.now() - openedAt < 10 * 60_000;
      return active && item?.auth === "oauth" && !item.connected ? 2000 : false;
    },
  });
  const connection = resourceState(list).data?.connections.find((item) => item.id === connectionId);
  const { connect } = mutations;
  const google =
    connection?.endpoint === GOOGLE_WORKSPACE_ENDPOINT ||
    props.preset?.provider === "google-workspace";
  const requestLink = connect.mutate;
  const signInId =
    !google && connection?.auth === "oauth" && !connection.connected ? connection.id : undefined;
  const needsTools =
    !signInId &&
    !props.signInOnly &&
    (google ? !!props.advanced && !!connection?.connected : !!connection?.canManage);
  const discovery = useQuery({
    ...managedMcpProbeOptions(userId, organizationId, connectionId ?? ""),
    enabled: needsTools,
  });
  const requested = useRef<string | undefined>(undefined);
  const initialized = useRef<string | undefined>(undefined);
  const initialSetup = !props.connectionId;
  const discovered = needsTools ? resourceState(discovery).data : undefined;
  const saveTools = mutations.tools.mutate;
  const { onComplete, onClose } = props;
  useEffect(() => {
    if (!initialSetup || !connection || !discovered) return;
    if (initialized.current === connection.id) return;
    initialized.current = connection.id;
    saveTools(
      {
        connectionId: connection.id,
        revision: discovered.revision,
        tools: discovered.tools,
        confirmExpansion: false,
      },
      {
        onSuccess: () => {
          onComplete?.(connection.id);
          onClose();
        },
      },
    );
  }, [initialSetup, connection, discovered, saveTools, onComplete, onClose]);
  useEffect(() => {
    if (!signInId || requested.current === signInId) return;
    requested.current = signInId;
    requestLink(signInId);
  }, [requestLink, signInId]);

  if (google && !needsTools)
    return (
      <GoogleWorkspaceSetup
        tier={props.tier}
        connection={connection}
        onClose={props.onClose}
        onComplete={props.onComplete}
      />
    );
  if (!connectionId) {
    return (
      <ManagedConnectionEditor
        tier={props.tier}
        preset={props.preset}
        pending={mutations.create.isPending}
        error={mutations.create.error}
        onClose={props.onClose}
        onSave={(input) =>
          mutations.create.mutate(input, { onSuccess: (result) => setConnectionId(result.id) })
        }
      />
    );
  }

  if (signInId && connection) {
    const modal = modalDialogProps({ onClose: props.onClose });
    const linkLabel = connect.error ? "Try again" : "Preparing sign-in…";
    const retryLabel = openedAt ? "Get a new link" : linkLabel;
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
            <Button variant="outline" onClick={props.onClose}>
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
                {retryLabel}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const finish = () => {
    if (connection) props.onComplete?.(connection.id);
    props.onClose();
  };

  if (connection && discovered && !initialSetup) {
    return (
      <ManagedToolsDialog
        key={connection.id}
        connection={connection}
        tools={discovered.tools}
        descriptions={discovered.descriptions}
        revision={discovered.revision}
        hasAssignedAgents={discovered.hasAssignedAgents}
        pending={mutations.tools.isPending}
        error={mutations.tools.error}
        discoveryError={discovery.error}
        discovering={discovery.isFetching}
        onClose={props.onClose}
        onDiscover={() => {
          mutations.tools.reset();
          void discovery.refetch();
        }}
        onSave={(input) =>
          mutations.tools.mutate({ connectionId: connection.id, ...input }, { onSuccess: finish })
        }
      />
    );
  }

  if (connection && initialSetup && discovered) {
    return (
      <ConfirmDialog
        title={`Connecting ${connection.name}`}
        description="Enabling available tools for your agents…"
        confirmLabel="Try again"
        confirmDisabled={!mutations.tools.error}
        pending={mutations.tools.isPending}
        error={mutations.tools.error?.message}
        onConfirm={() =>
          saveTools(
            {
              connectionId: connection.id,
              revision: discovered.revision,
              tools: discovered.tools,
              confirmExpansion: false,
            },
            { onSuccess: finish },
          )
        }
        onClose={props.onClose}
      />
    );
  }

  if (connection && !needsTools) {
    return (
      <ConfirmDialog
        title={connection.name}
        description="Your account is connected."
        confirmLabel="Done"
        onConfirm={finish}
        onClose={props.onClose}
      />
    );
  }

  const loading = connection ? discovery.isFetching : list.isPending || list.isFetching;
  const discoveryError = discovery.error
    ? actionErrorMessage(discovery.error, "Check the connection and try again.")
    : "Check the connection and try again.";
  const loadingText = connection ? "Discovering tools…" : "Loading connection…";
  const unavailable =
    (connection ? resourceState(discovery) : resourceState(list)).status === "unavailable";
  return (
    <ConfirmDialog
      title={connection ? `Connecting ${connection.name}` : "Connection setup"}
      description={loading ? loadingText : ""}
      confirmLabel={connection ? "Save" : "Continue"}
      confirmDisabled
      onConfirm={() => {}}
      onClose={props.onClose}
    >
      {!loading && (
        <ErrorState
          variant="compact"
          title={connection ? "Couldn't discover tools" : "Couldn't load this connection"}
          description={connection ? discoveryError : undefined}
          onRetry={
            unavailable ? undefined : () => void (connection ? discovery.refetch() : list.refetch())
          }
        />
      )}
    </ConfirmDialog>
  );
}
