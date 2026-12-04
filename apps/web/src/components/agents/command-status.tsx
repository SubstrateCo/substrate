import type { ReactNode } from "react";

export type StatusLine = { icon: ReactNode; text: string };

/** The state of a native command, such as a sign-in or an install. */
export function CommandStatus({ status }: { status: StatusLine }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm [&>svg]:size-4 [&>svg]:shrink-0">
      {status.icon}
      <span className="min-w-0">{status.text}</span>
    </p>
  );
}
