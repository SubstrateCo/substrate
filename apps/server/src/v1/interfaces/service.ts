import type {
  InterfaceSnapshot,
  InterfaceSummary,
  InterfaceDefinition,
} from "@substrate/contracts/interfaces";
import { AccessDeniedError, AppDisabledError, ValidationError } from "@substrate/database";

import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError } from "../../shared/service-result";
import { InterfaceRenderError } from "./runtime/limits";
import { renderInterface } from "./runtime/render";
import { Effect, Option, Schema, Stream } from "effect";

class SourcePageError extends Schema.TaggedError<
  SourcePageError,
  { readonly brand: unique symbol }
>()("SourcePageError", { cause: Schema.Defect() }) {}

// Pick the public header explicitly. Neither the script nor source IDs belong in snapshots.
export function summary({
  interfaceId,
  name,
  description,
  version,
}: InterfaceSummary): InterfaceSummary {
  return { interfaceId, name, description, version };
}

type Source = InterfaceDefinition["sources"][number];
function readSource(
  tables: Pick<WorkspaceScope["repositories"]["tables"], "query">,
  source: Source,
  budget: { bytes: number; rows: number },
) {
  type Position = { cursor: string; schemaVersion: number } | undefined;
  async function readPage(position: Position) {
    const page = await tables.query({
      tableId: source.tableId,
      columnIds: source.columns,
      filters: [],
      sort: null,
      limit: 100,
      cursor: position?.cursor,
    });
    if (position && position.schemaVersion !== page.schemaVersion)
      throw new ServiceError("CONFLICT", "A source changed. Refresh this interface.");
    const rows = page.rows.map(({ entityId, values }) => {
      const row = { rowId: entityId, values };
      budget.bytes -= Buffer.byteLength(JSON.stringify(row));
      if (--budget.rows < 0 || budget.bytes < 0)
        throw new ServiceError("PAYLOAD_TOO_LARGE", "This interface needs a smaller data source.");
      return row;
    });
    const next = page.nextCursor
      ? Option.some({ cursor: page.nextCursor, schemaVersion: page.schemaVersion })
      : Option.none();
    return [rows, next] as const;
  }
  return Stream.paginate(undefined, (position: Position) =>
    Effect.tryPromise({
      try: () => readPage(position),
      catch: (cause) => new SourcePageError({ cause }),
    }),
  ).pipe(
    Stream.runCollect,
    Effect.catch((error) => Effect.die(error.cause)),
    Effect.runPromise,
  );
}

export async function snapshot(
  scope: WorkspaceScope,
  interfaceId: string,
): Promise<InterfaceSnapshot> {
  const { detail, canShare } = await scope.repositories.interfaces.forViewer(interfaceId);
  const { data, unavailableSources } = await loadInterfaceData(
    scope.repositories.tables,
    detail.definition,
  );
  const root = await renderDefinition(detail.definition, data);
  return { ...summary(detail), root, unavailableSources, canShare };
}

export async function loadInterfaceData(
  tables: Pick<WorkspaceScope["repositories"]["tables"], "query">,
  definition: InterfaceDefinition,
) {
  const data: Record<string, unknown[]> = {};
  const unavailableSources: string[] = [];
  const budget = { bytes: 900000, rows: 2000 };
  for (const source of definition.sources) {
    try {
      data[source.key] = await readSource(tables, source, budget);
    } catch (error) {
      if (!(
        error instanceof AccessDeniedError ||
        error instanceof AppDisabledError ||
        error instanceof ValidationError
      ))
        throw error;
      if (!source.optional)
        throw new ServiceError(
          "FORBIDDEN",
          "A required data source is unavailable. Ask the owner to review access.",
        );
      unavailableSources.push(source.key);
    }
  }
  return { data, unavailableSources };
}

export async function renderDefinition(
  definition: InterfaceDefinition,
  data: Record<string, unknown[]>,
) {
  try {
    return await renderInterface(definition, data);
  } catch (error) {
    if (!(error instanceof InterfaceRenderError)) throw error;
    if (error.code === "busy" || error.code === "unavailable")
      throw new ServiceError(
        "SERVICE_UNAVAILABLE",
        "Interface rendering is unavailable. Try again later.",
      );
    throw new ServiceError(
      "INVALID_INPUT",
      "The interface could not be rendered. Ask the author to check its definition.",
    );
  }
}
