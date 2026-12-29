import { createContext, useContext, useLayoutEffect, type ComponentProps } from "react";

import { appProviders } from "@/components/test-support";
import { Button } from "@/components/ui/button";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";
import { Slot } from "radix-ui";

type Popover = typeof import("@/components/ui/popover");
const OpenContext = createContext({ open: false, setOpen: (_open: boolean) => {} });
let shellMounts = 0;
// Measure our mounting policy without running floating-position layout in a simulated DOM.
await mock.module("@/components/ui/popover", () => ({
  Popover({ open = false, onOpenChange, children }: ComponentProps<Popover["Popover"]>) {
    return (
      <OpenContext.Provider value={{ open, setOpen: (next) => onOpenChange?.(next) }}>
        {children}
      </OpenContext.Provider>
    );
  },
  PopoverTrigger({ asChild: _asChild, ...props }: ComponentProps<Popover["PopoverTrigger"]>) {
    const { open, setOpen } = useContext(OpenContext);
    return <Slot.Root {...props} onClick={() => setOpen(!open)} />;
  },
  PopoverContent({ children }: ComponentProps<Popover["PopoverContent"]>) {
    const { open } = useContext(OpenContext);
    useLayoutEffect(() => {
      shellMounts++;
    }, []);
    return open ? children : null;
  },
}));

type Tooltip = typeof import("@/components/ui/tooltip");
await mock.module("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: ComponentProps<Tooltip["Tooltip"]>) => children,
  TooltipTrigger: ({ asChild: _asChild, ...props }: ComponentProps<Tooltip["TooltipTrigger"]>) => (
    <Slot.Root {...props} />
  ),
  TooltipContent: () => null,
  TooltipProvider: ({ children }: ComponentProps<Tooltip["TooltipProvider"]>) => children,
}));

const { EmojiPopover } = await import("./emoji-picker");
const Providers = await appProviders();
afterEach(() => {
  cleanup();
  shellMounts = 0;
});

test("arrow keys move the emoji grid's single tab stop with focus", () => {
  const view = render(
    <Providers>
      <EmojiPopover label="Add emoji" onSelect={() => {}}>
        <Button type="button">Add emoji</Button>
      </EmojiPopover>
    </Providers>,
  );
  fireEvent.click(view.getByRole("button", { name: "Add emoji" }));
  const options = view.container.querySelectorAll<HTMLButtonElement>("[data-emoji-option]");
  act(() => options[0]!.focus());
  fireEvent.keyDown(options[0]!, { key: "ArrowRight" });
  expect(document.activeElement).toBe(options[1]!);
  expect(options[0]!.tabIndex).toBe(-1);
  expect(options[1]!.tabIndex).toBe(0);
});

for (const intent of ["pointerEnter", "focus", "pointerDown"] as const) {
  test(`${intent} prepares the emoji shell without mounting the grid or remounting on first open`, () => {
    const picked: string[] = [];
    const view = render(
      <Providers>
        <EmojiPopover label="Add emoji" onSelect={(emoji) => picked.push(emoji)}>
          <Button type="button">Add emoji</Button>
        </EmojiPopover>
      </Providers>,
    );
    const trigger = view.getByRole("button", { name: "Add emoji" });
    expect(shellMounts).toBe(0);

    fireEvent[intent](trigger);
    expect(shellMounts).toBe(1);
    expect(view.queryByRole("searchbox", { name: "Search emoji" })).toBeNull();
    expect(document.querySelectorAll("[data-emoji-option]").length).toBe(0);

    fireEvent.click(trigger);
    expect(shellMounts).toBe(1);
    fireEvent.click(view.getByRole("button", { name: "rocket ship launch" }));
    expect(picked).toEqual(["🚀"]);
    expect(view.queryByRole("searchbox", { name: "Search emoji" })).toBeNull();
  });
}
