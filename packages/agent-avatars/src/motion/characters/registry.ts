import type { AvatarBody } from "../../config/presets.ts";
import { blob } from "./blob.ts";
import type { BodyCharacter } from "./character.ts";
import { circle } from "./circle.ts";
import { cloud } from "./cloud.ts";
import { clover } from "./clover.ts";
import { crystal } from "./crystal.ts";
import { diamond } from "./diamond.ts";
import { drop } from "./drop.ts";
import { egg } from "./egg.ts";
import { flower } from "./flower.ts";
import { gear } from "./gear.ts";
import { heart } from "./heart.ts";
import { hexagon } from "./hexagon.ts";
import { pill } from "./pill.ts";
import { prism } from "./prism.ts";
import { shield } from "./shield.ts";
import { snowflake } from "./snowflake.ts";
import { squircle } from "./squircle.ts";
import { star } from "./star.ts";

/** Lumen moves through `LumenMotion`, so its character is empty. */
export const CHARACTERS: Record<AvatarBody, BodyCharacter> = {
  circle,
  squircle,
  pill,
  blob,
  drop,
  hexagon,
  prism,
  heart,
  snowflake,
  crystal,
  cloud,
  star,
  clover,
  shield,
  flower,
  egg,
  diamond,
  gear,
  ghost: { motions: cloud.motions, springs: cloud.springs },
  lumen: {},
};
