import { resetDatabase, superviseServers } from "./api-servers";
import { offlineBillingEnvironment } from "./offline-billing";
import { startSkillsCatalogStub } from "./skills-catalog-stub";
import { testEnvironment } from "./test-environment";

// Starts one API server for each E2E stack, all on one database. One Bun server saturates its
// single JavaScript thread under the suite's load, so Playwright workers spread over the stacks.
// E2E_API_URLS and E2E_WEB_URLS list the stacks in the same order; each server trusts and links
// to the web origin of its own stack.
const connectionString = process.env.DATABASE_URL;
if (!connectionString || !new URL(connectionString).pathname.endsWith("_e2e_test"))
  throw new Error("E2E requires a dedicated database ending in _e2e_test.");
if (process.env.NODE_ENV !== "test") throw new Error("E2E requires NODE_ENV=test.");

const apiURLs = (process.env.E2E_API_URLS ?? process.env.SUBSTRATE_API_URL ?? "").split(",");
const webURLs = (process.env.E2E_WEB_URLS ?? process.env.SUBSTRATE_WEB_URL ?? "").split(",");
if (apiURLs.length !== webURLs.length || apiURLs.some((url) => !URL.canParse(url)))
  throw new Error("E2E_API_URLS and E2E_WEB_URLS must list one origin for each stack.");

// The dedicated E2E servers never reuse a running server or the unit-test database.
await resetDatabase(connectionString);

// Every server uses the local catalog, and never looks up or fetches the public pages that
// specs link to.
const catalog = startSkillsCatalogStub();
const provider = await recordingUpstream();
const realtimeChannel = `${process.env.REALTIME_CHANNEL}:e2e:${crypto.randomUUID()}`;
const servers = apiURLs.map((apiURL, index) =>
  Bun.spawn(["bun", "--preload", "./scripts/integration-mcp-egress.ts", "src/main.ts"], {
    cwd: `${import.meta.dir}/..`,
    env: {
      ...process.env,
      ...testEnvironment,
      ...offlineBillingEnvironment,
      SERVER_PORT: new URL(apiURL).port,
      SUBSTRATE_API_URL: apiURL,
      SUBSTRATE_WEB_URL: webURLs[index],
      SUBSTRATE_CLIENT_IP_SOURCE: "railway",
      REALTIME_CHANNEL: realtimeChannel,
      SKILLS_CATALOG_URL: catalog.url.origin,
      E2E_MCP_PORT: new URL(provider.origin).port,
      SUBSTRATE_FETCH_LINK_TITLES: "0",
      SUBSTRATE_E2E_FAST_AUTH: "1",
      SUBSTRATE_E2E_FAST_SEED: "1",
      SUBSTRATE_E2E_MEETING_RING_LIFETIME_MS: "14000",
      SUBSTRATE_E2E_MEETING_SWEEP_MS: "500",
    },
    stdout: "inherit",
    stderr: "inherit",
  }),
);
await superviseServers(servers, apiURLs, "E2E");
console.log(`E2E API ready on ${apiURLs.join(",")}`);
import { recordingUpstream } from "../integration/mcp/recording-upstream";
