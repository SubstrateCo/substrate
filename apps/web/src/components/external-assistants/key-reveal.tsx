import { CopyButton } from "@/components/feedback/actions/copy-button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";

/** A new key with its copy button. The caller holds the key in local state only. */
export function KeyReveal({ value }: { value: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <CodeBlock size="sm" className="flex-1">
        <CodeBlockContent aria-label="Key" wrap>
          {value}
        </CodeBlockContent>
      </CodeBlock>
      <CopyButton
        size="icon"
        grouped
        label="Copy key"
        successMessage="Key copied"
        errorMessage="Couldn't copy the key"
        onCopy={() => navigator.clipboard.writeText(value)}
      />
    </div>
  );
}
