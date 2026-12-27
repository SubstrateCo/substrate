import { useState } from "react";

export function useDirectorySearch(onReset?: () => void) {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);

  function search(refetch: () => void) {
    const next = draft.trim();
    page(0);
    if (next === query && offset === 0) refetch();
    else setQuery(next);
  }

  function clear() {
    page(0);
    setDraft("");
    setQuery("");
  }

  function page(next: number) {
    onReset?.();
    setOffset(next);
  }

  return {
    draft,
    setDraft,
    query,
    offset,
    filtered: query.length > 0,
    search,
    clear,
    page,
    resetPage: () => page(0),
  };
}
