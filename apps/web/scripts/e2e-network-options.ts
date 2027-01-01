export function networkCaptureOptions(args: string[], env: NodeJS.ProcessEnv) {
  const enabled = args.includes("--capture-network") || env.E2E_CAPTURE_NETWORK === "1";
  return {
    enabled,
    args: args.filter((arg) => arg !== "--capture-network"),
  };
}
