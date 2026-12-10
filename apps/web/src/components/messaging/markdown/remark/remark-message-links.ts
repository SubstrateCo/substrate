import { transformText, type MarkdownNode } from "./transform-text";
import { find } from "linkifyjs";

// These file extensions can also be domain suffixes. Require an explicit web prefix.
const fileExtension =
  /\.(?:md|txt|json|ya?ml|toml|xml|csv|tsv|log|ini|conf|js|jsx|ts|tsx|py|rb|rs|go|java|sh|bash|css|scss|html?|sql|zip|tar|gz|png|jpe?g|gif|svg|webp|pdf|docx?|xlsx?|pptx?|exe|dll|mov|mp4)$/i;

export function remarkMessageLinks() {
  return (tree: MarkdownNode) => {
    transformText(tree, (text) => {
      const nodes: MarkdownNode[] = [];
      let start = 0;
      for (const match of find(text, { defaultProtocol: "https" })) {
        if (match.type !== "url" || !/^https?:\/\//i.test(match.href)) continue;
        if (!/^https?:\/\//i.test(match.value)) {
          if (/[/\\]/.test(text[match.start - 1] ?? "") || text[match.end] === "\\") continue;
          const host = match.value.split(/[/?#:]/, 1)[0] ?? "";
          if (!/^www\./i.test(host) && fileExtension.test(host)) continue;
        }
        if (match.start > start)
          nodes.push({ type: "text", value: text.slice(start, match.start) });
        nodes.push({
          type: "link",
          url: match.href,
          children: [{ type: "text", value: match.value }],
        });
        start = match.end;
      }
      if (start === 0) return undefined;
      if (start < text.length) nodes.push({ type: "text", value: text.slice(start) });
      return nodes;
    });
  };
}
