import { wantsJson } from './args.js';
import { crashed, emitter } from './emit.js';
import { main } from './main.js';

export interface StartDeps {
  main?: typeof main;
  out?: ReturnType<typeof emitter>;
  /** Where a failed write is reported as an `'error'` event: `process.stderr`. */
  stderr?: { on(event: 'error', listener: (error: Error) => void): unknown };
  /** Where `crashed` prints the stack. */
  writeErr?: (text: string) => void;
  setCode?: (code: number) => void;
}

/**
 * The bin's whole job. Runs `main` and sets the exit code instead of calling `process.exit()`, so
 * pending output is flushed first; an error nothing caught goes to `crashed`.
 *
 * Under `--json` a failed write to stderr is ignored. Node would otherwise throw it as an uncaught
 * exception when the reader goes away, which skips the cleanup and leaves stdout without its
 * object. A lost progress line costs nothing.
 */
export function start(argv: string[], deps: StartDeps = {}): Promise<void> {
  const json = wantsJson(argv);
  const out = deps.out ?? emitter();
  const setCode =
    deps.setCode ??
    ((code: number) => {
      process.exitCode = code;
    });
  if (json) (deps.stderr ?? process.stderr).on('error', () => undefined);
  return (deps.main ?? main)(argv, { emit: out.emit }).then(setCode, (error: unknown) =>
    setCode(crashed(error, json, out, deps.writeErr))
  );
}
