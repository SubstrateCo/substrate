import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import { ProviderMark } from "./provider-mark/provider-mark";
import { cn } from "cn";

export function AgentName({
  name,
  provider,
  className,
}: {
  name: string;
  provider?: ExternalProvider | null;
  className?: string;
}) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <span className="min-w-0 truncate text-left">{name}</span>
      {provider && <ProviderMark provider={provider} size="xs" />}
    </span>
  );
}
