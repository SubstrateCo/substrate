import "@/components/test-support";
import { SkillCatalogBrowser } from "./skill-catalog-browser";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

afterEach(cleanup);

test("a search result can be added without loading a repository preview", () => {
  const onInstall = mock(() => {});
  const onSelect = mock(() => {});
  const view = render(
    <SkillCatalogBrowser
      query="design"
      onQuery={() => {}}
      results={[{ name: "design", source: "owner/repo", installs: 12 }]}
      searching={false}
      searchError={null}
      selected={null}
      onSelect={onSelect}
      previewPending={false}
      previewError={null}
      onInstall={onInstall}
      installing={null}
      installed={[]}
      available
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "Add design" }));
  expect(onInstall).toHaveBeenCalledWith("owner/repo", "design");
  expect(onSelect).not.toHaveBeenCalled();
});
