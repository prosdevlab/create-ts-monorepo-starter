import { basename, posix, win32 } from 'node:path';
import { type Example, splitExamples } from './args.js';
import type { GitPlan } from './dryrun.js';
import { CliError, codeOf, type Failure, type Outcome, type Step } from './outcome.js';
import { cliVersion, pnpmSpec } from './template.js';
import { CANCELLED, CancelledError, cmdUnsafe, quoteArg, type Ui } from './ui.js';

/** The failures whose text gains a retry line; the pnpm ones already say "run this command again". */
const RETRY_LINE: ReadonlySet<string> = new Set(['install-failed', 'interrupted']);

/** The failure for an error: the text `report()` printed before, and the code. */
export function failureFrom(error: unknown): Failure {
  const code = codeOf(error);
  if (error instanceof CancelledError) return { code, title: CANCELLED, lines: [], fixes: [] };
  if (error instanceof CliError) {
    const { fixes = [], required, found, output } = error.details;
    return {
      code,
      title: error.message,
      lines: error.lines,
      fixes,
      ...(required && { required }),
      ...(found && { found }),
      ...(output && { output }),
    };
  }
  const [first, ...lines] = String(error instanceof Error ? error.message : error).split('\n');
  // An empty message splits into [''], so an empty first line needs the fallback too.
  const title = first || 'Something went wrong';
  return { code, title, lines, fixes: [] };
}

/** A usage error: one line on stderr, before anything else is shown. */
export function usageFailure(message: string): Outcome {
  const [title = '', ...lines] = message.split('\n');
  return { ok: false, error: { code: 'usage', title, lines, fixes: [] } };
}

/**
 * The text retry. A pasted line that names another folder could move it aside with `--force`, so
 * the folder is written in full (a line pasted elsewhere names the same folder), and on Windows an
 * argument cmd can't quote gets no line. The --json retry, an argument array and a cwd, is unaffected.
 */
function retryLine(retry: Step, platform: NodeJS.Platform): string[] | undefined {
  const path = platform === 'win32' ? win32 : posix;
  // The folder is always last, after `--`.
  const argv = [...retry.argv.slice(0, -1), path.resolve(retry.cwd, retry.argv.at(-1) ?? '.')];
  if (platform === 'win32' && argv.some(cmdUnsafe)) return undefined;
  // npm comes with Node, so this runs whichever launcher started the CLI; the exact version
  // runs the same CLI and template again.
  const launcher = ['npm', 'exec', '--yes', `create-ts-monorepo-starter@${cliVersion()}`, '--'];
  return [...launcher, ...argv.map((arg) => quoteArg(arg, platform))];
}

const GIT_TEXT: Record<GitPlan, string | undefined> = {
  commit: 'Would initialize git with a first commit',
  'init-only': 'Would initialize git without a commit: git has no user.name or user.email',
  'inside-repo': 'Would skip git: the folder is inside a git repository',
  'no-git': undefined,
  off: undefined,
};

/** The detail of a dry run's `Would create` step: the scope, the examples kept, and those removed. */
export function plannedDetail(scope: string, keep: readonly Example[]): string {
  const { kept, removed } = splitExamples(keep);
  const gone = removed.length > 0 ? `; ${removed.join(', ')} removed` : '';
  return `${scope}: ${kept.length > 0 ? kept.join(', ') : 'no examples'}${gone}`;
}

/** A dry run, worded as the steps the real run would show; its warnings are the real run's. */
function renderPlanned(
  outcome: Extract<Outcome, { kind: 'planned' }>,
  ui: Ui,
  version: string
): void {
  const { plan, planned } = outcome;
  // The missing identity's warning is worded for after the run; the git line says it ahead of time.
  for (const warning of outcome.warnings) {
    if (warning.code !== 'git-no-identity') ui.warn(warning.title, warning.lines);
  }
  ui.step(`Would create ${plan.target}`, plannedDetail(plan.scope, plan.keep));
  if (planned.target === 'not-empty') {
    // The real run stamps its own time, so only the pattern is certain.
    ui.step(
      `Would move the existing folder aside to ${basename(plan.target)}.backup-<date>-<time>`
    );
  }
  const git = GIT_TEXT[planned.git];
  if (git) ui.step(git);
  const doing = plan.install ? 'install dependencies' : 'update the lockfile';
  ui.step(
    planned.pnpm.kind === 'ok'
      ? `Would ${doing} with pnpm ${version}`
      : `Would ${doing} through npm exec`
  );
  ui.step(`Would write ${planned.files.length} files`, 'run with --json to list them');
  if (planned.pnpm.kind === 'ok') {
    ui.step(
      `Not checked: whether pnpm ${planned.pnpm.version} can switch to pnpm ${version}`,
      'run with --check'
    );
  }
  ui.step('Dry run: nothing was created');
}

/** Prints an outcome as text. */
export function renderText(
  outcome: Outcome,
  ui: Ui,
  platform: NodeJS.Platform = process.platform
): void {
  if (!outcome.ok) {
    const { code, title, lines } = outcome.error;
    if (code === 'usage') {
      process.stderr.write(`${[title, ...lines].join('\n')}\n`);
      return;
    }
    const command = outcome.retry && RETRY_LINE.has(code) && retryLine(outcome.retry, platform);
    ui.fail(title, command ? [...lines, `Retry: ${command.join(' ')}`] : lines);
    return;
  }
  if (outcome.kind === 'created') {
    ui.outro(outcome.result, outcome.plan);
    return;
  }
  const version = pnpmSpec().slice('pnpm@'.length);
  if (outcome.kind === 'planned') {
    renderPlanned(outcome, ui, version);
    return;
  }
  for (const warning of outcome.warnings) ui.warn(warning.title, warning.lines);
  if (outcome.pnpm.kind === 'ok') {
    ui.step(`Ready: pnpm ${outcome.pnpm.version} switches to pnpm ${version} for this project`);
  }
}
