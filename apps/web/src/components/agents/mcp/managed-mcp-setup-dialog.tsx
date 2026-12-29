import type { ManagedConnection } from "@substrate/contracts/mcp-connections";
import { GOOGLE_WORKSPACE_ENDPOINT } from "@substrate/contracts/mcp-connections/google";

import { useQuery } from "@tanstack/react-query";

import { useCallback, useEffect, useRef, useState } from "react";

import { signInPollInterval } from "./connection-labels";
import { GoogleWorkspaceSetup } from "./google-workspace-setup";
import { ManagedConnectionEditor } from "./managed-connection-editor";
import { ManagedSignIn } from "./managed-sign-in";
import { ManagedToolsDialog } from "./managed-tools-dialog";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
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

function setupStep(
  { preset, advanced, signInOnly }: SetupProps,
  connection: ManagedConnection | undefined,
) {
  if (
    connection?.endpoint === GOOGLE_WORKSPACE_ENDPOINT ||
    preset?.provider === "google-workspace"
  ) {
    return advanced && !signInOnly && connection?.connected ? "tools" : "google";
  }
  if (!connection) return "load";
  if (connection.auth === "oauth" && !connection.connected) return "signIn";
  return connection.canManage && !signInOnly ? "tools" : "done";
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
      return item?.auth === "oauth" && !item.connected ? signInPollInterval(openedAt) : false;
    },
  });
  const connection = resourceState(list).data?.connections.find((item) => item.id === connectionId);
  const { connect } = mutations;
  const step = setupStep(props, connection);
  const requestLink = connect.mutate;
  const signInId = step === "signIn" ? connection?.id : undefined;
  const discovery = useQuery({
    ...managedMcpProbeOptions(userId, organizationId, connectionId ?? ""),
    enabled: step === "tools",
  });
  const requested = useRef<string | undefined>(undefined);
  const initialized = useRef<string | undefined>(undefined);
  const initialSetup = !props.connectionId;
  const discovered = step === "tools" ? resourceState(discovery).data : undefined;
  const saveTools = mutations.tools.mutate;
  const { onComplete, onClose } = props;
  const finish = useCallback(() => {
    if (connection) onComplete?.(connection.id);
    onClose();
  }, [connection, onComplete, onClose]);
  const initialize = useCallback(
    (retry: boolean) => {
      if (!initialSetup || !connection || !discovered) return;
      if (!retry && initialized.current === connection.id) return;
      initialized.current = connection.id;
      saveTools(
        {
          connectionId: connection.id,
          revision: discovered.revision,
          tools: discovered.tools,
          confirmExpansion: false,
        },
        { onSuccess: finish },
      );
    },
    [initialSetup, connection, discovered, saveTools, finish],
  );
  useEffect(() => {
    initialize(false);
  }, [initialize]);
  useEffect(() => {
    if (!signInId || requested.current === signInId) return;
    requested.current = signInId;
    requestLink(signInId);
  }, [requestLink, signInId]);

  if (step === "google")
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
    return (
      <ManagedSignIn
        title={`Sign in to ${connection.name}`}
        description="Connect your own account. Other workspace members won’t use your sign-in."
        closeLabel="Cancel"
        error={connect.error ?? list.error}
        url={connect.data?.url}
        openedAt={openedAt}
        setOpenedAt={setOpenedAt}
        retryLabel={connect.error ? "Try again" : "Preparing sign-in…"}
        retryDisabled={connect.isIdle || connect.isPending}
        onRetry={() => requestLink(signInId)}
        onClose={onClose}
      />
    );
  }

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
        onConfirm={() => initialize(true)}
        onClose={props.onClose}
      />
    );
  }

  if (connection && step === "done") {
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
