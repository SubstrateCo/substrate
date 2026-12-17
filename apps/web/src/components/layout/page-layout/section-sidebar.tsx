import { PageSidebar, PageSidebarContent, PageSidebarHeader } from "./page-sidebar";
import { SidebarNav, type SidebarNavItem } from "./sidebar-nav";
import { MobileSectionNav } from "@/components/layout/navigation/mobile-section-nav";

export function SectionSidebar({
  title,
  items,
}: {
  title: string;
  items: readonly SidebarNavItem[];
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
        <SidebarNav label={title} items={items} />
      </PageSidebarContent>
    </PageSidebar>
  );
}
