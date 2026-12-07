---
"create-ts-monorepo-starter": patch
---

A Ctrl-C while a failed run deletes its temporary folder now reports the failure, with its own exit code, in place of `interrupted` and 130. A failed install keeps its exit 4, pnpm's output and its retry, in the text and in the `--json` object.

The Ctrl-C no longer reports a temporary folder as left behind, and holds back the retry, when its deletion raced the failed run's own and the folder is in fact gone. When pnpm couldn't be stopped but the folder was deleted, the report now says "pnpm may still be running." instead of "pnpm may still be running in it."
