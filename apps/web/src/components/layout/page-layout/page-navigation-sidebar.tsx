import { PageSidebar, PageSidebarContent, PageSidebarHeader } from "./page-sidebar";
import {
  PageSidebarNav,
  type PageSidebarNavGroup,
  type PageSidebarNavItem,
} from "./page-sidebar-nav";
import { MobileSectionNav } from "@/components/layout/navigation/mobile-section-nav";

export function PageNavigationSidebar({
  title,
  ...nav
}: {
  title: string;
} & (
  | { items: readonly PageSidebarNavItem[]; groups?: never }
  | { groups: readonly PageSidebarNavGroup[]; items?: never }
)) {
  const allItems = nav.groups ? nav.groups.flatMap((group) => group.items) : nav.items;
  return (
    <PageSidebar
      aria-label={title}
      mobileNavigation={
        <MobileSectionNav
          label={`${title} sections`}
          current={allItems.find((item) => item.current)?.label ?? title}
          items={allItems.map(({ icon: Icon, ...item }) => ({
            ...item,
            icon: <Icon aria-hidden="true" />,
          }))}
        />
      }
    >
      <PageSidebarHeader title={title} />
      <PageSidebarContent>
        <PageSidebarNav label={title} {...nav} />
      </PageSidebarContent>
    </PageSidebar>
  );
}
