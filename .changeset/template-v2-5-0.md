---
"create-ts-monorepo-starter": minor
---

Bundle template v2.5.0 (https://github.com/prosdevlab/ts-monorepo-starter/releases/tag/v2.5.0).

Generated projects: Dependabot no longer updates `@types/node`, which it had moved at the root to the packages' Node version, and `scripts/types-node.test.ts` fails `pnpm test` when `@types/node` drifts from the Node major it follows.
