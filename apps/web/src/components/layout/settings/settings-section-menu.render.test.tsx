import "@/components/test-support";
import type { ComponentProps } from "react";

import { afterEach, expect, mock, test } from "bun:test";

await mock.module("@tanstack/react-router", () => ({
  Link: (props: ComponentProps<"a">) => <a href="/" {...props} />,
}));

const { SettingsSectionMenu } = await import("./settings-section-menu");
const { PageSidebarNav } = await import("../page-layout/page-sidebar-nav");
const { act, cleanup, fireEvent, render } = await import("@testing-library/react");
const { UserRound } = await import("lucide-react");

afterEach(cleanup);

test.each(["menu", "sidebar"])(
  "%s keeps Apps focused when the workspace name loads",
  async (mode) => {
    function navigation(name: string) {
      const groups = [
        {
          label: "Account",
          items: [{ key: "profile", label: "Profile", icon: UserRound, link: {} }],
        },
        { label: name, items: [{ key: "apps", label: "Apps", icon: UserRound, link: {} }] },
      ];
      return mode === "menu" ? (
        <SettingsSectionMenu groups={groups} />
      ) : (
        <PageSidebarNav label="Settings sections" groups={groups} />
      );
    }
    const view = render(navigation("Organization"));
    if (mode === "menu") fireEvent.keyDown(view.getByRole("button"), { key: "Enter" });
    const role = mode === "menu" ? "menuitem" : "link";
    const apps = await view.findByRole(role, { name: "Apps" });
    act(() => apps.focus());
    view.rerender(navigation("Account"));
    expect(document.activeElement).toBe(view.getByRole(role, { name: "Apps" }));
  },
);
