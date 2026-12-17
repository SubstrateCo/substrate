import { cva } from "class-variance-authority";

const semibold = "font-semibold";

/** Semibold text, reserved for unread items, message authors, and initials. */
export const emphasisVariants = cva("", {
  variants: {
    reason: { unread: semibold, author: semibold, initials: semibold },
  },
});
