import { appProviders } from "@/components/test-support";
import { render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { Hand } from "lucide-react";

const { WorkList } = await import("./work-list");
const Providers = await appProviders();

test("a row names who it is from with their kind, and its place truncates with the full text kept", () => {
  const view = render(
    <Providers>
      <WorkList
        groups={[
          {
            label: "Approvals",
            listLabel: "Approvals",
            icon: Hand,
            rows: [
              {
                id: "row",
                subject: "Delete 1 task",
                byline: { name: "Release helper", tag: <span>Agent</span> },
                context: "No conversation",
                createdAt: "2026-11-08T10:00:00Z",
                selected: false,
                status: { tone: "attention", label: "Approval needed" },
              },
            ],
          },
        ]}
        loading={false}
        error={null}
        onRetry={() => {}}
        onSelect={() => {}}
        empty={null}
      />
    </Providers>,
  );
  const row = view.getByRole("list", { name: "Approvals" });
  expect(view.getByText("Release helper").getAttribute("title")).toBe("Release helper");
  expect(row.textContent).toContain("Agent");
  const place = view.getByText("No conversation");
  expect(place.getAttribute("title")).toBe("No conversation");
  expect(place.className).toContain("truncate");
  view.unmount();
});
