import type { ReactNode } from "react";

/** Connect agents to their owner's avatar with an indented branch. */
export function OwnedAgentsList({
  ownerName,
  children,
}: {
  ownerName: string;
  children: ReactNode;
}) {
  return (
    <ul
      aria-label={`Agents of ${ownerName}`}
      className="ml-7 [&>li]:relative [&>li]:before:absolute [&>li]:before:-top-2 [&>li]:before:-left-1.5 [&>li]:before:h-6.5 [&>li]:before:w-3 [&>li]:before:rounded-bl-md [&>li]:before:border-b [&>li]:before:border-l [&>li]:before:border-border [&>li:not(:last-child)]:after:absolute [&>li:not(:last-child)]:after:inset-y-0 [&>li:not(:last-child)]:after:-left-1.5 [&>li:not(:last-child)]:after:border-l [&>li:not(:last-child)]:after:border-border"
    >
      {children}
    </ul>
  );
}
