import { useState } from "react";

import { DirectorySearch } from "./directory-search";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

afterEach(cleanup);

test("an applied filter remains clearable after its draft is erased", () => {
  function Filter() {
    const [filtered, setFiltered] = useState(true);
    return (
      <DirectorySearch
        name="users"
        placeholder="Search users"
        value=""
        filtered={filtered}
        pending={false}
        onChange={() => {}}
        onSearch={() => {}}
        onClear={() => setFiltered(false)}
      />
    );
  }
  const view = render(<Filter />);
  fireEvent.click(view.getByRole("button", { name: "Clear" }));
  expect(view.queryByRole("button", { name: "Clear" })).toBeNull();
});

test("typing changes the draft without submitting the directory filter", () => {
  const onChange = mock((_value: string) => {});
  const onSearch = mock(() => {});
  const view = render(
    <DirectorySearch
      name="users"
      placeholder="Search users"
      value=""
      filtered={false}
      pending={false}
      onChange={onChange}
      onSearch={onSearch}
      onClear={() => {}}
    />,
  );
  fireEvent.change(view.getByRole("searchbox", { name: "Search users" }), {
    target: { value: "alex" },
  });
  expect(onChange).toHaveBeenCalledWith("alex");
  expect(onSearch).not.toHaveBeenCalled();
  fireEvent.submit(view.getByRole("search", { name: "Search users" }));
  expect(onSearch).toHaveBeenCalledTimes(1);
});
