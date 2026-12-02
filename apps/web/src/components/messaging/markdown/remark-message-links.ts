import { transformText, type MarkdownNode } from "./transform-text";
import { find } from "linkifyjs";

export function remarkMessageLinks() {
  return (tree: MarkdownNode) => {
    transformText(tree, (text) => {
      const nodes: MarkdownNode[] = [];
      let start = 0;
      for (const match of find(text, { defaultProtocol: "https" })) {
        if (match.type !== "url" || !/^https?:\/\//i.test(match.href)) continue;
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
