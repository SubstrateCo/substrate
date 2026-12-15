import type { QuotaFailure } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { QuotaUsageView } from "./quota-usage-view";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { agentStatusOptions } from "@/queries/agent-work/server";
import { useRealtimeLive } from "@/queries/realtime/health";
import { Gauge, TriangleAlert } from "lucide-react";

export function QuotaUsage({
  agentId,
  warning = false,
  failure,
  label = "Usage",
}: {
  agentId: string;
  warning?: boolean;
  failure?: QuotaFailure;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const { userId, organizationId } = useWorkspaceScope();
  const live = useRealtimeLive(organizationId);
  const status = useQuery({
    ...agentStatusOptions(userId, organizationId, live),
    enabled: open,
    meta: { refreshError: "Couldn’t refresh account usage" },
  });
  const quota = status.data?.find((entry) => entry.userAgentId === agentId)?.quota;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="xs" touchTarget="coarse">
          {warning ? <TriangleAlert aria-hidden="true" /> : <Gauge aria-hidden="true" />}
          {label}
        </Button>
      </DialogTrigger>
      {open && (
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Account usage</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <QuotaUsageView
              quota={quota}
              failure={failure}
              loading={status.isPending}
              failed={status.isError && !status.data}
            />
          </DialogBody>
        </DialogContent>
      )}
    </Dialog>
  );
}
