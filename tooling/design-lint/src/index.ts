import { noDescendantRestyle } from "./rules/no-descendant-restyle.ts";
import { noLayoutOverrides } from "./rules/no-layout-overrides.ts";
import { noNativeDateInput } from "./rules/no-native-date-input.ts";
import { noNativeElement } from "./rules/no-native-element.ts";
import { noRawErrorMessage } from "./rules/no-raw-error-message.ts";
import { noTooltipOnToggleItem } from "./rules/no-tooltip-on-toggle-item.ts";

export default {
  meta: { name: "design" },
  rules: {
    "no-descendant-restyle": noDescendantRestyle,
    "no-layout-overrides": noLayoutOverrides,
    "no-native-date-input": noNativeDateInput,
    "no-native-element": noNativeElement,
    "no-raw-error-message": noRawErrorMessage,
    "no-tooltip-on-toggle-item": noTooltipOnToggleItem,
  },
};
