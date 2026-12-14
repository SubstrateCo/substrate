import { organizationSettingsAccess } from "@substrate/contracts/auth/roles";

import { useQuery } from "@tanstack/react-query";
import { useLocation, type LinkProps } from "@tanstack/react-router";

import { useContext, type ReactNode } from "react";

import { MobileWorkspaceControls } from "@/components/layout/mobile-workspace-controls";
import {
  PageContent,
  PageLayout,
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  SidebarNav,
} from "@/components/layout/page-layout";
import { SettingsSectionMenu } from "@/components/layout/settings-section-menu";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import {
  Bell,
  Video,
  Building2,
  CreditCard,
  Blocks,
  Globe,
  Archive,
  Mail,
  Laptop,
  Send,
  SlidersHorizontal,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";

export function SettingsShell({
  organizationId,
  children,
}: {
  organizationId: string | null;
  children: ReactNode;
}) {
  const organization = useQuery(currentOrganizationQueryOptions(organizationId));
  const { switcher, search } = useContext(MobileWorkspaceControls);
  const access = organizationSettingsAccess(
    organization.data?.id === organizationId ? organization.data.role : undefined,
  );
  const pathname = useLocation({ select: (location) => location.pathname });
  const resourcesPage = pathname === "/settings/organization/conversations";
  const item = (to: NonNullable<LinkProps["to"]>, label: string, icon: LucideIcon) => ({
    key: to,
    label,
    icon,
    current: to === pathname,
    link: { to, activeOptions: { exact: true, includeSearch: false } },
  });
  const navigation = [
    {
      label: "Account",
      items: [
        item("/settings/user", "Profile", UserRound),
        item("/settings/user/preferences", "Preferences", SlidersHorizontal),
        item("/settings/user/devices", "Devices", Laptop),
        item("/settings/user/media", "Audio & video", Video),
        item("/settings/user/notifications", "Notifications", Bell),
        item("/settings/user/invitations", "Your invitations", Mail),
      ],
    },
  ];
  if (organizationId) {
    const items = [item("/settings/organization/apps", "Apps", Blocks)];
    if (access.allowed) {
      items.push(item("/settings/organization", "General", Building2));
      if (access.isOwner) items.push(item("/settings/organization/billing", "Billing", CreditCard));
      items.push(
        item("/settings/organization/members", "Members", Users),
        item("/settings/organization/invitations", "Invitations", Send),
        item("/settings/organization/conversations", "Resources", Archive),
        item("/settings/organization/sharing", "External collaboration", Globe),
      );
    }
    navigation.push({ label: organization.data?.name || "Organization", items });
  }
  return (
    <PageLayout id="settings" aria-label="Settings">
      <PageSidebar aria-label="Settings">
        <div className="p-3 md:hidden">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">{switcher}</div>
            {search}
          </div>
          <SettingsSectionMenu groups={navigation} />
        </div>
        <PageSidebarHeader title="Settings" className="hidden md:flex" />
        <PageSidebarContent className="hidden md:block">
          <SidebarNav label="Settings sections" groups={navigation} />
        </PageSidebarContent>
      </PageSidebar>
      <PageContent
        variant="page"
        width={resourcesPage ? "full" : "reading"}
        scroll={resourcesPage ? "content" : "page"}
      >
        {children}
      </PageContent>
    </PageLayout>
  );
}
