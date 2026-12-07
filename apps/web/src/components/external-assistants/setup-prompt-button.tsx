import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import { Button } from "@/components/ui/button";
import { useCopyText } from "@/hooks/use-copy-text";
import { setupPromptFor } from "@/lib/external-assistants/setup-prompt";
import { Copy } from "lucide-react";
import { toast } from "sonner";

/** Copies the setup prompt. It carries no key. Renders nothing for a provider without one. */
export function SetupPromptButton({ provider }: { provider: ExternalProvider }) {
  const copy = useCopyText();
  const prompt = setupPromptFor(provider, window.location.origin);
  if (!prompt) return null;
  return (
    <Button
      type="button"
      variant="outline"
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
