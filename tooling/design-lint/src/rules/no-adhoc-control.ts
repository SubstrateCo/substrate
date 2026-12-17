import { attribute, elementName, possibleStrings, type Rule, utilityParts } from "../ast.ts";

export const noAdhocControl: Rule = {
  meta: {
    type: "problem",
    docs: {
      description: "Use shared item buttons instead of rebuilding row interaction styles.",
    },
    messages: {
      item: 'This raw button restyles <Item asChild>. Use <ItemButton> from "@/components/layout/item-button" so row interaction, focus, and hover styles stay shared. Keep layout classes on Item.',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        const name = elementName(node.name);
        if (name !== "button") return;
        const sites = possibleStrings(attribute(node, "className")?.value);
        const parent = node.parent.parent;
        if (
          parent?.type !== "JSXElement" ||
          elementName(parent.openingElement.name) !== "Item" ||
          !attribute(parent.openingElement, "asChild")
        )
          return;
        if (
          sites.some((site) =>
            site.value.split(/\s+/).some((token) => {
              const utility = utilityParts(token).at(-1) ?? "";
              if (/^!?text-(?:left|right|center|justify|start|end)$/.test(utility)) return false;
              return /^(?:!?)(?:bg-|border(?:-|$)|rounded(?:-|$)|shadow(?:-|$)|ring(?:-|$)|outline(?:-|$)|p[xytblrse]?-|h-|size-|text-|font-)/.test(
                utility,
              );
            }),
          )
        )
          context.report({ node, messageId: "item" });
      },
    };
  },
};
