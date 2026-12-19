import { appProviders } from "@/components/test-support";
import { render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { Hand } from "lucide-react";

const { WorkList } = await import("./work-list");
const Providers = await appProviders();

test("a row names who it is from with their kind; its place wraps and truncates before the name", () => {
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
  const name = view.getByText("Release helper");
  const place = view.getByText("No conversation");
  expect(place.getAttribute("title")).toBe("No conversation");
  expect(place.className).toContain("truncate");
  // The place is not in the name's group, so a narrow row moves it to its own line and keeps
  // the name and its tag together.
  const byline = name.closest("[data-slot=byline]");
  expect(byline?.textContent).toBe("Release helperAgent");
  expect(byline?.contains(place)).toBe(false);
  expect(name.className).not.toContain("max-w-1/2");
  view.unmount();
});
