/**
 * A local stand-in for the skills.sh search API, so E2E runs never call the live service.
 * The names and sources are fixtures that do not exist in the real catalog.
 */
const results = new Map([
  [
    "web-design",
    [
      { name: "stub-web-design-review", source: "substrate-e2e/catalog-fixtures", installs: 980 },
      { name: "stub-layout-audit", source: "substrate-e2e/catalog-fixtures", installs: 34 },
    ],
  ],
]);

export function startSkillsCatalogStub() {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname !== "/api/search") return new Response(null, { status: 404 });
      return Response.json({ skills: results.get(url.searchParams.get("q") ?? "") ?? [] });
    },
  });
}
