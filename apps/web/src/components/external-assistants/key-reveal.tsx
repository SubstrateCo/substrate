import { CopyButton } from "@/components/feedback/actions/copy-button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";

/** A value the owner pastes into the assistant's connector, with its copy button. */
function ConnectorValue({ value, name }: { value: string; name: "Key" | "Server URL" }) {
  const lower = name === "Key" ? "key" : "server URL";
  return (
    <div className="flex min-w-0 items-center gap-2">
      <CodeBlock className="flex-1">
        <CodeBlockContent aria-label={name} wrap>
          {value}
        </CodeBlockContent>
      </CodeBlock>
      <CopyButton
        size="icon"
        grouped
        label={`Copy ${lower}`}
        successMessage={`${name} copied`}
        errorMessage={`Couldn't copy the ${lower}`}
        onCopy={() => navigator.clipboard.writeText(value)}
      />
    </div>
  );
}

/** A new key with its copy button. The caller holds the key in local state only. */
export function KeyReveal({ value }: { value: string }) {
  return <ConnectorValue value={value} name="Key" />;
}

/** The assistant's own MCP URL with its copy button. It is not a secret. */
export function ServerUrlReveal({ value }: { value: string }) {
  return <ConnectorValue value={value} name="Server URL" />;
}
