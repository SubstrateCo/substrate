import { iconButtonName } from "./rules/icon-buttons.ts";
import { noAdhocControl } from "./rules/no-adhoc-control.ts";
import { noAdhocDateFormat } from "./rules/no-adhoc-date-format.ts";
import { noAdhocRowActions } from "./rules/no-adhoc-row-actions.ts";
import { noDecorativeClass } from "./rules/no-decorative-class.ts";
import { noDescendantRestyle } from "./rules/no-descendant-restyle.ts";
import { noDirectActorAvatar } from "./rules/no-direct-actor-avatar.ts";
import { noNativeDateInput } from "./rules/no-native-date-input.ts";
import { noNativeElement } from "./rules/no-native-element.ts";
import { noRawErrorMessage } from "./rules/no-raw-error-message.ts";
import { noTooltipOnToggleItem } from "./rules/no-tooltip-on-toggle-item.ts";
import { routeOwnedPageFrame } from "./rules/route-owned-page-frame.ts";
import { scopedDisable } from "./suppressions.ts";

export default {
  meta: { name: "design" },
  rules: {
    "scoped-disable": scopedDisable,
    "icon-button-name": iconButtonName,
    "no-adhoc-control": noAdhocControl,
    "no-adhoc-date-format": noAdhocDateFormat,
    "no-adhoc-row-actions": noAdhocRowActions,
    "no-decorative-class": noDecorativeClass,
    "no-descendant-restyle": noDescendantRestyle,
    "no-direct-actor-avatar": noDirectActorAvatar,
    "no-native-date-input": noNativeDateInput,
    "no-native-element": noNativeElement,
    "no-raw-error-message": noRawErrorMessage,
    "no-tooltip-on-toggle-item": noTooltipOnToggleItem,
    "route-owned-page-frame": routeOwnedPageFrame,
  },
};
