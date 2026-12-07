/** The web `PersonAvatar` and `ActorAvatar` sizes: 20, 24, 32, 36 and 40dp. */
export const AVATAR_SIZES = {
  xs: { px: 20, box: "size-5" },
  sm: { px: 24, box: "size-6" },
  md: { px: 32, box: "size-8" },
  lg: { px: 36, box: "size-9" },
  xl: { px: 40, box: "size-10" },
} as const;

export type AvatarSize = keyof typeof AVATAR_SIZES;
