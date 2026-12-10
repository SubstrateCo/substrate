import { appProviders } from "@/components/test-support";
import type { Conversation } from "@/lib/messaging/conversations";
import { render } from "@testing-library/react";
import { expect, test } from "bun:test";

const { ConversationHeader } = await import("./conversation-header");
const Providers = await appProviders();

const channel: Conversation = {
  id: "c1",
  organizationId: "org",
  kind: "channel",
  subjectEntityId: null,
  name: "launch",
  private: true,
  createdBy: "user",
  createdAt: "2026-12-07T09:00:00.000Z",
  subject: null,
  canPost: true,
  archived: false,
  canArchive: false,
  organizations: [],
  partner: false,
  members: [],
  memberCount: 2,
  joined: true,
  sidebarSectionId: null,
  sidebarSortKey: null,
  sidebarHidden: false,
  canShare: true,
  canManage: false,
  canDelete: false,
};

test("a channel header given the whole conversation puts none of its fields on the icon", () => {
  // The pane passes the conversation as `visibility`. Before, its fields reached the <svg>.
  const { container } = render(
    <Providers>
      <ConversationHeader title="launch" visibility={channel} />
    </Providers>,
  );
  const icons = [...container.querySelectorAll("svg")];
  expect(icons.length).toBeGreaterThan(0);
  // SVG attributes keep their case, so compare in lower case.
  const attributes = icons.flatMap((icon) =>
    icon.getAttributeNames().map((name) => name.toLowerCase()),
  );
  for (const field of [
    "organizationid",
    "createdby",
    "canpost",
    "membercount",
    "joined",
    "partner",
  ])
    expect(attributes).not.toContain(field);
});
