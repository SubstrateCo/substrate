import { referenceKindOf } from "@substrate/contracts/messaging/references";

import { createContext, memo, useContext, type ReactNode } from "react";

import { EntityReference, type WorkspaceReference } from "../references/entity-reference";
import { diagramLanguage } from "./diagram-source";
import { MarkdownCodeBlock } from "./markdown-code-block";
import { remarkLinkPreviews } from "./remark/remark-link-previews";
import { remarkMessageLinks } from "./remark/remark-message-links";
import { remarkWorkspaceReferences } from "./remark/remark-workspace-references";
import { DomainLink, LinkPreviewGroup } from "@/components/links/domain-link";
import { referenceKey } from "@/lib/messaging/reference-token";
import ReactMarkdown, { type ExtraProps, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";

const MessageReferences = createContext<{
  references?: Map<string, WorkspaceReference>;
  loading: boolean;
}>({ loading: false });

function ReferenceSpan({ node, children }: ExtraProps & { children?: ReactNode }) {
  const { references, loading } = useContext(MessageReferences);
  if (node?.properties["data-reference-group"])
    return (
      <span className="inline-flex max-w-full items-baseline align-baseline [&>:first-child]:min-w-0 [&>:last-child]:shrink-0 [&>:last-child]:whitespace-nowrap">
        {children}
      </span>
    );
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

type TextNode = { value?: string; children?: TextNode[] };
const textOf = (node: TextNode | undefined): string =>
  node?.value ?? (node?.children ?? []).map(textOf).join("");

const components = {
  span: ReferenceSpan,
  div: ({ node, children }) => {
    const hrefs = node?.properties["data-link-previews"];
    return hrefs ? <LinkPreviewGroup hrefs={JSON.parse(String(hrefs))} /> : <div>{children}</div>;
  },
  a: ({ children, href }) => <DomainLink href={href}>{children}</DomainLink>,
  table: ({ children }) => (
    <div className="typeset-scroll" role="region" aria-label="Message table" tabIndex={0}>
      {/* oxlint-disable-next-line design/no-native-element -- Markdown tables are authored content, not application data for AppTable. */}
      <table className="w-auto [&_td]:min-w-32 [&_td:has(a)]:min-w-52">{children}</table>
    </div>
  ),
  pre: ({ node }) => {
    const code = textOf(node).replace(/\n$/, "");
    const child = node?.children.find((item) => item.type === "element" && item.tagName === "code");
    const language = diagramLanguage(
      child?.type === "element"
        ? child.properties.className?.toString().replaceAll(",", " ")
        : undefined,
    );
    return <MarkdownCodeBlock code={code} language={language} />;
  },
  img: ({ alt }) => <span className="text-muted-foreground">[Image: {alt || "attachment"}]</span>,
} satisfies Options["components"];

// Reference labels and access can change independently of the Markdown syntax.
const MarkdownBody = memo(function MarkdownBody({
  body,
  workspaceReferences,
  linkPreviews,
}: {
  body: string;
  workspaceReferences: boolean;
  linkPreviews: boolean;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={[
        remarkGfm,
        ...(workspaceReferences ? [remarkWorkspaceReferences] : []),
        remarkMessageLinks,
        ...(linkPreviews ? [remarkLinkPreviews] : []),
      ]}
      skipHtml
      components={components}
    >
      {body}
    </ReactMarkdown>
  );
});

export function MessageMarkdown({
  body,
  references,
  referencesLoading = false,
  linkPreviews = true,
}: {
  body: string;
  references?: WorkspaceReference[];
  referencesLoading?: boolean;
  linkPreviews?: boolean;
}) {
  const referencesByKey =
    references &&
    new Map(references.map((item) => [referenceKey(item.kind, item.id), item] as const));
  return (
    <MessageReferences value={{ references: referencesByKey, loading: referencesLoading }}>
      <div
        data-slot="message-markdown"
        className="typeset typeset-message mt-0.5 min-w-0 text-sm/relaxed wrap-anywhere"
      >
        <MarkdownBody body={body} workspaceReferences={!!references} linkPreviews={linkPreviews} />
      </div>
    </MessageReferences>
  );
}
