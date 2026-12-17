import { ruleTester } from "../test-support.ts";
import { noLayoutOverrides } from "./no-layout-overrides.ts";

ruleTester.run("no-layout-overrides", noLayoutOverrides, {
  valid: [
    'import { PageBody, PageContent } from "@/components/layout/page-layout"; <PageContent><PageBody width="reading">Content</PageBody></PageContent>;',
    'import { PageSidebarContent } from "@/components/layout/page-layout"; <PageSidebarContent variant="empty" />;',
    'import { IntentLink } from "@/components/links/intent-link"; <IntentLink className="truncate" style={{ color: "red" }} />;',
    'import { PageContent } from "./other-feature"; <PageContent className="grid" />;',
    'import { PageContent } from "@/components/layout/page-layout"; <PageContent><div className="grid" /></PageContent>;',
  ],
  invalid: [
    {
      code: 'import { PageContent } from "@/components/layout/page-layout"; <PageContent className="p-8" />;',
      errors: [{ messageId: "override", data: { component: "PageContent", prop: "className" } }],
    },
    {
      code: 'import { PageSheetBody as Body } from "@/components/layout/sheet/page-sheet"; <Body style={{ padding: 0 }} />;',
      errors: [{ messageId: "override", data: { component: "PageSheetBody", prop: "style" } }],
    },
    {
      code: 'import { PageSidebarNav } from "@/components/layout/page-layout"; <PageSidebarNav listClassName="gap-8" />;',
      errors: [
        { messageId: "override", data: { component: "PageSidebarNav", prop: "listClassName" } },
      ],
    },
    {
      code: 'import * as Layout from "@/components/layout/page-layout"; <Layout.PageContent className="p-8" />;',
      errors: [{ messageId: "override", data: { component: "PageContent", prop: "className" } }],
    },
    {
      code: 'import { SettingsCard } from "@/components/layout/settings"; <SettingsCard className={classes} style={styles} />;',
      errors: [
        { messageId: "override", data: { component: "SettingsCard", prop: "className" } },
        { messageId: "override", data: { component: "SettingsCard", prop: "style" } },
      ],
    },
  ],
});
