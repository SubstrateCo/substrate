/**
 * Bump on every change to the external guidance text: the policy, the server instructions, the
 * substitutions and the skills they adapt. Guidance is stateless and an assistant reads it again
 * when it connects, so there is no change log and no rotation.
 */
export const EXTERNAL_GUIDANCE_VERSION = 1;
