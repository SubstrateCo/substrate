import { DialogHeader } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

afterEach(cleanup);

test.each([DialogHeader, FieldError])(
  "%p rejects styling passed through a prop spread",
  (Component) => {
    const props = {
      className: "hidden",
      // oxlint-disable-next-line shadcn/no-inline-styles -- Verify that caller styling cannot bypass the primitive.
      style: { display: "none" },
      "aria-label": "Restricted styling",
    };
    const view = render(<Component {...props}>Review details</Component>);
    const element = view.getByLabelText("Restricted styling");
    expect(element.classList.contains("hidden")).toBe(false);
    expect(element.getAttribute("style")).toBeNull();
    expect(element.textContent).toBe("Review details");
  },
);
