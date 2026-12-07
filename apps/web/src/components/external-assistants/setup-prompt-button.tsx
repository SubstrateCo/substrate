import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import { Button } from "@/components/ui/button";
import { useCopyText } from "@/hooks/use-copy-text";
import { setupPromptFor } from "@/lib/external-assistants/setup-prompt";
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
  const copy = useCopyText();
  const prompt = setupPromptFor(provider, mcpUrl);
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
