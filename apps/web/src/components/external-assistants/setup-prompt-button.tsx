import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import { useMutation, useQuery } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { setupPromptFor } from "@/lib/external-assistants/setup-prompt";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import { Copy } from "lucide-react";
import { toast } from "sonner";

/** Copies the setup prompt. It carries no key. Renders nothing for a provider without one. */
export function SetupPromptButton({
  provider,
  mcpUrl,
  disabled = false,
}: {
  provider: ExternalProvider;
  /** The assistant's own MCP URL, which the prompt names. */
  mcpUrl: string;
  disabled?: boolean;
}) {
  const copy = useMutation({ mutationFn: (text: string) => navigator.clipboard.writeText(text) });
  const { organizationId } = useWorkspaceScope();
  // The connector is named after the workspace; until its name loads, the prompt says to ask.
  const workspace = useQuery(currentOrganizationQueryOptions(organizationId));
  const prompt = setupPromptFor(provider, mcpUrl, workspace.data?.name);
  if (!prompt) return null;
  return (
    <Button
      type="button"
      variant="outline"
      disabled={disabled}
      aria-busy={copy.isPending}
      onClick={() =>
        copy.mutate(prompt, {
          onSuccess: () => toast.success("Setup prompt copied."),
          onError: () => toast.error("Couldn't copy the setup prompt."),
        })
      }
    >
      <Copy aria-hidden="true" />
      Copy setup prompt
    </Button>
  );
}
