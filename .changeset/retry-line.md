---
"create-ts-monorepo-starter": patch
---

A failed install, or a run you stopped with Ctrl-C, now ends with the command to run it again (`npm exec --yes create-ts-monorepo-starter@<this version> -- ...`, which works however you started the CLI), when that is safe: only when nothing was changed, with no backup and no leftover folder. The command is rebuilt from what the run used, including your answers to the questions, so `--force` appears only while the folder still has files to move aside.
