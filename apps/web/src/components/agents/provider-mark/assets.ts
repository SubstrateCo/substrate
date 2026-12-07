import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import grokBot from "./icons/grok_bot.svg";
import muse from "./icons/muse.svg";
import openaiDotsDark from "./icons/openai_dots-dark.svg";
import openaiDotsLight from "./icons/openai_dots-light.svg";

/**
 * How to draw a provider's own mark:
 * - `dark`: a second file for dark mode; without it, `light` serves both modes.
 * - `invertInDark`: the file is one dark colour (`currentColor` renders black in an `<img>`), so
 *   dark mode inverts it, as `HarnessIcon` does for single-colour marks. The file stays unaltered.
 */
export type ProviderMarkAsset = { light: string; dark?: string; invertInDark?: boolean };

/**
 * The providers' official marks, used unaltered; never recolour, redraw or crop them. Each file's
 * source and terms are in `./icons/NOTICE`. A provider without an entry gets a neutral monogram.
 * To add one, put the provider's files in `./icons/` as `<provider>.svg`, or as
 * `<provider>-light.svg` and `<provider>-dark.svg`, record them in `./icons/NOTICE`, and add the
 * entry here.
 */
export const providerMarkAssets: Partial<Record<ExternalProvider, ProviderMarkAsset>> = {
  muse: { light: muse },
  grok_bot: { light: grokBot, invertInDark: true },
  openai_dots: { light: openaiDotsLight, dark: openaiDotsDark },
};
