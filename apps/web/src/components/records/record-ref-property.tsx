import { Link } from "@tanstack/react-router";

import { NotSet } from "@/components/layout/record-section";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordLink, type RecordTarget } from "@/lib/navigation/record-links";

export function RecordRefProperty({
  record,
}: {
  record: (RecordTarget & { title: string }) | null;
}) {
  const { organizationId } = useWorkspaceScope();
  if (!record) return <NotSet />;
  return (
    <Link
      {...recordLink(organizationId, record)}
      className="min-w-0 wrap-anywhere underline-offset-4 hover:underline"
    >
      {record.title}
    </Link>
  );
}
