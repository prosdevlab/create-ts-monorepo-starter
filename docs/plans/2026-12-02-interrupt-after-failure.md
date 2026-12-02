# Plan: a Ctrl-C after a failure keeps the failure, and one during the copy waits for it (#40)

> Snapshot of the plan for #40, written 2026-12-02 before the code. The code and the README are the current truth;
> line numbers and unticked boxes here are not.

**Goal:** A Ctrl-C while `run()` cleans up after a failure reports that failure: its code, its lines, its details (such
as `install-failed`'s `output`) and its exit code. Today it reports `interrupted` and exits 130, and the reason the run
failed is lost. And a Ctrl-C while the template copies leaves no temporary folder behind: the handler waits for the
copy to stop before removing it.

**Spec:** issue #40, "Done when" and "Build notes", and the issue's comment (the `generate` race).

## The behavior

- A failure is decided at the top of `run()`'s `catch`. From then on, a signal ends the run with **that failure**,
  not with `interrupted`.
- The handler still does what it does today: it stops any children, removes the temporary folder synchronously
  (`onInterrupt`'s `rmSync`), and reads the disk for `left`. A folder it can't remove is named in `left.temp`, and the
  text gains the same leftover line a failure prints today.
- The exit code is the failure's: 4 for `install-failed`, 1 for `lockfile-changed`, and so on. `ok` stays `false`.
- The report goes through `main`'s `report`, as an interrupt's does today, so the text, the `--json` object and the
  retry are what the same failure gets without the Ctrl-C. A retry is offered only by `retryStep`'s existing rule:
  nothing left on disk.
- No line or field mentions the Ctrl-C. It only cut the cleanup short, and `left` already says what that left.
  Adding a field would be a new contract value for a rare case.

**Deliberately not used:**

- **Ignoring signals during the cleanup** (a no-op handler). Deleting `node_modules` can take seconds. A Ctrl-C that
  does nothing for that long reads as a hang, and the person reaches for `kill -9`, which leaves the folder behind
  with no report at all.
- **A synchronous `rmSync` in the `catch`.** The signal would wait until `run()` returned, and `main`'s last
  handler would turn it into an exit with the outcome's code. That works today only because of the order in which
  `main` settles the outcome, so a later change to `main` could break it without any test failing. The fix belongs
  in the handler that owns the signal while `run()` runs.

## Part 1: the handler reports a pending failure

**What changes** (`packages/cli/src/run.ts`):

- `run()` keeps `let failing: unknown` (unset). The first statement of the `catch` sets it to the error.
- In the handler's `exit` callback, when `failing` is set, the outcome is
  `{ ok: false, error: failureFrom(failing), left }`. The handler's existing code computes `left`, including the
  rule that a backup in flight is `unknown`, so a failure during `backing-up` keeps that rule. When `left.temp` is
  set, the leftover line is added, as `execute`'s `catch` does today.
- The process exits with `exitCode(reported)`, not 130. `onInterrupt` passes 130 to `exit`, and `run()`'s callback
  overrides it in this one case. `onInterrupt` and `workspace.ts` don't change.
- The leftover line moves into a helper that `execute` and the handler share, so the two can't drift.

**Tests** (`packages/cli/test/run.test.ts`, with the real `onInterrupt`, as in "on Ctrl-C while pnpm switches"):

- [ ] The install fails, and the fake `rm` (`RunDeps.rm`) fires the signal. The reported outcome is `install-failed`
      with the install's `lines` and `output`, `process.exit` gets 4, and the temporary folder is gone.
- [ ] Same, but the handler's `remove` throws. `left.temp` names the folder, the leftover line is in `lines`, and
      no retry is offered.
- [ ] A `backup-failed` with the backup path picked, interrupted during cleanup. `left.target` is `unknown`, the
      code is `backup-failed`, and it exits 1.
- [ ] Unchanged: a Ctrl-C during the install, before any failure, still reports `interrupted` and exits 130. The
      existing tests cover this; this part adds none.

**Tests** (`packages/cli/test/main.test.ts`, through `execute` with `--json`):

- [ ] An install failure interrupted during cleanup prints the same object as the same failure without the
      Ctrl-C: `error.code`, `error.output`, `left` and `retry` all match. This is the test that pins "the reason
      isn't lost".

**Commit:** `fix: a Ctrl-C while a failed run cleans up keeps the failure (#40)`, with a patch changeset and the
AGENTS.md interrupt rule extended by one sentence.

## Part 2: a Ctrl-C during `generate` waits for the copy to stop

From the issue's comment. A Ctrl-C while `generate` copies the template removes the temporary folder and exits at
once, but a filesystem call `generate` already started keeps running. `cp` creates each folder without its parents,
so once the folder is gone, most in-flight calls fail harmlessly. Its first call creates the temporary folder itself,
and one in flight at the Ctrl-C can recreate it after the handler removed it. The report then says the folder was
removed while an empty one is left behind.

**What changes:**

- `generate` (`packages/cli/src/generate.ts`) takes an optional `signal: AbortSignal`. `cp`'s `filter` checks it
  before each entry, and `generate` checks it between its steps (renames, removals, markers). Once it is aborted,
  `generate` starts no new filesystem call and rejects with the abort reason.
- `run()` keeps the `generate` promise while it runs and passes its own `live` and `stop` to `onInterrupt`:
  - `live` is true while children or `generate` are running.
  - `stop` aborts `generate` and waits for it to settle, for at most 5 seconds (the same as stopping pnpm), next to
    stopping the children.
  
  After that, `onInterrupt` removes the folder as today, with nothing left in flight that could recreate it. If
  `generate` doesn't settle in time, the removal goes ahead, and the existing check after it names any leftover in
  `left.temp`. `stopped`, and so `left.running`, still describes only pnpm and its children.
- While the handler waits, `generate`'s rejection reaches `run()`'s `catch`. The catch first checks whether a signal
  has arrived, and if one has, it returns a promise that never settles, as `exec` does after a signal. The handler
  keeps the exit, and Part 1's `failing` is never set by an interrupt.
- `workspace.ts` doesn't change: `onInterrupt` already waits on `stop` whenever `live` is true.

**Tests:**

- [ ] `generate.test.ts`: aborted before it starts, `generate` creates nothing. Aborted from inside `cp`'s copy
      (fired from the first `filter` call), it rejects, and the temporary folder holds no more than was copied
      before the abort.
- [ ] `run.test.ts`, with the real `onInterrupt`: a fake `generate` that, after the signal, writes into the temporary
      folder and then rejects. The folder is gone afterwards, the outcome is `interrupted` with no `left.temp`, and the
      exit is 130. Without the wait, the late write recreates the folder and the test fails.
- [ ] `run.test.ts`: a fake `generate` that never settles. The handler gives up after the timeout, still exits 130,
      and doesn't set `left.running`. The timeout is a dependency, so the test doesn't wait 5 seconds.

**Commit:** `fix: a Ctrl-C while the template copies waits for the copy to stop (#40)`, with a patch changeset.
