// CI's fresh-machine job: runs the packed CLI through the launchers README "For agents" names (npm exec, and pnpm
// dlx when pnpm is installed) and checks each prints exactly one JSON object on stdout, the same object and exit
// code as running dist/cli.js directly. Only commands that create nothing: a dry run, a usage error, --version.
// Usage: node launchers.mjs <the packed .tgz> <path to dist/cli.js> <none | the pnpm version installed> [npm major]
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const [tgzPath, cliPath, pnpmCase, npmMajor] = process.argv.slice(2);
const isVersion = (v) => /^\d+\.\d+\.\d+$/.test(v ?? '');
if (
  !tgzPath?.endsWith('.tgz') ||
  !cliPath ||
  !(pnpmCase === 'none' || isVersion(pnpmCase)) ||
  (npmMajor !== undefined && !/^\d+$/.test(npmMajor))
) {
  console.error('Usage: node launchers.mjs <the packed .tgz> <dist/cli.js> <none | pnpm version> [npm major]');
  process.exit(2);
}
const cli = resolve(cliPath);
// The CLI refuses a pnpm older than 10.26 (pnpm.ts): a dry run then fails as the real run would, with exit 3.
const older = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  const i = x.findIndex((n, k) => n !== y[k]);
  return i !== -1 && x[i] < y[i];
};
const tooOld = pnpmCase !== 'none' && older(pnpmCase, '10.26.0');

// Outside any repository: npm refuses to run inside this one (its devEngines), and a launcher reads the nearest
// package.json. The tarball gets a path no earlier run used, so no launcher cache can answer for it.
const root = mkdtempSync(join(tmpdir(), 'ctms-launchers-'));
console.log(`Working in ${root}`);
const work = join(root, 'work');
mkdirSync(work);
const tgz = join(root, 'create-ts-monorepo-starter.tgz');
copyFileSync(resolve(tgzPath), tgz);
// pnpm dlx needs an absolute path (a relative one resolves from its cache folder); `/` works on Windows too.
const spec = `file:${tgz.replaceAll('\\', '/')}`;

const gitconfig = join(root, 'gitconfig');
writeFileSync(gitconfig, '[user]\n\tname = E2E\n\temail = e2e@example.com\n');
const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: gitconfig,
  GIT_CONFIG_NOSYSTEM: '1',
  NO_COLOR: '1',
};

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failures.push(message);
};

/** Runs a command; Windows needs a shell for npm's and pnpm's .cmd shims, so no argument may need quoting. */
function run(cmd, args) {
  const shell = process.platform === 'win32' && cmd !== process.execPath;
  if (shell && args.some((a) => /[\s"%^&|<>()]/.test(a))) {
    check(false, `cmd can't take these arguments unquoted: ${args.join(' ')}`);
    finish();
  }
  const result = shell
    ? spawnSync([cmd, ...args].join(' '), { cwd: work, env, encoding: 'utf8', shell: true })
    : spawnSync(cmd, args, { cwd: work, env, encoding: 'utf8' });
  console.log(`$ ${cmd === process.execPath ? 'node' : cmd} ${args.join(' ')} (exit ${result.status})`);
  // A command that couldn't start (not found, a full buffer) has no exit code: say why.
  if (result.error) console.log(`error: ${result.error.message}`);
  if (result.stdout) console.log(`stdout: ${result.stdout.trimEnd()}`);
  if (result.stderr) console.log(`stderr: ${result.stderr.trimEnd()}`);
  return { code: result.status, stdout: result.stdout ?? '' };
}

/** Ends the run: on a failure, keeps the folder and says where it is. */
function finish() {
  if (failures.length > 0) {
    console.error(`\n${failures.length} check(s) failed; the files are in ${root}`);
    process.exit(1);
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  console.log('\nAll checks passed.');
}

// The machine must be what the case says, or a launcher could be skipped or tested on the wrong version.
const npm = run('npm', ['--version']);
const npmVersion = npm.stdout.trim();
check(npm.code === 0 && isVersion(npmVersion), 'npm runs');
if (npmMajor) check(npmVersion.split('.')[0] === npmMajor, `npm --version is ${npmMajor}.x`);
const pnpm = run('pnpm', ['--version']);
const hasPnpm = pnpm.code === 0;
if (pnpmCase === 'none') check(!hasPnpm, 'no pnpm on PATH');
else check(hasPnpm && pnpm.stdout.trim() === pnpmCase, `pnpm --version is ${pnpmCase}`);
if (failures.length > 0) finish();
console.log(`npm ${npmVersion}, pnpm ${hasPnpm ? pnpm.stdout.trim() : 'not installed'}\n`);

// `before` and `after` are the CLI's arguments around the folder, as README "For agents" places them: npm needs a
// `--` before the CLI's options, and the CLI's own `--` before the folder.
const cases = [
  tooOld
    ? { name: 'a dry run', before: ['--json', '--dry-run'], folder: 'my-tools', code: 3, kind: 'failed' }
    : { name: 'a dry run', before: ['--json', '--dry-run'], folder: 'my-tools', code: 0, kind: 'planned' },
  { name: 'a usage error', before: ['--bogus', '--json'], code: 2, kind: 'failed' },
  { name: '--version', before: ['--version', '--json'], code: 0, kind: 'version' },
];

for (const c of cases) {
  console.log(`\n== ${c.name}`);
  const direct = run(process.execPath, [cli, ...(c.folder ? [c.folder] : []), ...c.before]);
  check(direct.code === c.code, `${c.name}: direct run exits ${c.code}`);
  let expected;
  try {
    expected = JSON.parse(direct.stdout);
  } catch {
    check(false, `${c.name}: direct run prints JSON`);
    continue;
  }
  check(expected.kind === c.kind, `${c.name}: direct run's kind is ${c.kind}`);
  check(expected.ok === (direct.code === 0), `${c.name}: direct run's ok is ${direct.code === 0}`);

  const launchers = [
    ['npm exec', 'npm', ['exec', '--yes', spec, '--', ...c.before, ...(c.folder ? ['--', c.folder] : [])]],
  ];
  if (hasPnpm) launchers.push(['pnpm dlx', 'pnpm', ['dlx', spec, ...(c.folder ? [c.folder] : []), ...c.before]]);
  for (const [label, cmd, args] of launchers) {
    const got = run(cmd, args);
    check(got.code === direct.code, `${c.name} through ${label}: exits ${direct.code}`);
    // Exactly one line: a launcher's own banner or progress on stdout would add one.
    const oneLine = got.stdout.endsWith('\n') && got.stdout.indexOf('\n') === got.stdout.length - 1;
    check(oneLine, `${c.name} through ${label}: stdout is one line`);
    let parsed;
    try {
      parsed = JSON.parse(got.stdout);
    } catch {}
    check(isDeepStrictEqual(parsed, expected), `${c.name} through ${label}: the same object as a direct run`);
  }
}
if (!hasPnpm) console.log('\nskipped pnpm dlx: pnpm is not installed');

check(readdirSync(work).length === 0, 'nothing was created');
finish();
