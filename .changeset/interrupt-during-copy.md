---
"create-ts-monorepo-starter": patch
---

A Ctrl-C while the template is being copied now waits for the copy to stop before deleting the temporary folder. Before, a file operation already in progress could recreate the folder after it was deleted, leaving an empty `.<name>.tmp-…` folder behind while the report said it was removed.

It waits for the copy even when stopping pnpm fails.
