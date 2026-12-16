import "@/components/test-support";
import { render } from "@testing-library/react";
import { expect, test } from "bun:test";

const { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription, EmptyContent } =
  await import("@/components/ui/empty");

test.each([Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription, EmptyContent])(
  "%p rejects styling passed through a prop spread",
  (Component) => {
    const props = {
      variant: "icon" as const,
      className: "hidden",
      // oxlint-disable-next-line shadcn/no-inline-styles -- Verify that caller styling cannot bypass the primitive.
      style: { display: "none" },
      "aria-label": "Empty projects",
    };
    const view = render(<Component {...props}>No projects yet</Component>);
    const element = view.getByLabelText("Empty projects");

    expect(element.classList.contains("hidden")).toBe(false);
    expect(element.getAttribute("style")).toBeNull();
    expect(element.textContent).toBe("No projects yet");
  },
);
