---
"create-ts-monorepo-starter": patch
---

Bundle template v2.6.1 (https://github.com/prosdevlab/ts-monorepo-starter/releases/tag/v2.6.1).

**Security:** generated projects get es-toolkit 1.54.0, which fixes [GHSA-mc5p-3gj7-h877](https://github.com/advisories/GHSA-mc5p-3gj7-h877) (high). Projects generated with 0.8.0 or earlier lock es-toolkit 1.52.0 and fail `pnpm audit --audit-level high`, the first step of their own CI; in such a project, run `pnpm update es-toolkit -r`.
