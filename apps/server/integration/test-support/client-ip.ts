/** Give each simulated client its own rate-limit identity in the local trusted-proxy setup. */
export function testClientHeaders() {
  const id = crypto.randomUUID().replaceAll("-", "");
  return { "x-real-ip": `fd00:${id.slice(0, 4)}:${id.slice(4, 8)}:${id.slice(8, 12)}::1` };
}
