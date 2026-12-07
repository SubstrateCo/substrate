import { useNavigate, useSearch } from "@tanstack/react-router";

/** Filters kept in the interactions URL, and a writer that replaces the current entry. */
export function useInteractionSearch() {
  const search = useSearch({ from: "/_authenticated/_frame/_workspace/interactions/" });
  const navigate = useNavigate({ from: "/interactions/" });
  const setSearch = (next: Partial<typeof search>) =>
    void navigate({
      to: "/interactions",
      search: (previous) => ({ ...previous, ...next }),
      replace: true,
    });
  return [search, setSearch] as const;
}
