import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { View } from "react-native";

import { InteractionFeed } from "../interaction-feed";
import { RelationshipMap, type InteractionConnection } from "./relationship-map";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Text } from "@/components/ui/text";
import { WorkspaceScreen } from "@/components/workspace/screen";
import { recordQueries, useRecordScope } from "@/features/records/queries";
import { ErrorState, LoadingRows } from "@/features/records/ui/states";
import { useWorkspace } from "@/features/workspace/context";
import { appHref, asHref, interactionProfileHref } from "@/features/workspace/routes";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { firstParam, recordTargetFor } from "@/lib/navigation";
import { router, useLocalSearchParams } from "expo-router";
import { ArrowLeft, ArrowUpRight, List, Network } from "lucide-react-native";

const tabs = [
  { value: "activity", label: "Activity record", icon: List },
  { value: "map", label: "Relationship map", icon: Network },
] as const;
type Tab = (typeof tabs)[number]["value"];

/** The pushed screen for `/interactions/profile/[type]/[id]`. */
export function InteractionProfileRoute() {
  const params = useLocalSearchParams<{ type?: string; id?: string; tab?: string }>();
  const id = firstParam(params.id);
  const type = firstParam(params.type) === "company" ? "company" : "person";
  return (
    <WorkspaceScreen testID="interaction-profile">
      {id ? (
        <InteractionProfile
          key={id}
          entityId={id}
          type={type}
          initialTab={firstParam(params.tab) === "map" ? "map" : "activity"}
        />
      ) : null}
    </WorkspaceScreen>
  );
}

/**
 * A contact's or company's interaction profile, as the web: its name, Open contact or Open
 * company, and the Activity record and Relationship map tabs.
 */
function InteractionProfile({
  entityId,
  type,
  initialTab,
}: {
  entityId: string;
  type: "person" | "company";
  initialTab: Tab;
}) {
  const { organizationId } = useWorkspace();
  const scope = useRecordScope(organizationId);
  const navigation = useWorkspaceNavigation();
  const [tab, setTab] = useState<Tab>(initialTab);
  const profile = useQuery(recordQueries.interactionProfile(scope, entityId, type));
  const person = type === "person";
  const back = (
    <Button
      variant="ghost"
      size="icon"
      accessibilityLabel={person ? "Back to people" : "Back to companies"}
      onPress={() => navigation.back()}
    >
      <Icon as={ArrowLeft} className="size-5 text-foreground" />
    </Button>
  );
  if (profile.error)
    return (
      <View className="flex-1">
        <View className="h-12 flex-row items-center">{back}</View>
        <ErrorState
          error={profile.error}
          noun="this profile"
          onRetry={() => void profile.refetch()}
        />
      </View>
    );
  if (!profile.data)
    return (
      <View className="flex-1">
        <View className="h-12 flex-row items-center">{back}</View>
        <LoadingRows label="Loading interaction profile" />
      </View>
    );
  const open = (connection: InteractionConnection) => {
    if (connection.entityType === "contact" || connection.entityType === "company")
      router.push(
        asHref(
          interactionProfileHref(
            connection.entityType === "contact" ? "person" : "company",
            connection.entityId,
          ),
        ),
      );
    else if (connection.entityType === "calendar_event")
      router.push(asHref(appHref("calendar", { eventId: connection.entityId })));
    else navigation.openRecord(recordTargetFor(connection.entityType, connection.entityId));
  };
  return (
    <View className="flex-1">
      <View className="h-12 flex-row items-center gap-1 pr-2">
        {back}
        <Text
          numberOfLines={1}
          accessibilityRole="header"
          className="min-w-0 flex-1 text-sm font-medium"
        >
          {profile.data.title}
        </Text>
        <Button
          variant="outline"
          size="sm"
          onPress={() =>
            navigation.openRecord({ kind: person ? "contact" : "company", id: entityId })
          }
        >
          <Text>{person ? "Open contact" : "Open company"}</Text>
          <Icon as={ArrowUpRight} className="size-4 text-foreground" />
        </Button>
      </View>
      <SegmentedControl
        variant="line"
        accessibilityLabel="Profile sections"
        value={tab}
        options={tabs}
        onValueChange={setTab}
      />
      {tab === "activity" ? (
        <InteractionFeed
          scope={scope}
          onOpenRecord={navigation.openRecord}
          subject={person ? { contactEntityId: entityId } : { companyEntityId: entityId }}
        />
      ) : (
        <RelationshipMap
          title={profile.data.title}
          type={type}
          connections={profile.data.connections}
          onOpen={open}
        />
      )}
    </View>
  );
}
