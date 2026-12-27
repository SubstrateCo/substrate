import { useQuery } from "@tanstack/react-query";

import type { SkillCatalogView } from "./catalog-skills";
import { appProviders } from "@/components/test-support";
import { skillPackagesOptions, type skillPackageController } from "@/queries/agents/skill-catalog";
import { expect, mock, test } from "bun:test";

const { act, fireEvent, render, waitFor } = await import("@testing-library/react");
const { CatalogSkills } = await import("./catalog-skills");
test("catalog installation stays pending across Back and views and retains its failure", async () => {
  const result = Promise.withResolvers<void>();
  const install = mock(() => result.promise);
  const controller: NonNullable<ReturnType<typeof skillPackageController>> = {
    scan: async () => ({
      skills: [],
      updates: { frequency: "daily", lastAttemptAt: null, lastSuccessAt: null, error: null },
    }),
    preview: async (source) => ({
      source,
      skills: [{ name: "design", description: "Design" }],
    }),
    install,
    remove: async () => {},
    update: async () => {},
    frequency: async () => {},
  };
  const Providers = await appProviders({ scope: { userId: "user", organizationId: "org" } });
  function Page({ tab }: { tab: SkillCatalogView }) {
    const packages = useQuery(skillPackagesOptions("user", "org", "agent", "codex", controller));
    return (
      <CatalogSkills
        agentId="agent"
        harness="codex"
        controller={controller}
        available
        packages={packages}
        view={tab}
        onBrowse={() => {}}
      />
    );
  }
  const page = (tab: SkillCatalogView) => (
    <Providers>
      <Page tab={tab} />
    </Providers>
  );
  const view = render(page("discover"));
  try {
    fireEvent.input(view.getByRole("textbox", { name: "GitHub repository" }), {
      target: { value: "owner/repo" },
    });
    fireEvent.submit(view.getByRole("button", { name: "Import" }).closest("form")!);
    fireEvent.click(await view.findByRole("button", { name: "Add skill" }));
    await waitFor(() => expect(install).toHaveBeenCalledTimes(1));
    fireEvent.click(view.getByRole("button", { name: "Back to search" }));
    fireEvent.input(view.getByRole("textbox", { name: "GitHub repository" }), {
      target: { value: "owner/repo" },
    });
    fireEvent.submit(view.getByRole("button", { name: "Import" }).closest("form")!);
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Add skill" }).hasAttribute("disabled")).toBe(true),
    );
    view.rerender(page("installed"));
    await act(async () => result.reject(new Error("Agent busy")));
    await view.findByText(
      "Could not complete this change. Make sure the agent is idle and try again.",
    );
    view.rerender(page("discover"));
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Add skill" }).hasAttribute("disabled")).toBe(false),
    );
    expect(install).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    Providers.client.clear();
  }
});
