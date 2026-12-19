import type { ReactNode } from "react";

/**
 * What the owner does in the assistant, in order. The list gives screen readers the numbers; the
 * markers match the connection steps.
 */
export function ConnectOrder({ children }: { children: ReactNode }) {
  return (
    <ol aria-label="Connect your assistant" className="grid min-w-0 gap-4">
      {children}
    </ol>
  );
}

/** One thing to do, then the value to copy for it, if any, set in under the text. */
export function ConnectOrderItem({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children?: ReactNode;
}) {
  return (
    <li className="grid min-w-0 gap-2">
      <p className="flex min-w-0 items-start gap-2 text-sm font-medium">
        <span
          aria-hidden="true"
          className="grid size-5 shrink-0 place-items-center rounded-full border text-xs text-muted-foreground tabular-nums"
        >
          {number}
        </span>
        <span className="min-w-0">{title}</span>
      </p>
      {children && <div className="grid min-w-0 gap-2 pl-7">{children}</div>}
    </li>
  );
}
