import { z } from "zod";

export const rpcParams = z.object({
  protocolVersion: z.string().optional(),
  name: z.string().optional(),
});

export const rpcRequest = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: rpcParams.optional(),
});

export async function readFixtureRequest<T extends z.infer<typeof rpcRequest>>(
  request: Request,
  name: string,
  schema: z.ZodType<T>,
) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const message = schema.safeParse(await request.json());
  if (!message.success) return new Response(null, { status: 400 });
  const { id, method, params } = message.data;
  if (id === undefined) return new Response(null, { status: 202 });
  const result = (data: z.infer<ReturnType<typeof z.json>>) =>
    Response.json({ jsonrpc: "2.0", id, result: data });
  if (method === "initialize")
    return result({
      protocolVersion: params?.protocolVersion ?? "2025-03-26",
      capabilities: { tools: {} },
      serverInfo: { name, version: "1.0.0" },
    });
  const unknownMethod = () =>
    Response.json({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: "Unknown method" },
    });
  return { message: message.data, result, unknownMethod };
}
