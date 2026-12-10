# Agent-work contracts

- Change statuses only through a machine event's compare-and-set: match its `from` states in the write predicate and write its `to` state. Add new transitions to `machines/` before implementing callers.
- Register every trigger in `triggers/registry.ts`. The registry alone chooses a work item's lane; callers never choose one.
- The host supplies `TurnContext` (`{ turnId, attempt }`), never the model. The server validates the live attempt and home-device lease; origin, destination, mode, and session facts come from server rows.
- These contracts describe server-owned control. Do not introduce a second work queue or lifecycle authority in the host or renderer.
