import { useState } from "react";

export function useDirectorySearch(onReset?: () => void) {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);

  function search(refetch: () => void) {
    const next = draft.trim();
    onReset?.();
    setOffset(0);
    if (next === query && offset === 0) refetch();
    else setQuery(next);
  }

  function clear() {
    onReset?.();
    setDraft("");
    setQuery("");
    setOffset(0);
  }

  function page(next: number) {
    onReset?.();
    setOffset(next);
  }

  function resetPage() {
    onReset?.();
    setOffset(0);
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
    resetPage,
  };
}
