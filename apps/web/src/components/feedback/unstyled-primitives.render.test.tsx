import "@/components/test-support";
import { render } from "@testing-library/react";
import { expect, test } from "bun:test";

const { DialogHeader } = await import("@/components/ui/dialog");
const { FieldError, FieldLegend } = await import("@/components/ui/field");
const { Kbd } = await import("@/components/ui/kbd");
const { NativeSelect, NativeSelectOption } = await import("@/components/ui/native-select");
const { RadioGroup, RadioGroupItem } = await import("@/components/ui/radio-group");
const { InputOTP, InputOTPGroup, InputOTPSlot, InputOTPSeparator } =
  await import("@/components/ui/input-otp");

const styling = {
  className: "hidden",
  // oxlint-disable-next-line shadcn/no-inline-styles -- Verify that caller styling cannot bypass the primitive.
  style: { display: "none" },
  "aria-label": "Restricted styling",
};

test.each([DialogHeader, FieldError, FieldLegend, Kbd])(
  "%p rejects styling passed through a prop spread",
  (Component) => {
    const view = render(<Component {...styling}>Review details</Component>);
    const element = view.getByLabelText("Restricted styling");
    expect(element.classList.contains("hidden")).toBe(false);
    expect(element.getAttribute("style")).toBeNull();
    expect(element.textContent).toBe("Review details");
  },
);

test("NativeSelectOption rejects styling passed through a prop spread", () => {
  const view = render(
    <NativeSelect>
      <NativeSelectOption {...styling} value="review">
        Review details
      </NativeSelectOption>
    </NativeSelect>,
  );
  const element = view.getByLabelText("Restricted styling");
  expect(element.classList.contains("hidden")).toBe(false);
  expect(element.getAttribute("style")).toBeNull();
  expect(element.getAttribute("value")).toBe("review");
});

test("RadioGroupItem rejects styling passed through a prop spread", () => {
  const view = render(
    <RadioGroup>
      <RadioGroupItem {...styling} value="review" />
    </RadioGroup>,
  );
  const element = view.getByLabelText("Restricted styling");
  expect(element.classList.contains("hidden")).toBe(false);
  expect(element.getAttribute("style")).toBeNull();
  expect(element.getAttribute("value")).toBe("review");
});

test("InputOTP rejects styling props including its container override", () => {
  const props = {
    ...styling,
    containerClassName: "hidden",
    maxLength: 4,
    readOnly: true,
    value: "ABCD",
    children: <span>Code</span>,
  };
  const view = render(<InputOTP {...props} />);
  const element = view.getByLabelText("Restricted styling");
  expect(element.classList.contains("hidden")).toBe(false);
  expect(element.parentElement?.classList.contains("hidden")).toBe(false);
  expect(element.style.display).not.toBe("none");
  expect(view.getByDisplayValue("ABCD")).toBe(element);
});

test.each([InputOTPGroup, InputOTPSeparator])(
  "%p rejects styling passed through a prop spread",
  (Component) => {
    const view = render(<Component {...styling} />);
    const element = view.getByLabelText("Restricted styling");
    expect(element.classList.contains("hidden")).toBe(false);
    expect(element.getAttribute("style")).toBeNull();
  },
);

test("InputOTPSlot rejects styling passed through a prop spread", async () => {
  const { OTPInputContext } = await import("input-otp");
  const view = render(
    <OTPInputContext
      value={{
        isFocused: false,
        isHovering: false,
        slots: [{ char: "A", placeholderChar: null, isActive: false, hasFakeCaret: false }],
      }}
    >
      <InputOTPSlot {...styling} index={0} />
    </OTPInputContext>,
  );
  const element = view.getByLabelText("Restricted styling");
  expect(element.classList.contains("hidden")).toBe(false);
  expect(element.getAttribute("style")).toBeNull();
  expect(element.textContent).toBe("A");
});
