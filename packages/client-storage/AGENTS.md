# Client storage

- Isolate accounts by SQLite file. Generate incremental migrations with the matching agent-work or workspace-cache Drizzle config. Never rewrite existing migrations.
- Serialize store operations. Run each agent-work operation in one transaction scoped to its organization. Never mirror server control state.
- Enforce gapless per-turn event sequences across attempts. Accept events only for local attempts. Allow one epoch rotation per session at a time.
