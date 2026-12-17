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

/**
 * What the agent host keeps for one account: native sessions, turn attempts, transcripts,
 * handoffs, MCP connections and their encrypted secrets, and working folders. The server owns sessions, work items and turns.
 * Every operation runs in its own transaction, one at a time.
 */
export class AgentWorkStore {
  readonly nativeSessions: ReturnType<typeof nativeSessionRepository>;
  readonly turnRuns: ReturnType<typeof turnRunRepository>;
  readonly events: ReturnType<typeof eventRepository>;
  readonly handoffs: ReturnType<typeof handoffRepository>;
  readonly memories: ReturnType<typeof memoryRepository>;
  readonly memoryReflections: ReturnType<typeof memoryReflectionRepository>;
  readonly mcpConnections: ReturnType<typeof mcpConnectionRepository>;
  readonly workspaces: ReturnType<typeof workspaceRepository>;
  readonly close: () => void;

  private constructor(run: RunTransaction, close: () => void) {
    this.nativeSessions = nativeSessionRepository(run);
    this.turnRuns = turnRunRepository(run);
    this.events = eventRepository(run);
    this.handoffs = handoffRepository(run);
    this.memoryReflections = memoryReflectionRepository(run);
    this.memories = memoryRepository(run, this.memoryReflections.invalidate);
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
