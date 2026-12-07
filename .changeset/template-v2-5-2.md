---
"create-ts-monorepo-starter": patch
---

Bundle template v2.5.2 (https://github.com/prosdevlab/ts-monorepo-starter/releases/tag/v2.5.2). A new project's `.changeset/config.json` sets `"format": false`: with Changesets 3.1.0, its formatter runs Biome by the wrong command, and every `changeset version` failed.
