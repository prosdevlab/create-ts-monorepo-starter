---
"create-ts-monorepo-starter": patch
---

A Ctrl-C while a failed run deletes its temporary folder now reports the failure, with its own exit code, in place of `interrupted` and 130. A failed install keeps its exit 4, pnpm's output and its retry, in the text and in the `--json` object.
