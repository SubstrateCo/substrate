import { parseRoutineApprovalPath } from "@substrate/contracts/agent-work/routine-links";
import { referenceKindOf } from "@substrate/contracts/messaging/references";

import { Link } from "@tanstack/react-router";

import { createContext, useContext, type ReactNode } from "react";

import { EntityReference, type WorkspaceReference } from "../references/entity-reference";
import { remarkLinkPreviews } from "./remark/remark-link-previews";
import { remarkMessageLinks } from "./remark/remark-message-links";
import { remarkWorkspaceReferences } from "./remark/remark-workspace-references";
import { DomainLink, StandaloneLink } from "@/components/links/domain-link";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { referenceKey } from "@/lib/messaging/reference-token";
import ReactMarkdown, { type ExtraProps, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";

const MessageReferences = createContext<{
  references?: Map<string, WorkspaceReference>;
  loading: boolean;
}>({ loading: false });

function ReferenceSpan({ node, children }: ExtraProps & { children?: ReactNode }) {
  const { references, loading } = useContext(MessageReferences);
  const id = node?.properties["data-reference-id"];
  const kind = referenceKindOf(String(node?.properties["data-reference-kind"]));
  return id ? (
    <EntityReference
      reference={kind ? references?.get(referenceKey(kind, String(id))) : undefined}
      loading={loading}
    />
  ) : (
    <span>{children}</span>
  );
}

function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const approval = parseRoutineApprovalPath(href);
  if (approval)
    return (
      <Link to="/agents" search={approval} className="text-primary underline underline-offset-3">
        {children}
      </Link>
    );
  return <DomainLink href={href}>{children}</DomainLink>;
}

type TextNode = { value?: string; children?: TextNode[] };
const textOf = (node: TextNode | undefined): string =>
  node?.value ?? (node?.children ?? []).map(textOf).join("");

const components = {
  span: ReferenceSpan,
  p: ({ node, children }) => {
    const child = node?.children.length === 1 ? node.children[0] : undefined;
    const href =
      child?.type === "element" && child.tagName === "a" ? child.properties.href : undefined;
    return href && node?.properties["data-link-preview"] ? (
      <StandaloneLink key={String(href)} href={String(href)}>
        {children}
      </StandaloneLink>
    ) : (
      <p>{children}</p>
    );
  },
  a: ({ children, href }) => <MarkdownLink href={href}>{children}</MarkdownLink>,
  table: ({ children }) => (
    <div className="typeset-scroll" role="region" aria-label="Message table" tabIndex={0}>
      {/* oxlint-disable-next-line design/no-native-element -- Markdown tables are authored content, not application data for AppTable. */}
      <table className="w-auto [&_:is(td,th)]:wrap-break-word [&_td]:min-w-32">{children}</table>
    </div>
  ),
  pre: ({ node }) => (
    <CodeBlock size="sm">
      <CodeBlockContent>{textOf(node).replace(/\n$/, "")}</CodeBlockContent>
    </CodeBlock>
  ),
  img: ({ alt }) => <span className="text-muted-foreground">[Image: {alt || "attachment"}]</span>,
} satisfies Options["components"];

export function MessageMarkdown({
  body,
  references,
  referencesLoading = false,
}: {
  body: string;
  references?: WorkspaceReference[];
  referencesLoading?: boolean;
}) {
  const referencesByKey =
    references &&
    new Map(references.map((item) => [referenceKey(item.kind, item.id), item] as const));
  return (
    <MessageReferences value={{ references: referencesByKey, loading: referencesLoading }}>
      <div
        data-slot="message-markdown"
        className="typeset typeset-message mt-0.5 min-w-0 text-sm wrap-anywhere"
      >
        <ReactMarkdown
          remarkPlugins={[
            remarkGfm,
            ...(references ? [remarkWorkspaceReferences] : []),
            remarkMessageLinks,
            remarkLinkPreviews,
          ]}
          skipHtml
          components={components}
        >
          {body}
        </ReactMarkdown>
      </div>
    </MessageReferences>
  );
}
