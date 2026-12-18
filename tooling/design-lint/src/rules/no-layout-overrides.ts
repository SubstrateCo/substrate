import { attribute, elementImport, type Rule } from "../ast.ts";

export const noLayoutOverrides: Rule = {
  meta: {
    type: "problem",
    docs: { description: "Keep layout styling in shared layout components." },
    messages: {
      override:
        "<{{component}}> owns its layout styles. Remove {{prop}} and use existing variants or composition. Add a variant only for a repeated layout need.",
    },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        const imported = elementImport(context, node);
        if (!imported?.source.startsWith("@/components/layout/")) return;
        for (const prop of ["className", "style", "listClassName"]) {
          const override = attribute(node, prop);
          if (override)
            context.report({
              node: override,
              messageId: "override",
              data: { component: imported.name, prop },
            });
        }
      },
    };
  },
};
