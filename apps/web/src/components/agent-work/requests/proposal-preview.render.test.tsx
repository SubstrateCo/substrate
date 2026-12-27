import { ProposalPreview } from "./proposal-preview";
import { appProviders } from "@/components/test-support";
import { proposalTarget, type ProposalLookups } from "@/lib/agent-work/requests/proposal-target";
import { render, within } from "@testing-library/react";
import { expect, test } from "bun:test";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const lookups: ProposalLookups = {
  organizationId: "org",
  label: () => null,
  project: () => null,
};
const { Providers } = await appProviders();

test("a share batch shows each grant and revocation with hidden target placeholders", () => {
  const target = proposalTarget(
    {
      tool: "share_record",
      input: {
        shares: [
          { recordId: id(1), actorId: id(2), level: "edit" },
          { recordId: id(3), actorId: id(4), level: null },
        ],
      },
    },
    lookups,
  );
  const view = render(
    <Providers>
      <ProposalPreview target={target} />
    </Providers>,
  );
  const screen = within(view.container);
  expect(screen.getByText("Share a record")).toBeDefined();
  expect(screen.getByText("Remove access to a record")).toBeDefined();
  expect(screen.getAllByText("A record you can't open")).toHaveLength(2);
  expect(screen.getAllByText("Someone you can't see")).toHaveLength(2);
  view.unmount();
});

test("attachment batches explain expanded access but hide locators for inaccessible records", () => {
  const target = proposalTarget(
    {
      tool: "attach_file",
      input: {
        attachments: [
          { recordId: id(1), file: { type: "uploaded_file", fileId: id(2) } },
          {
            recordId: id(3),
            file: { type: "message_attachment", messageId: id(4), attachmentId: id(5) },
          },
        ],
      },
    },
    lookups,
  );
  const view = render(
    <Providers>
      <ProposalPreview target={target} />
    </Providers>,
  );
  const screen = within(view.container);
  expect(screen.getAllByText("Attach a file")).toHaveLength(2);
  expect(screen.getByText("A message you can't open")).toBeDefined();
  expect(
    screen.getAllByText(
      "Everyone who can open the destination record can open this file. Source access is not required.",
    ),
  ).toHaveLength(2);
  expect(screen.queryByText(id(2))).toBeNull();
  expect(screen.queryByText(id(5))).toBeNull();
  view.unmount();
});
