import { ruleTester } from "../test-support.ts";
import { routeOwnedPageFrame } from "./route-owned-page-frame.ts";

ruleTester.run("route-owned-page-frame", routeOwnedPageFrame, {
  valid: [
    'import { PageSection } from "@/components/layout/page-layout"; <PageSection>Content</PageSection>;',
    'import { PageBody } from "@/components/layout/page-layout"; <PageBody>Pane content</PageBody>;',
    'import { PageLayout } from "./unrelated"; <PageLayout />;',
  ],
  invalid: [
    {
      code: 'import { PageLayout } from "@/components/layout/page-layout"; <PageLayout id="tables" aria-label="Tables">Content</PageLayout>;',
      errors: [{ messageId: "frame", data: { component: "PageLayout" } }],
    },
    {
      code: 'import { PageContent } from "@/components/layout/page-layout/page-content"; <PageContent variant="page">Content</PageContent>;',
      errors: [{ messageId: "frame", data: { component: "PageContent" } }],
    },
    {
      code: 'import { PageLayout as Frame } from "@/components/layout/page-layout/page-layout"; <Frame />;',
      errors: [{ messageId: "frame", data: { component: "PageLayout" } }],
    },
    {
      code: 'import { PageContent } from "../layout/page-layout"; <PageContent />;',
      errors: [{ messageId: "frame", data: { component: "PageContent" } }],
    },
  ],
});
