import { requiredAppsForEntityType } from "@substrate/contracts/apps";
import {
  personSearchMatches,
  type PersonSearchMatch,
} from "@substrate/contracts/context/search-items";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useInfiniteQuery } from "@tanstack/react-query";

import { useEffect, useRef, useState } from "react";
import { ScrollView, View, type TextInput } from "react-native";

import { SearchKindTabs } from "./search-kind-tabs";
import {
  ChannelResultRow,
  PersonResultRow,
  SearchResultRow,
  SearchResultsLoading,
} from "./search-rows";
import { KeyboardAvoidingView, keyboardDismissProps } from "@/components/messaging/shared/keyboard";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { useCreateConversation } from "@/features/messaging/queries/conversations/use-conversation-management";
import {
  useOwnAgents,
  useWorkspacePeople,
} from "@/features/messaging/queries/conversations/use-conversations";
import { ErrorState } from "@/features/records/ui/states";
import {
  searchKinds,
  searchPagesOptions,
  searchResults,
  useJoinSearchChannel,
  useSettledSearch,
  type SearchDestination,
  type SearchKind,
} from "@/features/search/workspace-search";
import type { Workspace } from "@/features/workspace/context";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import { captureToast } from "@/lib/toast";
import { Search } from "lucide-react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

function GroupHeading({ label }: { label: string }) {
  return (
    <Text role="heading" className="px-2 pb-1 pt-3 text-xs font-medium text-muted-foreground">
      {label}
    </Text>
  );
}

/**
 * Search the workspace, as the web `WorkspaceSearch` on phones: tabs for All, Tasks, Projects,
 * Messages and Channels; people and agents who match start a direct message; channels can be
 * joined in place; results of apps that are off never show. The keyboard opens on entry and a
 * drag on the results puts it away.
 */
