import { useInfiniteQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useState } from "react";

import { personSearchMatches, type PersonSearchMatch } from "./results/person-search-matches";
import { PersonSearchResults } from "./results/person-search-result";
import { searchResultItems } from "./results/search-result-items";
import {
  WorkspaceSearch as WorkspaceSearchView,
  type SearchKind,
} from "@/components/context/search/workspace-search-view";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { useDirectMessageTargets } from "@/components/messaging/workspace/use-direct-message-targets";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { messageLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { searchPagesOptions, useJoinSearchConversation } from "@/queries/context/search";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { toast } from "sonner";

export function WorkspaceSearch({
  organizationId,
  userId,
  initialKind = "all",
  query,
  onClose,
}: {
  organizationId: string;
  userId: string;
  initialKind?: SearchKind;
  query: string;
  onClose: () => void;
}) {
  const apps = useOrganizationApps();
  const targets = useDirectMessageTargets(organizationId, userId);
  const directMessage = useDirectMessage(organizationId);
  const navigate = useNavigate();
  const people = personSearchMatches(query, targets.people, targets.agents);
  const openDirectMessage = (match: PersonSearchMatch) => {
    if (directMessage.isPending) return;
    directMessage.mutate(
      match.kind === "agent" ? { agentIds: [match.agent.id] } : { emails: [match.person.email] },
      {
        onSuccess: ({ id }) => {
          onClose();
          void navigate(messageLink(organizationId, id));
        },
        onError: (error) =>
          toast.error(actionErrorMessage(error, "We couldn’t open this conversation. Try again.")),
      },
    );
  };
  const opening = directMessage.isPending ? directMessage.variables : undefined;
  const pendingId = opening
    ? people.find((match) =>
        match.kind === "agent"
          ? opening.agentIds?.[0] === match.agent.id
          : opening.emails?.[0] === match.person.email,
      )?.item.id
    : undefined;
  const kinds: SearchKind[] = apps.enabled("tasks")
    ? ["all", "task", "project", "message", "channel"]
    : ["all", "message", "channel"];
  const [selectedKind, setKind] = useState<SearchKind>(initialKind);
  const kind = kinds.includes(selectedKind) ? selectedKind : "all";
  const search = useSearchDebounce(query, JSON.stringify([organizationId, kind]));
  const join = useJoinSearchConversation({ organizationId, query: search.query, kind });
  const pages = searchPagesOptions({ organizationId, query: search.query, kind });
  const results = useInfiniteQuery({ ...pages, enabled: apps.ready && !search.pending });
  return (
    <WorkspaceSearchView
      query={query}
      onClose={onClose}
      people={
        people.length > 0 && (
          <PersonSearchResults
            people={people.map((match) => match.item)}
            pendingId={pendingId}
            onSelect={(item) => {
              const match = people.find((candidate) => candidate.item.id === item.id);
              if (match) openDirectMessage(match);
            }}
          />
        )
      }
      kind={kind}
      kinds={kinds}
      results={searchResultItems(
        search.pending ? [] : (resourceState(results).data?.pages.flat() ?? []),
        organizationId,
        apps,
      )}
      loading={search.pending || results.isPending}
      error={search.pending ? null : results.error}
      hasMore={!search.pending && results.hasNextPage}
      loadingMore={results.isFetchingNextPage}
      onKindChange={setKind}
      joiningId={join.isPending ? join.variables : undefined}
      onJoin={(conversationId) =>
        join.mutate(conversationId, {
          onError: (error) =>
            toast.error(
              actionErrorMessage(error, "We couldn’t join the channel. Please try again."),
            ),
        })
      }
      onMore={() => {
        if (!search.pending && !results.isFetching) void results.fetchNextPage();
      }}
      onRetry={() => {
        if (!search.pending)
          void (results.isFetchNextPageError ? results.fetchNextPage() : results.refetch());
      }}
    />
  );
}
