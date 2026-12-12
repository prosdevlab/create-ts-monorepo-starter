import { parseArgs } from 'node:util';

export type Example = 'lib' | 'cli' | 'web';
export const EXAMPLES: readonly Example[] = ['lib', 'cli', 'web'];

export interface Options {
  folder?: string;
  scope?: string;
  examples?: Example[];
  git: boolean;
  install: boolean;
  force: boolean;
  yes: boolean;
  help: boolean;
  version: boolean;
  check: boolean;
  /** Predict the run, and create nothing. */
  dryRun: boolean;
  /** One JSON object on stdout; implies `-y`. */
  json: boolean;
}

export type ParseResult = { ok: true; options: Options } | { ok: false; message: string };

const HINT = 'Run with --help to see the options.';

function isExample(value: string): value is Example {
  return (EXAMPLES as readonly string[]).includes(value);
}

/** `--examples none`: keep no example. */
const NONE = 'none';

/** The examples `keep` keeps and removes, each in `EXAMPLES` order. */
export function splitExamples(keep: readonly Example[]): { kept: Example[]; removed: Example[] } {
  return {
    kept: EXAMPLES.filter((example) => keep.includes(example)),
    removed: EXAMPLES.filter((example) => !keep.includes(example)),
  };
}

/** `keep` as `--examples` reads it back: comma-separated, or `none` for no examples. */
export function examplesFlag(keep: readonly Example[]): string {
  return keep.length === 0 ? NONE : keep.join(',');
}

function parseExamples(raw: string): Example[] | string {
  const entries = [
    ...new Set(
      raw
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
    ),
  ];
  if (entries.length === 0) return `Choose at least one example, or ${NONE}.`;
  if (entries.includes(NONE)) {
    return entries.length === 1 ? [] : `"${NONE}" can't be combined with examples.`;
  }
  const examples: Example[] = [];
  for (const entry of entries) {
    if (!isExample(entry)) {
      return `Unknown example "${entry}". Choose from ${EXAMPLES.join(', ')}, or ${NONE}.`;
    }
    examples.push(entry);
  }
  return examples;
}

function parserMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const unknown = /Unknown option '([^']+)'/.exec(text);
  if (unknown) return `Unknown option ${unknown[1]}. ${HINT}`;
  return `${text.replace(/\.$/, '')}. ${HINT}`;
}

// Never throws: every failure comes back as { ok: false, message }.
export function parseArgv(argv: string[]): ParseResult {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    return { ok: false, message: parserMessage(error) };
  }
  const { values, positionals } = parsed;
  if (positionals.length > 1) {
    return {
      ok: false,
      message: `Expected one folder, got ${positionals.length}: ${positionals.join(', ')}`,
    };
  }
  const options: Options = {
    git: values.git ?? true,
    install: values.install ?? true,
    force: values.force ?? false,
    yes: values.yes ?? false,
    help: values.help ?? false,
    version: values.version ?? false,
    check: values.check ?? false,
    dryRun: values['dry-run'] ?? false,
    json: values.json ?? false,
  };
  if (options.check && options.dryRun) {
    return { ok: false, message: `--check and --dry-run can't be combined. ${HINT}` };
  }
  if (positionals[0] !== undefined) options.folder = positionals[0];
  if (values.scope !== undefined) options.scope = values.scope;
  if (values.examples !== undefined) {
    const examples = parseExamples(values.examples.join(','));
    if (typeof examples === 'string') return { ok: false, message: examples };
    options.examples = examples;
  }
  return { ok: true, options };
}

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    allowNegative: true,
    strict: true,
    options: {
      scope: { type: 'string' },
      examples: { type: 'string', multiple: true },
      git: { type: 'boolean' },
      install: { type: 'boolean' },
      force: { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      check: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      json: { type: 'boolean' },
    },
  });
}

/**
 * Whether the person asked for JSON, read from the raw arguments so that arguments that don't parse
 * still get a JSON answer. The last of `--json` and `--no-json` before `--` wins; `--json=...` asks
 * for it too (and then fails to parse, as a usage error in JSON).
 */
export function wantsJson(argv: string[]): boolean {
  let json = false;
  for (const arg of argv) {
    if (arg === '--') break;
    if (arg === '--json' || arg.startsWith('--json=')) json = true;
    else if (arg === '--no-json') json = false;
  }
  return json;
}
