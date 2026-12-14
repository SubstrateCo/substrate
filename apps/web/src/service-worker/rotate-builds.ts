/** Only the sole, current renderer can vouch that no older tab needs lazy chunks. */
export async function rotateBuilds(
  storage: Pick<CacheStorage, "keys" | "delete">,
  active: string,
  safeToRotate: () => Promise<boolean>,
) {
  const prefix = "substrate-precache-v2-";
  if (!active.startsWith(prefix)) return;
  const names = await storage.keys();
  if (!names.includes(active)) return;
  const obsolete = names.filter((name) => name.startsWith(prefix) && name !== active);
  if (!obsolete.length || !(await safeToRotate())) return;
  await Promise.all(obsolete.map((name) => storage.delete(name)));
}
