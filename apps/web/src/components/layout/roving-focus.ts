import type { KeyboardEvent } from "react";

/** Moves keyboard focus to the previous or next matching row within the event container. */
export function moveRovingFocus(
  event: KeyboardEvent<HTMLElement>,
  selector: string,
  options?: { vimKeys?: boolean; scrollIntoView?: boolean },
) {
  const vimKeys = options?.vimKeys ?? false;
  let step = 0;
  if (event.key === "ArrowDown" || (vimKeys && event.key === "j")) step = 1;
  else if (event.key === "ArrowUp" || (vimKeys && event.key === "k")) step = -1;
  const current = event.target;
  if (!step || !(current instanceof HTMLElement) || !current.matches(selector)) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(selector)];
  const currentIndex = items.indexOf(current);
  if (currentIndex < 0) return;
  const nextIndex = currentIndex + step;
  const next = nextIndex >= 0 ? items.at(nextIndex) : undefined;
  if (!next) return;
  event.preventDefault();
  next.focus();
  if (options?.scrollIntoView) next.scrollIntoView({ block: "nearest" });
}
