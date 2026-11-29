import { parseRoutineApprovalPath } from "@substrate/contracts/agent-work/routine-links";

import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { TextLink } from "@/components/ui/text-link";

export function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const approval = parseRoutineApprovalPath(href);
  if (approval)
    return (
      <Link to="/agents" search={approval} className="text-primary underline underline-offset-3">
        {children}
      </Link>
    );
  return <TextLink href={href}>{children}</TextLink>;
}
