import type { QueryClient } from "@tanstack/react-query";
import { redirect } from "@tanstack/react-router";

import type { CrmSection } from "@/components/crm-records/record-kinds";
import type { PageSidebarNavItem } from "@/components/layout/page-layout/page-sidebar-nav";
import { isMobileBrowser } from "@/lib/browser/platform";
import type { ContactsSection } from "@/lib/contacts/sections";
import { desktopReleaseQueryOptions } from "@/queries/desktop/release";
import type { LucideIcon } from "lucide-react";

export function pick<T extends object, K extends keyof T>(
  source: T,
  keys: readonly K[],
): Pick<T, K> {
  // SAFETY: the loop assigns every key in `keys` from `source`.
  const result = {} as Pick<T, K>;
  for (const key of keys) result[key] = source[key];
  return result;
}

export async function preloadDesktopRelease({
  context,
}: {
  context: { queryClient: QueryClient };
}) {
  if (!isMobileBrowser(navigator))
    await context.queryClient.query(desktopReleaseQueryOptions()).catch(() => {
      // Keep the installer's error state and retry action on this page.
    });
}

type SectionByRoute = {
  "/contacts": ContactsSection;
  "/crm": CrmSection;
};

export function redirectToSection(section: ContactsSection | CrmSection): never {
  throw redirect({
    to: ".",
    search: (previous) => ({ ...previous, section }),
    replace: true,
    resetScroll: false,
  });
}

export function sectionNavItems<To extends keyof SectionByRoute>(
  to: To,
  organizationId: string,
  currentSection: SectionByRoute[To] | undefined,
  sections: readonly { value: SectionByRoute[To]; label: string; icon: LucideIcon }[],
): PageSidebarNavItem[] {
  return sections.map(({ value, label, icon }) => ({
    key: value,
    label,
    icon,
    link: { to, search: { workspaceId: organizationId, section: value } },
    current: currentSection === value,
  }));
}
