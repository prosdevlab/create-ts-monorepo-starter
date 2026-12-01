---
"create-ts-monorepo-starter": patch
---

When pnpm can't switch itself to pnpm 12 and the CLI prints the `Fix:` command that runs pnpm's install script, the path is now quoted for your shell, so a home folder with a space in its name (`C:\Users\Ada Lovelace`) pastes and runs. On Windows, a path that cmd can't quote safely (one containing `%` or `!`) is named instead of given as a command. The `--json` fix, an argument array, is unchanged.
