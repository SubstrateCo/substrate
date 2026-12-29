/** Replaced by the compile script; source runs never infer compilation from virtual paths. */
declare const SUBSTRATE_DEVICE_COMPILED: boolean;
export const compiledExecutable =
  typeof SUBSTRATE_DEVICE_COMPILED !== "undefined" && SUBSTRATE_DEVICE_COMPILED;
