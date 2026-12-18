import { PageSidebar, PageSidebarContent, PageSidebarHeader } from "./page-sidebar";
import { PageSidebarNav, type PageSidebarNavItem } from "./page-sidebar-nav";
import { MobileSectionNav } from "@/components/layout/navigation/mobile-section-nav";

export function PageNavigationSidebar({
  title,
  items,
}: {
  title: string;
  items: readonly PageSidebarNavItem[];
}) {
  return (
    <PageSidebar
      aria-label={title}
      mobileNavigation={
        <MobileSectionNav
          label={`${title} sections`}
          current={items.find((item) => item.current)?.label ?? title}
          items={items.map(({ icon: Icon, ...item }) => ({
            ...item,
            icon: <Icon aria-hidden="true" />,
          }))}
        />
      }
    >
      <PageSidebarHeader title={title} />
      <PageSidebarContent>
        <PageSidebarNav label={title} items={items} />
      </PageSidebarContent>
    </PageSidebar>
  );
}
