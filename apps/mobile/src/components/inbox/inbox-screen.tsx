import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { View } from "react-native";

import { InboxAssigned } from "./inbox-assigned";
import { InboxFocus } from "./inbox-focus";
import { InboxUpdates, UpdateFilters } from "./inbox-updates";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Text } from "@/components/ui/text";
import { WorkspaceScreen } from "@/components/workspace/screen";
import { useFocus } from "@/features/inbox/focus";
import type { InboxLink } from "@/features/inbox/links";
import type { NotificationGroup } from "@/features/inbox/requests";
import { useToday } from "@/features/inbox/today";
import { useShownGroups, useUpdateReads, useUpdatesFeed } from "@/features/inbox/updates";
import { useWorkspace } from "@/features/workspace/context";
import { appHref, asHref } from "@/features/workspace/routes";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { attentionOptions } from "@/queries/workspace/options";
import { router, useIsFocused } from "expo-router";

type Section = "focus" | "updates" | "assigned";

/** Focus, Updates and Assigned, as the web Inbox shows them on a phone. */
export function InboxScreen() {
  const { userId, organizationId } = useWorkspace();
  const scope = { userId, organizationId };
  const navigation = useWorkspaceNavigation();
  const [section, setSection] = useState<Section>("focus");
  const focus = useFocus(scope);
  // The feed reads while it shows: on the Updates tab, with the Inbox in front.
  const focused = useIsFocused();
  const feed = useUpdatesFeed(scope, section === "updates" && focused);
  const reads = useUpdateReads(scope);
  const shown = useShownGroups(scope);
  const messages = [...shown(focus.updates).values()];
  const attention = useQuery(attentionOptions(scope));
  // The tab counts what the Inbox dot and the icon badge count for this workspace.
  const count =
    attention.data?.organizations.find((row) => row.organizationId === organizationId)?.count ?? 0;
  const today = useToday();
  const open = (group: NotificationGroup, link: InboxLink) => {
    reads.open(group);
    if (link.kind === "conversation")
      navigation.openConversation(link.conversationId, link.messageId);
    else if (link.kind === "record") navigation.openRecord(link.target);
  };
  const allTasks = () => router.push(asHref(appHref("tasks")));
  return (
    <WorkspaceScreen testID="inbox-screen">
      <View className="h-12 flex-row items-center gap-4 border-b border-border pl-4">
        <Text className="text-sm font-medium" accessibilityRole="header">
          Inbox
        </Text>
        <SegmentedControl<Section>
          variant="line"
          accessibilityLabel="Inbox views"
          value={section}
          onValueChange={setSection}
          className="h-12 flex-1 border-b-0 px-0"
          options={[
            { value: "focus", label: "Focus", count },
            {
              value: "updates",
              label: "Updates",
              dot: feed.hasUnread ? "Unread updates" : undefined,
            },
            { value: "assigned", label: "Assigned" },
          ]}
        />
      </View>
      {section === "updates" ? <UpdateFilters feed={feed} reads={reads} /> : null}
      {section === "focus" ? (
        <InboxFocus
          scope={scope}
          focus={focus}
          messages={messages}
          reads={reads}
          today={today}
          onSelect={(id) => router.push(asHref(`/inbox/focus/${encodeURIComponent(id)}`))}
          onOpenMessage={open}
          onAllTasks={allTasks}
        />
      ) : null}
      {section === "updates" ? (
        <InboxUpdates scope={scope} feed={feed} reads={reads} onOpen={open} />
      ) : null}
      {section === "assigned" ? (
        <InboxAssigned
          scope={scope}
          today={today}
          onOpenRecord={navigation.openRecord}
          onAllTasks={allTasks}
          onAllDeals={() => router.push(asHref(appHref("crm", { section: "deals" })))}
        />
      ) : null}
    </WorkspaceScreen>
  );
}