export function WorkspaceSearch({
  workspace,
  onOpen,
  onClose,
}: {
  workspace: Workspace;
  onOpen: (destination: SearchDestination) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const apps = useWorkspaceApps(workspace);
  const people = useWorkspacePeople(workspace.organizationId);
  const agents = useOwnAgents(workspace.organizationId);
  const directMessage = useCreateConversation(workspace.organizationId);
  const [query, setQuery] = useState("");
  const input = useRef<TextInput>(null);
  // Android drops `autoFocus` while the modal slides in; focus once it has arrived.
  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus(), 350);
    return () => clearTimeout(timer);
  }, []);
  const kinds = searchKinds(apps.enabled("tasks"));
  const [selectedKind, setKind] = useState<SearchKind>("all");
  const kind = kinds.includes(selectedKind) ? selectedKind : "all";
  const search = useSettledSearch(query, kind);
  const join = useJoinSearchChannel(workspace, search);
  const results = useInfiniteQuery({
    ...searchPagesOptions(workspace, search),
    enabled: !!apps.enabledApps && !search.pending,
  });
  const entityEnabled = (type: Parameters<typeof requiredAppsForEntityType>[0]) =>
    requiredAppsForEntityType(type).every(apps.enabled);
  const items = search.pending
    ? []
    : searchResults(results.data?.pages.flat() ?? [], { entityEnabled });
  const matches = personSearchMatches(
    query,
    people.data ?? [],
    (agents.data ?? []).filter((agent) => agent.enabled),
  );
  const loading = search.pending || results.isPending;
  const error = search.pending ? null : results.error;
  const hasMore = !search.pending && results.hasNextPage;
  const trimmed = query.trim();
  const browsing = kind === "channel" && !trimmed;
  let heading = trimmed ? "Results" : "Jump to";
  if (browsing) heading = "Browse channels";
  let emptyTitle = trimmed ? `No results for "${trimmed}"` : "Nothing here yet";
  if (browsing) emptyTitle = "No channels yet";

  const opening = directMessage.isPending ? directMessage.variables : undefined;
  const pendingId = opening
    ? matches.find((match) =>
        match.kind === "agent"
          ? opening.agentIds?.[0] === match.agent.id
          : opening.emails?.[0] === match.person.email,
      )?.item.id
    : undefined;
  const openDirectMessage = (match: PersonSearchMatch) => {
    if (directMessage.isPending) return;
    const feedback = captureToast();
    directMessage.mutate(
      match.kind === "agent"
        ? { kind: "agent_dm", agentIds: [match.agent.id] }
        : { kind: "dm", emails: [match.person.email] },
      {
        onSuccess: ({ id }) => onOpen({ kind: "conversation", conversationId: id }),
        onError: (failure) =>
          feedback.error(
            actionErrorMessage(failure, "We couldn’t open this conversation. Try again."),
          ),
      },
    );
  };
  const retry = () => {
    if (!search.pending)
      void (results.isFetchNextPageError ? results.fetchNextPage() : results.refetch());
  };
  const peopleResults =
    kind === "all" && matches.length > 0 ? (
      <View>
        <GroupHeading label="People" />
        {matches.map((match) => (
          <PersonResultRow
            key={match.item.id}
            match={match}
            pending={pendingId === match.item.id}
            disabled={!!pendingId}
            onPress={() => openDirectMessage(match)}
          />
        ))}
      </View>
    ) : null;
  const errorState = <ErrorState compact error={error} noun="search results" onRetry={retry} />;

  let list;
  if (loading && items.length === 0 && !error)
    list = (
      <>
        {peopleResults}
        <GroupHeading label={heading} />
        <SearchResultsLoading browsing={browsing} />
      </>
    );
  else if (items.length === 0)
    list = (
      <>
        {peopleResults}
        {!peopleResults || error ? (
          <View className="h-36 justify-center px-3">
            {error ? (
              errorState
            ) : (
              <View className="gap-1">
                <Text className="text-center text-sm font-medium">{emptyTitle}</Text>
                {!browsing && trimmed ? (
                  <Text className="text-center text-sm text-muted-foreground">
                    {kind === "all"
                      ? "Check the spelling or try fewer words."
                      : "Try All to search every type."}
                  </Text>
                ) : null}
              </View>
            )}
          </View>
        ) : null}
      </>
    );
  else
    list = (
      <>
        {error ? errorState : null}
        {peopleResults}
        <GroupHeading label={heading} />
        {items.map((item) =>
          item.kind === "channel" ? (
            <ChannelResultRow
              key={item.id}
              item={item}
              joining={join.isPending && join.variables === item.id}
              onPress={() => onOpen(item.link)}
              onJoin={() => {
                const feedback = captureToast();
                join.mutate(item.id, {
                  onError: (failure) =>
                    feedback.error(
                      actionErrorMessage(
                        failure,
                        "We couldn’t join the channel. Please try again.",
                      ),
                    ),
                });
              }}
            />
          ) : (
            <SearchResultRow
              key={item.id}
              item={item}
              query={trimmed}
              onPress={() => onOpen(item.link)}
            />
          ),
        )}
        {hasMore ? (
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 self-center"
            disabled={results.isFetchingNextPage}
            accessibilityState={{ busy: results.isFetchingNextPage }}
            onPress={() => {
              if (!results.isFetching) void results.fetchNextPage();
            }}
          >
            <Text>Show more</Text>
          </Button>
        ) : null}
      </>
    );

  return (
    <KeyboardAvoidingView className="flex-1 bg-popover" style={{ paddingTop: insets.top }}>
      <View className="flex-row items-center gap-2 border-b border-border px-4 py-1.5">
        <Icon as={Search} className="size-4 text-muted-foreground" />
        <Input
          ref={input}
          value={query}
          onChangeText={setQuery}
          placeholder="Search workspace"
          accessibilityLabel="Search workspace"
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          className="h-11 flex-1 border-0 bg-transparent px-0 dark:bg-transparent"
        />
      </View>
      <View className="border-b border-border">
        <SearchKindTabs kinds={kinds} value={kind} onChange={setKind} />
      </View>
      <ScrollView
        {...keyboardDismissProps}
        className="flex-1"
        contentContainerClassName="px-2 pb-4"
        accessibilityLabel="Search results"
      >
        {list}
      </ScrollView>
      <View
        className="flex-row items-center gap-4 border-t border-border py-1 pl-4 pr-2"
        style={{ paddingBottom: keyboardVisible ? 4 : Math.max(insets.bottom, 4) }}
      >
        <Text className="flex-1 text-xs text-muted-foreground" numberOfLines={1}>
          {loading
            ? "Searching."
            : `${items.length}${hasMore ? "+" : ""} ${items.length === 1 && !hasMore ? "result" : "results"}`}
        </Text>
        <Button variant="ghost" className="min-h-12 px-3" onPress={onClose}>
          <Text>Close</Text>
        </Button>
      </View>
    </KeyboardAvoidingView>
  );
}
