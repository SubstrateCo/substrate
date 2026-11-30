import { openLocalDatabase, serialTransactions, type RunTransaction } from "../database.ts";
import { eventRepository } from "./events.ts";
import { handoffRepository } from "./handoffs.ts";
import { mcpConnectionRepository } from "./mcp-connections.ts";
import { nativeSessionRepository } from "./native-sessions.ts";
import { turnRunRepository } from "./turn-runs.ts";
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
  readonly mcpConnections: ReturnType<typeof mcpConnectionRepository>;
  readonly workspaces: ReturnType<typeof workspaceRepository>;
  readonly close: () => void;

  private constructor(run: RunTransaction, close: () => void) {
    this.nativeSessions = nativeSessionRepository(run);
    this.turnRuns = turnRunRepository(run);
    this.events = eventRepository(run);
    this.handoffs = handoffRepository(run);
    this.mcpConnections = mcpConnectionRepository(run);
    this.workspaces = workspaceRepository(run);
    this.close = close;
  }

  static async open(path: string, migrationsDirectory?: string): Promise<AgentWorkStore> {
    const { database, close } = await openLocalDatabase(path, migrationsDirectory);
    return new AgentWorkStore(serialTransactions(database), close);
  }
}
