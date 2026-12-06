import { permissionLevels } from "../access/levels.ts";
import { organizationId } from "../workspace.ts";
import { z } from "zod";

export const interfaceLimits = {
  elements: 300,
  children: 100,
  actions: 30,
  scriptBytes: 20_000,
  definitionBytes: 200_000,
  hosts: 10,
} as const;

const elementKey = z
  .string()
  .regex(
    /^[A-Za-z][\w-]{0,63}$/,
    "Use letters, digits, - and _ for element keys, starting with a letter.",
  );
const actionName = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]{0,39}$/, "Name script actions in camelCase, for example markDone.");
const script = z.string().trim().min(1).max(interfaceLimits.scriptBytes);
const json = z.record(z.string(), z.json());

/**
 * A host a script may fetch: an exact domain name or a `*.` wildcard for its subdomains. IP
 * addresses and single-label names such as localhost are refused.
 */
export const interfaceHost = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
    "Use a domain name such as api.example.com or *.example.com. IP addresses and localhost are not allowed.",
  );

export const interfaceElement = z.strictObject({
  type: z.string().min(1).max(50),
  props: json.default({}),
  children: z.array(elementKey).max(interfaceLimits.children).default([]),
  visible: z.json().optional(),
  on: json.optional(),
  repeat: z
    .strictObject({ statePath: z.string().min(1).max(200), key: z.string().max(100).optional() })
    .optional(),
  watch: json.optional(),
});
export type InterfaceElement = z.output<typeof interfaceElement>;

export const interfaceSpec = z.strictObject({
  root: elementKey,
  elements: z
    .record(elementKey, interfaceElement)
    .refine(
      (elements) => Object.keys(elements).length <= interfaceLimits.elements,
      `Use at most ${interfaceLimits.elements} elements.`,
    ),
  state: json.default({}),
});

export const interfaceScripts = z.strictObject({
  load: script.optional(),
  actions: z
    .record(actionName, script)
    .refine(
      (actions) => Object.keys(actions).length <= interfaceLimits.actions,
      `Use at most ${interfaceLimits.actions} script actions.`,
    )
    .default({}),
});

export const interfaceNetwork = z.strictObject({
  hosts: z
    .array(interfaceHost)
    .max(interfaceLimits.hosts)
    .refine((hosts) => new Set(hosts).size === hosts.length, "List each host once.")
    .default([]),
});

export const interfaceDefinition = z
  .strictObject({
    spec: interfaceSpec,
    scripts: interfaceScripts.default({ actions: {} }),
    network: interfaceNetwork.default({ hosts: [] }),
  })
  .refine(
    (value) => JSON.stringify(value).length <= interfaceLimits.definitionBytes,
    `Keep the definition under ${interfaceLimits.definitionBytes / 1000} KB.`,
  );
export type InterfaceDefinition = z.output<typeof interfaceDefinition>;

const name = z.string().trim().min(1).max(200);
const description = z.string().trim().max(1000);

export const createInterface = z.strictObject({
  requestId: z.uuid(),
  name,
  description: description.default(""),
  definition: interfaceDefinition,
  sourceMessageId: z.uuid().optional(),
});
export type CreateInterface = z.output<typeof createInterface>;

export const updateInterface = z.strictObject({
  requestId: z.uuid(),
  interfaceId: z.uuid(),
  expectedVersion: z.number().int().positive(),
  name: name.optional(),
  description: description.optional(),
  definition: interfaceDefinition.optional(),
});
export type UpdateInterface = z.output<typeof updateInterface>;

export const shareInterface = z.strictObject({
  requestId: z.uuid(),
  interfaceId: z.uuid(),
  actorEntityId: z.uuid(),
  level: z.enum(permissionLevels).nullable(),
});
export type ShareInterface = z.output<typeof shareInterface>;

/** Deletes an interface and its versions for good. Needs owner access. */
export const deleteInterface = z.strictObject({ interfaceId: z.uuid() });

export const interfaceList = z.object({ organizationId });
export const interfaceRequest = interfaceList.extend({ interfaceId: z.uuid() });

export const interfacesMutation = z.discriminatedUnion("action", [
  createInterface.extend({ organizationId, action: z.literal("createInterface") }),
  updateInterface.extend({ organizationId, action: z.literal("updateInterface") }),
  shareInterface.extend({ organizationId, action: z.literal("shareInterface") }),
  deleteInterface.extend({ organizationId, action: z.literal("deleteInterface") }),
]);
export type InterfacesWrite = z.input<typeof interfacesMutation>;
