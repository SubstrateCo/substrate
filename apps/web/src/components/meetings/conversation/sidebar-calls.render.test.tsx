import type { ConversationCallSummary } from "@substrate/contracts/meetings";

import { appProviders } from "@/components/test-support";
import { act, render, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const alice = { actorId: "alice", name: "Alice", image: null };
const bob = { actorId: "bob", name: "Bob", image: null };
const carol = { actorId: "carol", name: "Carol", image: null };
const data: ConversationCallSummary[] = [
  {
    conversationId: "channel",
    participantCount: 5,
    participants: [alice, bob, carol],
  },
];
let reads = 0;
await mock.module("@/api/meetings/requests", () => ({
  getCallSummaries: async () => {
    reads++;
    return data;
  },
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "viewer" }),
}));
const { SidebarCalls, SidebarCallPreview, ConversationCallPreview } =
  await import("./sidebar-calls");
const Providers = await appProviders();

test("forty sidebar rows share one call read and do not mark unrelated conversations", async () => {
  let view: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <Providers>
        <SidebarCalls>
          <SidebarCallPreview conversationId="channel" />
          {Array.from({ length: 39 }, (_, i) => (
            <SidebarCallPreview key={i} conversationId={`dm-${i}`} />
          ))}
        </SidebarCalls>
      </Providers>,
    );
  });
  try {
    await within(view!.container).findByRole("img");
    expect(reads).toBe(1);
    expect(within(view!.container).getAllByRole("img")).toHaveLength(1);
    expect(within(view!.container).getByRole("img").getAttribute("aria-label")).toBe(
      "Call running · Alice, Bob, Carol and 2 others",
    );
  } finally {
    view!.unmount();
  }
});

test.each([3, 4, 8])(
  "a %s-person call shows at most three avatars and the remaining count",
  (total) => {
    const view = render(
      <Providers>
        <ConversationCallPreview summary={{ ...data[0]!, participantCount: total }} />
      </Providers>,
    );
    try {
      // Avatar slots are decorative; their fallback initials still identify the selected people.
      expect(within(view.container).getByText("AL")).toBeDefined();
      expect(within(view.container).getByText("BO")).toBeDefined();
      expect(within(view.container).getByText("CA")).toBeDefined();
      expect(within(view.container).queryByText(`+${total - 3}`) !== null).toBe(total > 3);
    } finally {
      view.unmount();
    }
  },
);
