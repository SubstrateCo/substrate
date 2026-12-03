/** True in a preload's main frame when it shows the renderer origin that main passed in. */
export function isTrustedFrame() {
  const origin = process.argv
    .find((value) => value.startsWith("--substrate-origin="))
    ?.slice("--substrate-origin=".length);
  return process.isMainFrame && window.location.origin === origin;
}
