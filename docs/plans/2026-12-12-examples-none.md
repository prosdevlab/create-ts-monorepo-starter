# Plan: `--examples none`, and no stray blank lines (#20, part 1)

> Snapshot of the plan for #20 part 1, written 2026-12-12 before the code. The code and the README are the current
> truth; line numbers and unticked boxes here are not.

**Goal:** A person (or agent) can generate a workspace with no example packages, and it passes its own CI: lint,
unused code, build, typecheck, test and package checks. And no generated file has a run of blank lines the template
doesn't have, whichever examples are kept.

**Spec:** issue #20, "Done when" items 1 and 5. The rest of #20 (`--without`, presets) comes in later parts;
`--into .` moved to #66.

**Ships in:** the next minor release, 0.7.0, together with #64's help-text change (the version PR, #65, stays open
until this lands).

## What a project with no examples does today

Measured on 2026-12-12 by generating from the bundled template (v2.5.2) with `keep: []` through `build/generate.js`,
installing, and running each CI script:

| Script | Result |
|---|---|
| `pnpm lint`, `build`, `typecheck`, `check:packages` | Pass. Turbo warns "No tasks were executed" and exits 0. |
| `pnpm test` | Passes: the template's `scripts/*.test.ts` still run (2 files, 6 tests). |
| `pnpm check:changesets` | Passes: 0 read. |
| `pnpm check:unused` (knip) | **Fails**: `@arethetypeswrong/cli` and `publint` are unused devDependencies. |

The two are root devDependencies of the template, but only the packages' `check:package` scripts call them
(`publint --strict && attw --pack . --profile esm-only` in `packages/{shared,lib,cli,web}/package.json`). With no
packages, nothing uses them.

The blank lines: generating `lib,cli,web`, `lib`, `cli` and `web` each leaves a double blank line in `README.md`,
`AGENTS.md` and `.github/workflows/ci.yml` (with `[]`, the same three files). The template's own copies of those files
have none. Every one comes from a removed span (a dropped block, or the marker lines of a kept one) that sat between
two blank lines.

## The behavior

- **`--examples none`** keeps no example. `none` combined with an example name (`none,lib`) is a usage error, exit 2:
  `"none" can't be combined with examples.` An empty list (`--examples ""`) stays an error, and its message names
  the new choice: `Choose at least one example, or none.`
