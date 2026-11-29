import { find } from "linkifyjs";

type MarkdownNode = {
  type: string;
  value?: string;
  url?: string;
  children?: MarkdownNode[];
};

export function remarkMessageLinks() {
  return (tree: MarkdownNode) => {
    const visit = (node: MarkdownNode) => {
      if (
        ["code", "inlineCode", "link", "linkReference", "image", "imageReference"].includes(
          node.type,
        )
      )
        return;
      if (!node.children) return;
      node.children = node.children.flatMap((child) => {
        if (child.type !== "text" || !child.value) {
          visit(child);
          return [child];
        }
        const nodes: MarkdownNode[] = [];
        let start = 0;
        for (const match of find(child.value, { defaultProtocol: "https" })) {
          if (match.type !== "url" || !/^https?:\/\//i.test(match.href)) continue;
          if (match.start > start)
            nodes.push({ type: "text", value: child.value.slice(start, match.start) });
          nodes.push({
            type: "link",
            url: match.href,
            children: [{ type: "text", value: match.value }],
          });
          start = match.end;
        }
        if (start === 0) return [child];
        if (start < child.value.length)
          nodes.push({ type: "text", value: child.value.slice(start) });
        return nodes;
      });
    };
    visit(tree);
  };
}
