import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { ManagedConnectionEditor } from "./managed-connection-editor";
import { ManagedToolsDialog } from "./managed-tools-dialog";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { Button } from "@/components/ui/button";
import { TextLink } from "@/components/ui/text-link";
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
  onClose,
  onComplete,
}: {
  tier: "workspace" | "personal";
  preset?: ManagedMcpPreset;
  connectionId?: string;
  onClose: () => void;
  onComplete?: (connectionId: string) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const [connectionId, setConnectionId] = useState(initialConnectionId);
  const mutations = useManagedMcpMutations(userId, organizationId);
  const list = useQuery({
    ...managedMcpOptions(userId, organizationId),
    enabled: !!connectionId,
    refetchInterval: (query) => {
      const connection = query.state.data?.connections.find((item) => item.id === connectionId);
      return mutations.connect.data && connection?.auth === "oauth" && !connection.connected
        ? 2000
        : false;
    },
  });
  const connection = list.data?.connections.find((item) => item.id === connectionId);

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

  if (!connection)
    return (
      <FormDialog
        title="Connection setup"
        saveLabel="Continue"
        pending={false}
        disabled
        onClose={onClose}
        onSubmit={() => {}}
      >
        {list.isPending || list.isFetching ? (
          <p role="status" className="text-sm text-muted-foreground">
            Loading connection…
          </p>
        ) : (
          <ErrorState
            variant="compact"
            title="Couldn't load this connection"
            onRetry={() => void list.refetch()}
          />
        )}
      </FormDialog>
    );

  if (connection.auth === "oauth" && !connection.connected)
    return (
      <FormDialog
        title={`Sign in to ${connection.name}`}
        saveLabel={mutations.connect.data ? "Check sign-in" : "Sign in"}
        pending={mutations.connect.isPending}
        error={mutations.connect.error ?? list.error}
        onClose={onClose}
        onSubmit={() => {
          if (mutations.connect.data) void list.refetch();
          else mutations.connect.mutate(connection.id);
        }}
      >
        {mutations.connect.data ? (
          <Button asChild variant="outline" className="mt-1">
            <TextLink variant="quiet" href={mutations.connect.data.url}>
              Continue in your browser
            </TextLink>
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">
            Sign in to discover the available read tools.
          </p>
        )}
      </FormDialog>
    );

  if (!connection.canManage)
    return (
      <FormDialog
        title={connection.name}
        saveLabel="Done"
        pending={false}
        onClose={onClose}
        onSubmit={() => {
          onComplete?.(connection.id);
          onClose();
        }}
      >
        <p className="text-sm text-muted-foreground">
          Your account is connected. A connection manager chooses the allowed tools.
        </p>
      </FormDialog>
    );

  return (
    <ManagedToolSelection
      connection={connection}
      onClose={onClose}
      onComplete={() => {
        onComplete?.(connection.id);
        onClose();
      }}
    />
  );
}

function ManagedToolSelection({
  connection,
  onClose,
  onComplete,
}: {
  connection: ManagedConnection;
  onClose: () => void;
  onComplete: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const discovery = useQuery(managedMcpProbeOptions(userId, organizationId, connection.id));
  const mutations = useManagedMcpMutations(userId, organizationId);

  if (discovery.isFetching || !discovery.data)
    return (
      <FormDialog
        title={`Read tools on ${connection.name}`}
        saveLabel="Save"
        pending={false}
        disabled
        onClose={onClose}
        onSubmit={() => {}}
      >
        {discovery.isFetching ? (
          <p role="status" className="text-sm text-muted-foreground">
            Discovering read tools…
          </p>
        ) : (
          <ErrorState
            variant="compact"
            title="Couldn't discover tools"
            description={
              discovery.error
                ? actionErrorMessage(discovery.error, "Check the connection and try again.")
                : "Check the connection and try again."
            }
            onRetry={() => void discovery.refetch()}
          />
        )}
      </FormDialog>
    );

  return (
    <ManagedToolsDialog
      key={discovery.dataUpdatedAt}
      connection={connection}
      tools={discovery.data.tools}
      descriptions={discovery.data.descriptions}
      revision={discovery.data.revision}
      hasAssignedAgents={discovery.data.hasAssignedAgents}
      pending={mutations.tools.isPending}
      error={mutations.tools.error}
      onClose={onClose}
      onDiscover={() => {
        mutations.tools.reset();
        void discovery.refetch();
      }}
      onSave={(input) =>
        mutations.tools.mutate({ connectionId: connection.id, ...input }, { onSuccess: onComplete })
      }
    />
  );
}
