import {
  googleWorkspaceConnection,
  googleWorkspaceProducts,
  googleWorkspacePolicy,
  classifyGoogleWorkspaceTool,
  selectedGoogleWorkspaceServices,
  type GoogleWorkspaceService,
} from "./google";
import { createManagedConnection } from "./input";
import { expect, test } from "bun:test";

const input = {
  tier: "workspace" as const,
  clientId: "google-client",
  secret: "client-secret",
  services: ["gmail", "sheets"] as const,
};
const connection = () => googleWorkspaceConnection({ ...input, services: [...input.services] });

test("one Google connection requests only selected read scopes and starts with no approved tools", () => {
  const result = createManagedConnection.parse(connection());
  expect(selectedGoogleWorkspaceServices(result)).toEqual(["gmail", "sheets"]);
  expect(result.tools).toEqual([]);
  expect(result.oauth?.scopes).toEqual([
    "openid",
    "email",
    ...googleWorkspaceProducts.gmail.scopes,
    ...googleWorkspaceProducts.sheets.scopes,
  ]);
});

test("Google service selection must be nonempty and unique", () => {
  const selections: GoogleWorkspaceService[][] = [[], ["gmail", "gmail"]];
  for (const services of selections) {
    expect(() => googleWorkspaceConnection({ ...input, services })).toThrow();
  }
});

test("rejects provider substitution, write scopes, unselected tools, and missing client secrets", () => {
  const valid = connection();
  for (const change of [
    { endpoint: "https://attacker.example/mcp" },
    { secret: undefined },
    { oauth: { ...valid.oauth!, tokenUrl: "https://attacker.example/token" } },
    {
      oauth: {
        ...valid.oauth!,
        scopes: [...valid.oauth!.scopes, "https://www.googleapis.com/auth/gmail.modify"],
      },
    },
    { tools: ["gmail.send_message"] },
    { tools: ["drive.search_files"] },
  ])
    expect(createManagedConnection.safeParse({ ...valid, ...change }).success).toBe(false);
  expect(
    createManagedConnection.safeParse({
      ...valid,
      tools: ["gmail.get_message", "sheets.get_values"],
    }).success,
  ).toBe(true);
});

test("new arbitrary OAuth registrations are rejected", () => {
  expect(
    createManagedConnection.safeParse({
      ...connection(),
      endpoint: "https://custom.example/mcp",
      oauth: {
        clientId: "client",
        authorizationUrl: "https://custom.example/auth",
        tokenUrl: "https://custom.example/token",
        scopes: ["read"],
      },
    }).success,
  ).toBe(false);
});

test("Google OAuth cannot bypass the account flow through an individual product", () => {
  const stored = {
    ...connection(),
    endpoint: googleWorkspaceProducts.sheets.endpoint,
    tools: ["get_values"],
    oauth: { ...connection().oauth!, scopes: googleWorkspaceProducts.sheets.scopes },
  };
  expect(() => selectedGoogleWorkspaceServices(stored)).toThrow("Workspace");
  expect(
    selectedGoogleWorkspaceServices({ ...stored, auth: "bearer", oauth: undefined }),
  ).toBeUndefined();
});

test("writes require the matching product and an exact reviewed scope bundle", () => {
  const write = googleWorkspaceConnection({
    ...input,
    services: ["gmail", "docs"],
    access: "write",
  });
  const policy = googleWorkspacePolicy({ services: ["gmail", "docs"], access: "write" });
  expect(policy.tools).toContain("gmail.send_message");
  expect(policy.tools).toContain("docs.update_doc");
  expect(policy.tools).not.toContain("gmail.create_filter");
  expect(selectedGoogleWorkspaceServices({ ...write, tools: policy.tools })).toEqual([
    "gmail",
    "docs",
  ]);
  expect(
    classifyGoogleWorkspaceTool(googleWorkspaceProducts.gmail.endpoint, "gmail.send_message"),
  ).toBe("write");
  expect(
    classifyGoogleWorkspaceTool(googleWorkspaceProducts.chat.endpoint, "gmail.send_message"),
  ).toBeUndefined();
  expect(() =>
    selectedGoogleWorkspaceServices({
      ...write,
      oauth: { ...write.oauth!, scopes: write.oauth!.scopes.filter((s) => s !== "openid") },
    }),
  ).toThrow();
});

test("custom tool namespaces do not identify a Google connection", () => {
  const custom = {
    name: "Custom",
    tier: "personal",
    endpoint: "https://custom.example/mcp",
    auth: "none",
    tools: ["drive.search", "sheets.read"],
  };
  expect(selectedGoogleWorkspaceServices(custom)).toBeUndefined();
  expect(createManagedConnection.safeParse(custom).success).toBe(true);
});

test("the logical Workspace identity cannot use non-Google authentication", () => {
  for (const auth of ["none", "bearer", "header"]) {
    expect(() => selectedGoogleWorkspaceServices({ ...connection(), auth })).toThrow(
      "Google Workspace",
    );
  }
});
