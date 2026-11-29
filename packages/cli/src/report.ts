import { CliError, codeOf, type Failure, type Outcome } from './outcome.js';
import { cliVersion, pnpmSpec } from './template.js';
import { CANCELLED, CancelledError, shellQuote, type Ui } from './ui.js';

/**
 * An argument as a shell reads it: `@scope` and `lib,cli` need no quotes; anything else goes to
 * `shellQuote`. `%` (cmd's variables) and `=` (zsh expands `=cmd` to a path) are quoted.
 */
const quoteArg = (arg: string, platform: NodeJS.Platform) =>
  /^[\w@+:,./-]+$/.test(arg) ? arg : shellQuote(arg, platform);

/** cmd expands `%VAR%` and, with delayed expansion, `!VAR!`, even inside double quotes. */
const cmdUnsafe = (arg: string) => /[%!]/.test(arg);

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
    // A pasted line that names another folder could move it aside with --force, so on Windows an
    // argument cmd can't quote gets no line. The --json retry, an argument array, still has it.
    const pastable = outcome.retry && !(platform === 'win32' && outcome.retry.argv.some(cmdUnsafe));
    const retry = outcome.retry && pastable && RETRY_LINE.has(code) ? outcome.retry : undefined;
    // npm comes with Node, so this runs whichever launcher started the CLI; the exact version
    // runs the same CLI and template again.
    const launcher = ['npm', 'exec', '--yes', `create-ts-monorepo-starter@${cliVersion()}`, '--'];
    const command = retry && [...launcher, ...retry.argv.map((arg) => quoteArg(arg, platform))];
    ui.fail(title, command ? [...lines, `Retry: ${command.join(' ')}`] : lines);
    return;
  }
  if (outcome.kind === 'created') {
    ui.outro(outcome.result, outcome.plan);
    return;
  }
  const version = pnpmSpec().slice('pnpm@'.length);
  for (const warning of outcome.warnings) ui.warn(warning.title, warning.lines);
  if (outcome.pnpm.kind === 'ok') {
    ui.step(`Ready: pnpm ${outcome.pnpm.version} switches to pnpm ${version} for this project`);
  }
}
