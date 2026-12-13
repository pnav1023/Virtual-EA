# A TypeScript service, not Python and not the Agent SDK

The assistant is one TypeScript service on Node 22 (Fastify, zod, vitest, Kysely) with Postgres as its only store. The spec suggested Python/FastAPI and allowed TypeScript; we chose TypeScript because the repo's engineering skills assume it, and one language keeps the scheduler, adapters and tests together.

## Considered Options

- **Python/FastAPI**, as the spec suggested. Equally capable, but the repo's skills (deep-module layout, pre-commit, TDD tooling) are written for TypeScript.
- **Cursor's Agent SDK** for the bot and interpretation. Rejected (Pranav, Dec 13, 2026): Postgres as the source of truth, a deterministic scheduler and a Telegram webhook are all outside what it provides, it would mean two deployables, and its key-value memory has no compare-and-swap.
