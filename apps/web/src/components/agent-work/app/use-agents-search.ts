import { useNavigate, useSearch } from "@tanstack/react-router";

/** Filters kept in the agents URL, and a writer that replaces the current entry. */
export function useAgentsSearch() {
  const search = useSearch({ from: "/_authenticated/_frame/_workspace/agents" });
  const navigate = useNavigate({ from: "/agents" });
  const setSearch = (next: Partial<typeof search>) =>
    void navigate({
      to: "/agents",
      search: (previous) => ({ ...previous, ...next }),
      replace: true,
      resetScroll: false,
    });
  return [search, setSearch] as const;
}
