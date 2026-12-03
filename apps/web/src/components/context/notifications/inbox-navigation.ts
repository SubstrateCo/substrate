import type { KeyboardEvent } from "react";

export function navigateInboxRows(event: KeyboardEvent<HTMLUListElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1, j: 1, k: -1 }[event.key];
  if (!step || !(event.target instanceof HTMLElement) || !event.target.matches("[data-inbox-row]"))
    return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-inbox-row]")];
  const index = rows.findIndex((row) => row === event.target);
  const nextIndex = index + step;
  if (nextIndex < 0) return;
  const next = rows.at(nextIndex);
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.scrollIntoView({ block: "nearest" });
}
