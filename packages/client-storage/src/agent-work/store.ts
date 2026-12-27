import {
  openLocalDatabase,
  serialTransactions,
  type RunTransaction,
  type StatementObserver,
} from "../database.ts";
import { handoffRepository } from "./handoffs.ts";
import { mcpConnectionRepository } from "./mcp-connections.ts";
import { memoryRepository } from "./memory/memories.ts";
import { memoryReflectionRepository } from "./memory/memory-reflections.ts";
import { nativeSessionRepository } from "./native-sessions.ts";
import { eventRepository } from "./turns/events.ts";
import { turnRunRepository } from "./turns/turn-runs.ts";
import { workspaceRepository } from "./workspaces.ts";

/** Host data for one account. Operations run one at a time, each in its own transaction. */
export class AgentWorkStore {
  readonly nativeSessions;
  readonly turnRuns;
  readonly events;
  readonly handoffs;
  readonly memories;
  readonly memoryReflections;
  readonly mcpConnections;
  readonly workspaces;
  readonly close: () => void;

  private constructor(run: RunTransaction, close: () => void) {
    const { invalidateUsage, ...events } = eventRepository(run);
    this.events = events;
    this.nativeSessions = nativeSessionRepository(run, invalidateUsage);
    this.turnRuns = turnRunRepository(run, invalidateUsage);
    this.handoffs = handoffRepository(run);
    const { invalidate, ...memoryReflections } = memoryReflectionRepository(run);
    this.memoryReflections = memoryReflections;
    this.memories = memoryRepository(run, invalidate);
    this.mcpConnections = mcpConnectionRepository(run);
    this.workspaces = workspaceRepository(run);
    this.close = close;
  }

  static async open(
    path: string,
    migrationsDirectory?: string,
    observe?: StatementObserver,
  ): Promise<AgentWorkStore> {
    const { database, close } = await openLocalDatabase(path, migrationsDirectory, observe);
    return new AgentWorkStore(serialTransactions(database), close);
  }
}
