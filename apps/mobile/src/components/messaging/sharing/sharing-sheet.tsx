import type { SharingConfirmation } from "@substrate/contracts/messaging/sharing";

import { useState } from "react";
import { View } from "react-native";

import { PanelSheet } from "../shared/panel-sheet";
import { SharingDetailsView } from "./sharing-details-view";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import {
  useConnections,
  useSharingAction,
  useSharingDetails,
} from "@/features/messaging/queries/conversations/use-sharing";
import { isAccessError } from "@/features/records/format";
import { SelectField, SwitchField } from "@/features/records/ui/fields";
import { ConfirmSheet } from "@/features/records/ui/sheet";
import { ErrorState, LoadingRows, MutationError } from "@/features/records/ui/states";

const confirmCopy = {
  disconnect: {
    title: (name: string) => `Disconnect ${name}?`,
    description:
      "Everyone from this organization loses access to this channel. Earlier messages and the organization connection stay.",
    confirm: "Remove access",
  },
  remove: {
    title: (name: string) => `Remove ${name}?`,
    description:
      "They lose access to messages, search, and agent sources here. Their earlier messages stay.",
    confirm: "Remove access",
  },
};

export function SharingSheet({
  organizationId,
  conversationId,
  name,
  onClose,
}: {
  organizationId: string;
  conversationId: string;
  name: string;
  onClose: () => void;
}) {
  const details = useSharingDetails(organizationId, conversationId);
  const action = useSharingAction(organizationId, conversationId);
  const connections = useConnections(organizationId);
  const [partnerId, setPartnerId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [confirmation, setConfirmation] = useState<SharingConfirmation>();
  const [notice, setNotice] = useState<string>();
  const blocked = isAccessError(details.error);
  const data = blocked ? undefined : details.data;
  const partners = (connections.data?.connections ?? []).filter(
    (connection) =>
      connection.approval === "active" &&
      !connection.disconnectedAt &&
      !data?.connections.some(
        (shared) =>
          shared.organizationId === connection.partnerOrganizationId && !shared.disconnectedAt,
      ),
  );

  const invite = () => {
    setNotice(undefined);
    if (!partners.some((partner) => partner.partnerOrganizationId === partnerId) || !confirmed)
      return;
    action.mutate(
      { kind: "share", partnerOrganizationId: partnerId },
      {
        onSuccess: () => {
          setNotice("Channel shared.");
          setPartnerId("");
          setConfirmed(false);
        },
      },
    );
  };

  return (
    <PanelSheet title={`External collaboration for ${name}`} onClose={onClose}>
      <Text className="text-sm text-muted-foreground">
        Work with people from other organizations. They see this conversation only, never your
        workspace or its private records.
      </Text>
      {details.isPending ? <LoadingRows rows={2} label="Loading sharing" /> : null}
      {details.error && !data ? (
        <ErrorState
          error={details.error}
          noun="sharing"
          onRetry={blocked ? undefined : () => void details.refetch()}
        />
      ) : null}
      {data ? (
        <>
          {data.host ? (
            <View className="gap-3">
              <SelectField
                label="Organization"
                value={partnerId}
                onChange={setPartnerId}
                choices={partners.map((partner) => ({
                  value: partner.partnerOrganizationId,
                  label: partner.name,
                }))}
                disabled={action.isPending || connections.isPending || !!connections.error}
                description="Share with a connected organization. Its members can join right away."
              />
              {connections.error ? (
                <ErrorState
                  error={connections.error}
                  noun="connections"
                  onRetry={() => void connections.refetch()}
                />
              ) : null}
              {!connections.isPending && !connections.error && !partners.length ? (
                <Text className="text-sm text-muted-foreground">
                  No connected organizations are available. Manage organization connections in
                  desktop Settings.
                </Text>
              ) : null}
              <SwitchField
                label="I understand members of this organization can read all earlier messages"
                checked={confirmed}
                onChange={setConfirmed}
              />
              {action.variables?.kind === "share" ? <MutationError error={action.error} /> : null}
              {notice ? (
                <Text className="text-sm" accessibilityRole="alert">
                  {notice}
                </Text>
              ) : null}
              <Button
                disabled={action.isPending || !confirmed || !partnerId || !!connections.error}
                onPress={invite}
              >
                <Text>
                  {action.isPending && action.variables.kind === "share"
                    ? "Sharing."
                    : "Share channel"}
                </Text>
              </Button>
            </View>
          ) : null}
          {details.error ? (
            <ErrorState
              compact
              error={details.error}
              noun="the latest sharing"
              onRetry={() => void details.refetch()}
            />
          ) : null}
          <SharingDetailsView
            details={data}
            pending={action.isPending}
            onDisconnect={(id, orgName) =>
              setConfirmation({ kind: "disconnect", id, name: orgName })
            }
            onRemove={(id, person) => setConfirmation({ kind: "remove", id, name: person })}
          />
        </>
      ) : null}
      {confirmation ? (
        <ConfirmSheet
          title={confirmCopy[confirmation.kind].title(confirmation.name)}
          description={confirmCopy[confirmation.kind].description}
          confirmLabel={confirmCopy[confirmation.kind].confirm}
          destructive
          pending={action.isPending}
          error={action.variables?.kind === confirmation.kind ? action.error : null}
          onCancel={() => setConfirmation(undefined)}
          onConfirm={() =>
            action.mutate(
              { kind: confirmation.kind, id: confirmation.id },
              { onSuccess: () => setConfirmation(undefined) },
            )
          }
        />
      ) : null}
    </PanelSheet>
  );
}
