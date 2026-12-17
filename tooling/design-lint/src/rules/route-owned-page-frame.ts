import { elementImport, type Rule } from "../ast.ts";

export const routeOwnedPageFrame: Rule = {
  meta: {
    type: "problem",
    docs: { description: "Keep migrated apps' outer page frames in their routes." },
    messages: {
      frame:
        "The route owns <{{component}}> for this app. Compose PageLayout and PageContent in the route; feature components provide the content so they cannot add another outer inset or scroll frame.",
    },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        const imported = elementImport(context, node);
        if (imported?.name !== "PageLayout" && imported?.name !== "PageContent") return;
        if (
          !/^(?:@\/components\/layout\/|\.\.?\/(?:.*\/)?)page-layout(?:\/(?:index|page-layout|page-content))?(?:\.tsx?)?$/.test(
            imported.source,
          )
        )
          return;
        context.report({ node, messageId: "frame", data: { component: imported.name } });
      },
    };
  },
};
