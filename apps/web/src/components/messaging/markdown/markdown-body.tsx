import { MarkdownLink } from "./markdown-link";
import { remarkLinkPreviews } from "./remark/remark-link-previews";
import { remarkMessageLinks } from "./remark/remark-message-links";
import { StandaloneLink } from "@/components/links/standalone-link";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import ReactMarkdown, { type Options } from "react-markdown";
import remarkGfm from "remark-gfm";

type TextNode = { value?: string; children?: TextNode[] };
const textOf = (node: TextNode | undefined): string =>
  node?.value ?? (node?.children ?? []).map(textOf).join("");

const renderers = {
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

export function MarkdownBody({
  body,
  remarkPlugins = [],
  components,
}: {
  body: string;
  remarkPlugins?: NonNullable<Options["remarkPlugins"]>;
  components?: Options["components"];
}) {
  return (
    <div
      data-slot="message-markdown"
      className="typeset typeset-message mt-0.5 min-w-0 text-sm wrap-anywhere"
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, ...remarkPlugins, remarkMessageLinks, remarkLinkPreviews]}
        skipHtml
        components={{ ...components, ...renderers }}
      >
        {body}
      </ReactMarkdown>
    </div>
  );
}
