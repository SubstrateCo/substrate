import { z } from "zod";

/** Bump only when a released client can no longer use the API safely. */
export const apiProtocol = 1;
export const apiProtocolHeader = "X-Substrate-API-Protocol";
export const compatibilityPath = "/api/compatibility";
export const incompatibleClientCode = "CLIENT_INCOMPATIBLE";

export const compatibilityPolicySchema = z.object({
  supportedProtocols: z.array(z.number().int().positive()).min(1),
});
export type CompatibilityPolicy = z.infer<typeof compatibilityPolicySchema>;

export function sameCompatibilityPolicy(a: CompatibilityPolicy, b: CompatibilityPolicy) {
  return (
    a.supportedProtocols.length === b.supportedProtocols.length &&
    a.supportedProtocols.every((id, i) => id === b.supportedProtocols[i])
  );
}

export const compatibilityPolicy: CompatibilityPolicy = {
  supportedProtocols: [apiProtocol],
};

export function supportsApiProtocol(policy: CompatibilityPolicy, protocol: number): boolean {
  return policy.supportedProtocols.includes(protocol);
}

export function isSupportedApiProtocol(value: string | undefined | null): boolean {
  return compatibilityPolicy.supportedProtocols.some((protocol) => value === String(protocol));
}

export function compatibilityFailure(policy: CompatibilityPolicy = compatibilityPolicy) {
  return {
    success: false as const,
    error: {
      code: incompatibleClientCode,
      message: "This client and the server use incompatible API versions.",
      userMessage: "Update the app to continue.",
      compatibility: policy,
    },
  };
}

export function isProductApiPath(pathname: string): boolean {
  return ["/api/v1", "/api/mobile"].some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

const compatibilityFailureSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.literal(incompatibleClientCode),
    compatibility: compatibilityPolicySchema,
  }),
});

export async function readCompatibilityFailure(
  response: Response,
): Promise<CompatibilityPolicy | null> {
  if (response.status !== 409) return null;
  try {
    const result = compatibilityFailureSchema.safeParse(await response.clone().json());
    return result.success ? result.data.error.compatibility : null;
  } catch {
    return null;
  }
}

type CompatibilityFetch = (
  input: Parameters<typeof fetch>[0],
  init?: RequestInit,
) => Promise<Response>;

/** Stamp first-party business calls, without changing auth or signed storage requests. */
export function createCompatibilityFetch(
  fetcher: CompatibilityFetch,
  options: {
    onIncompatible?: (policy: CompatibilityPolicy) => void;
    blocked?: () => CompatibilityPolicy | null;
  } = {},
): typeof fetch {
  const wrapped: CompatibilityFetch = async (input, init) => {
    const address = input instanceof Request ? input.url : String(input);
    if (!isProductApiPath(new URL(address, "https://substrate.invalid").pathname)) {
      return fetcher(input, init);
    }
    const blocked = options.blocked?.();
    if (blocked) {
      return Response.json(compatibilityFailure(blocked), {
        status: 409,
        headers: { "Cache-Control": "no-store" },
      });
    }
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    headers.set(apiProtocolHeader, String(apiProtocol));
    const response = await fetcher(input, { ...init, headers });
    if (options.onIncompatible) {
      const policy = await readCompatibilityFailure(response);
      if (policy) options.onIncompatible(policy);
    }
    return response;
  };
  return Object.assign(wrapped, globalThis.fetch);
}
