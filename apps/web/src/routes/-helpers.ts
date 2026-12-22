import type { QueryClient } from "@tanstack/react-query";
import { redirect } from "@tanstack/react-router";

import type { PageSidebarNavItem } from "@/components/layout/page-layout/page-sidebar-nav";
import { isMobileBrowser } from "@/lib/browser/platform";
import type { ContactsSection } from "@/lib/contacts/sections";
import { desktopReleaseQueryOptions } from "@/queries/desktop/release";
import type { LucideIcon } from "lucide-react";
import { z } from "zod";

export const workspaceSearch = z.object({
  workspaceId: z.string().min(1).max(200).optional(),
  contactId: z.uuid().optional(),
  interactionId: z.uuid().optional(),
  record: z.uuid().optional(),
});

export function redirectToWorkspace(workspaceId: string): never {
  throw redirect({
    to: ".",
    search: (previous) => ({ ...previous, workspaceId }),
    hash: true,
    replace: true,
    resetScroll: false,
  });
}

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

export function redirectToSection(section: ContactsSection): never {
  throw redirect({
    to: ".",
    search: (previous) => ({ ...previous, section }),
    replace: true,
    resetScroll: false,
  });
}

export function sectionNavItems(
  to: "/contacts",
  organizationId: string,
  currentSection: ContactsSection | undefined,
  sections: readonly { value: ContactsSection; label: string; icon: LucideIcon }[],
): PageSidebarNavItem[] {
  return sections.map(({ value, label, icon }) => ({
    key: value,
    label,
    icon,
    link: { to, search: { workspaceId: organizationId, section: value } },
    current: currentSection === value,
  }));
}
