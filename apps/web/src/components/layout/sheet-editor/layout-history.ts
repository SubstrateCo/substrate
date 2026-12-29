import { deepEqual } from "@tanstack/react-router";

export type LayoutHistory<T> = { past: T[]; present: T; future: T[] };

export function recordLayoutEdit<T>(history: LayoutHistory<T>, next: T): LayoutHistory<T> {
  if (deepEqual(history.present, next)) return history;
  return { past: [...history.past.slice(-49), history.present], present: next, future: [] };
}

export function undoLayoutEdit<T>(history: LayoutHistory<T>): LayoutHistory<T> {
  const previous = history.past.at(-1);
  if (previous === undefined) return history;
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redoLayoutEdit<T>(history: LayoutHistory<T>): LayoutHistory<T> {
  const next = history.future.at(0);
  if (next === undefined) return history;
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
  };
}
