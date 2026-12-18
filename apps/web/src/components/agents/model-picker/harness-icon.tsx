import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import antigravity from "./icons/antigravity.svg";
import claude from "./icons/claude.svg";
import codex from "./icons/codex.svg";
import opencodeDark from "./icons/opencode-dark.svg";
import opencodeLight from "./icons/opencode-light.svg";
import { Image } from "@/components/ui/image";

const icons = { antigravity, claude, codex };

export function HarnessIcon({
  harness,
  compact = false,
}: {
  harness: HarnessKind;
  compact?: boolean;
}) {
  const size = compact ? "size-3" : "size-4";
  const mark =
    harness === "opencode" ? (
      <span aria-hidden="true" className={`${size} shrink-0`}>
        <Image src={opencodeLight} darkSrc={opencodeDark} layout="fill" fit="contain" />
      </span>
    ) : (
      <span className={`block ${size} shrink-0 ${harness === "claude" ? "" : "dark:invert"}`}>
        <Image src={icons[harness]} layout="fill" fit="contain" />
      </span>
    );
  if (compact) return mark;
  return (
    <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center">
      {mark}
    </span>
  );
}
