import { attribute, elementName, possibleStrings, type Rule } from "../ast.ts";

export const noAdhocRowActions: Rule = {
  meta: {
    type: "problem",
    docs: { description: "Share the row-action hover, keyboard, and touch visibility recipe." },
    messages: {
      recipe:
        'This repeats the row-action visibility recipe. Use <RowActions label="…"> from "@/components/layout/actions/row-actions" and group/row on the owning row. It keeps keyboard, open-menu, reduced-motion, and touch visibility together.',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (!["div", "span", "ItemActions"].includes(elementName(node.name))) return;
        for (const site of possibleStrings(attribute(node, "className")?.value)) {
          const tokens = site.value.split(/\s+/);
          if (
            tokens.includes("opacity-0") &&
            tokens.some((token) => /^group-hover\/(?:row|section):opacity-100$/.test(token)) &&
            tokens.some((token) =>
              /^group-focus-(?:within|visible)\/(?:row|section):opacity-100$/.test(token),
            )
          )
            context.report({ node: site.node, messageId: "recipe" });
        }
      },
    };
  },
};
