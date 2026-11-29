import { cva } from "class-variance-authority";

// oxlint-disable-next-line design/no-decorative-class -- Semibold is reserved for the reasons below.
const semibold = "font-semibold";

/** Semibold text, reserved for unread items, message authors, and initials. */
export const emphasisVariants = cva("", {
  variants: {
    reason: { unread: semibold, author: semibold, initials: semibold },
  },
});
