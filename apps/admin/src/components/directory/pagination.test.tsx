import { DirectoryPagination } from "./pagination";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

afterEach(cleanup);

test("numbered pages and adjacent controls request the correct server offsets", () => {
  const onPage = mock((_offset: number) => {});
  const view = render(
    <DirectoryPagination name="users" total={210} offset={75} limit={25} onPage={onPage} />,
  );
  expect(view.getByText("76–100 of 210 users")).toBeTruthy();
  expect(view.getByRole("button", { name: "Go to page 4" }).getAttribute("aria-current")).toBe(
    "page",
  );
  fireEvent.click(view.getByRole("button", { name: "Go to page 9" }));
  expect(onPage).toHaveBeenLastCalledWith(200);
  fireEvent.click(view.getByRole("button", { name: "Previous" }));
  expect(onPage).toHaveBeenLastCalledWith(50);
  fireEvent.click(view.getByRole("button", { name: "Next" }));
  expect(onPage).toHaveBeenLastCalledWith(100);
});

test("pagination cannot skip pages while a server page is loading", () => {
  const view = render(
    <DirectoryPagination
      name="organizations"
      total={80}
      offset={25}
      limit={25}
      onPage={() => {}}
      disabled
    />,
  );
  for (const button of view.getAllByRole("button"))
    expect(button.hasAttribute("disabled")).toBe(true);
});

test("a single page shows a count without redundant navigation controls", () => {
  const view = render(
    <DirectoryPagination name="users" total={3} offset={0} limit={25} onPage={() => {}} />,
  );
  expect(view.getByText("1–3 of 3 users")).toBeTruthy();
  expect(view.queryByRole("navigation")).toBeNull();
});