- **The prompt** allows submitting with nothing selected (clack's `multiselect`, `required: false`). The hint under
  the question says so: `Space to select; none is fine.` (The exact clack option for a hint is checked in Part 3.)
- **The recommended-setup summary** (`main.ts` `summary`) is built from the flags given, so `--examples none` in an
  interactive run reaches it with `[]`. Today that prints `" and undefined examples"`. It says `no examples`.
- **The `Created` line** with no examples: `Created my-tools · no packages; lib, cli, web removed`.
- **`--json`:** `project.examples.kept` is `[]` and `removed` lists all three. Both are arrays today, so this is a value
  the contract already allows: no `schemaVersion` change, no new field.
- **`--dry-run`** predicts the same, through the same plan.
- **The scope question** is still asked: the scope is the name every package the person adds will use, and the
  generated README and AGENTS.md name it even with no examples (`@acme/<package>` in both,
  checked on the same generated project). Skipping it would make `none` the one path where the scope silently stays
  the folder-derived default.
- **Next steps** stay `pnpm build && pnpm test`: both pass on an empty workspace.

**Deliberately not used:**

- **A knip `ignoreDependencies` entry for the two tools.** It hides a true finding: in an empty workspace they are
  unused. Moving them next to the scripts that call them is correct for every project, examples or not.
- **The CLI deleting the two devDependencies from `package.json` when no example is kept.** That's JSON surgery the
  template can make unnecessary, and the next part (`--without publish`) designs the CLI's JSON edits properly.
- **`--examples ""` meaning none.** An empty value is more often a script bug (an unset variable) than a choice.
  `none` is explicit.

## Part 1: no stray blank lines (CLI only)

**What changes** (`packages/cli/src/markers.ts`, `applyMarkers`):

- Track whether any source line was dropped since the last line written (a marker line, or a line inside a dropped
  block). When the next written line is blank, the last written line is blank, and something was dropped between
  them, skip it.
- Runs of blank lines that the template itself has are kept: the rule only fires across a removal.

**Tests** (`packages/cli/test/markers.test.ts`):

- [ ] A dropped block between two blank lines leaves one blank line.
- [ ] A kept block's marker lines between two blank lines leave one blank line.
- [ ] Two blank lines with no removal between them are both kept.
- [ ] A dropped block at the start or end of the file leaves no new leading or trailing blank line beyond what the
      template had.
- [ ] CRLF files: the same, with `\r\n` kept.
- [ ] The bundled-template test in `markers.test.ts` (every removal set, every styled file): no output has a run of
      two blank lines. The template has none today (checked above), so a template that adds one fails loudly and
      gets a look. This runs in the unit tests, so it needs no e2e run.

**Changeset:** patch, "Generated files no longer have double blank lines where example blocks were removed."

**Commit:** `fix: no double blank lines where example blocks are removed`

## Part 2: the template moves its package tools next to the packages (template repo)

Done by the template repository's own session, then released.

**What changes** (`prosdevlab/ts-monorepo-starter`):

- Move `@arethetypeswrong/cli` and `publint` from the root `devDependencies` into each package that runs
  `check:package` (`shared`, `lib`, `cli`, `web`), same exact versions. Each package's example markers already cover
  its own `package.json` by deleting the folder.
- Update `pnpm-lock.yaml` with only that move: the importers change, no resolved version does.
- Dependabot: check that one update still raises all four copies together (a group), so the versions can't drift.
- README and AGENTS.md text that says where these tools live, if any.

**Tests:** the template's CI passes. Then, by hand, with each example removed in turn, `pnpm check:unused` still passes
(knip must see each package's own use).

**Release:** a patch, v2.5.3: no generated project's behavior changes.

## Part 3: `--examples none` (CLI)

After `pnpm update-template v2.5.3` (AGENTS.md, "Taking a New Template Release"), its own commit with its own
changeset, as the script writes it.

**What changes:**

- `args.ts`: `parseExamples` accepts `none` alone and returns `[]`; the two error messages above.
- `ui.ts`: the multiselect's `required: false` and the hint; the help text's `--examples` line:
  `lib, cli, web or none, comma-separated   default: all three`.
- `run.ts`: the `Created` line's no-packages wording.
- `main.ts`: `summary` says `no examples` for `[]`.
- README "Options" and "For agents" (an example of `--examples none` in the `--json` text, if the section lists
  examples).
- `test/e2e/combinations.test.ts`: add `none` as a subset (an empty mask), so its project runs the full CI, knip
  included. `E2E_SUBSETS=none` selects it.

**Tests:**

- [ ] `args.test.ts`: `--examples none` → `[]`; `none,lib` → the combine error; `""` → the new empty message;
      `NONE`? Example names are lower-case only today, so `NONE` is an unknown example, as `LIB` is.
- [ ] `ui.test.ts`: the prompt passes `required: false`; the help text line.
- [ ] `run.test.ts`: the `Created` line with `keep: []`.
- [ ] `json.test.ts`: `kept: []`, `removed: ['lib', 'cli', 'web']`.
- [ ] `main.test.ts`: interactive, the fake multiselect returns `[]` and the run gets `keep: []`; and with
      `--examples none` given, the recommended-setup question's summary starts `no examples`.
- [ ] e2e: the `none` project passes lint, unused code, build, typecheck, test and package checks; it has no
      `packages/` folder entries; no stray mentions of any example.
- [ ] Watch it fail first: with the v2.5.2 template still pinned, the `none` e2e project fails `check:unused`.

**Changeset:** minor, "`--examples none` generates a workspace with no example packages."

**Commit:** `feat: --examples none generates a workspace with no example packages`

## Open

- The CI `preview` job publishes `./packages/*` with pkg-pr-new. With no packages it probably fails, but it runs only
  once the person sets `PKG_PR_NEW`, and someone who sets it has packages to preview. Not handled in this part; the
  `--without previews` part removes the job outright.
