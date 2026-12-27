# Desktop application

## Tests

- Skip primitive Zod type checks and Electron defaults. For discovery and bridge input, isolate the unsafe value. A token with a header break must meet the length rule so the test detects a missing character check.

## Agent work

- The agent host loop lives in `@substrate/agent-host` (`packages/agent-host`); follow its `AGENTS.md`. `src/agents/` keeps only the Electron wiring: the service that opens one runtime per verified account and organization, the installation ID, and the `substrateAgentWork` bridge. Main implements the host's ports: the harness controller is its `HarnessPort`.
- Only Electron main drives the harness, through the harness controller. The renderer reaches local agent data only through the `substrateAgentWork` bridge: transcripts, turn attempts, the agents homed here, and the memory of those agents, which the owner can read, edit and delete. Commands, routines and turn summaries are server HTTP. Main validates bridge input and derives the account and organization itself.
