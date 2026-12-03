import { parseRoutineApprovalPath } from "@substrate/contracts/agent-work/routine-links";

import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { DomainLink } from "@/components/links/domain-link";

export function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const approval = parseRoutineApprovalPath(href);
  if (approval)
    return (
      <Link to="/agents" search={approval} className="text-primary underline underline-offset-3">
        {children}
      </Link>
    );
  return <DomainLink href={href}>{children}</DomainLink>;
}
