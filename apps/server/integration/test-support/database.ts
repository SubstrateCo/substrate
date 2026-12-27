export function integrationDatabaseURL(value = process.env.INTEGRATION_DATABASE_URL) {
  const url = value && URL.parse(value);
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.pathname.endsWith("_e2e_test")
  )
    throw new Error("Fixtures require a dedicated integration database.");
  return url.href;
}
