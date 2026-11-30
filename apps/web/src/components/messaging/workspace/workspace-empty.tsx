import type { StartableConversationKind } from "@substrate/contracts/messaging/input";

import { useWorkspaceSearch } from "@/components/context/search/workspace-search-request";
import { ContentNotice } from "@/components/feedback/content-notice";
import { Button } from "@/components/ui/button";
import { MessageCircle } from "lucide-react";

export function WorkspaceEmpty({
  onCreate,
}: {
  onCreate: (kind: StartableConversationKind) => void;
}) {
  const { openSearch } = useWorkspaceSearch();
  return (
    <ContentNotice
      icon={MessageCircle}
      title="Your conversations start here"
      description="Create a channel for your team, join an existing one, or message someone directly."
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => onCreate("channel")}>New channel</Button>
          <Button variant="outline" onClick={() => openSearch("channel")}>
            Browse channels
          </Button>
        </div>
      }
    />
  );
}
