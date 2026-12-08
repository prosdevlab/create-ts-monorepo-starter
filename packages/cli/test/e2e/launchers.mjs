// CI's fresh-machine job: runs the packed CLI through the launchers README "For agents" names (npm exec, and pnpm
// dlx when pnpm is installed) and checks each prints exactly one JSON object on stdout, the same object and exit
// code as running dist/cli.js directly. Only commands that create nothing: a dry run, a usage error, --version.
// Usage: node launchers.mjs <the packed .tgz> <path to dist/cli.js> [npm major the machine must have]
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const [tgzPath, cliPath, npmMajor] = process.argv.slice(2);
if (!tgzPath?.endsWith('.tgz') || !cliPath || (npmMajor !== undefined && !/^\d+$/.test(npmMajor))) {
  console.error('Usage: node launchers.mjs <the packed .tgz> <dist/cli.js> [npm major]');
  process.exit(2);
}
const cli = resolve(cliPath);

// Outside any repository: npm refuses to run inside this one (its devEngines), and a launcher reads the nearest
// package.json. The tarball gets a path no earlier run used, so no launcher cache can answer for it.
const root = mkdtempSync(join(tmpdir(), 'ctms-launchers-'));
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
  if (shell && args.some((a) => /[\s"%^&|<>()]/.test(a))) throw new Error(`Can't pass to cmd: ${args}`);
  const result = shell
    ? spawnSync([cmd, ...args].join(' '), { cwd: work, env, encoding: 'utf8', shell: true })
    : spawnSync(cmd, args, { cwd: work, env, encoding: 'utf8' });
  console.log(`$ ${cmd === process.execPath ? 'node' : cmd} ${args.join(' ')} (exit ${result.status})`);
  if (result.stdout) console.log(`stdout: ${result.stdout.trimEnd()}`);
  if (result.stderr) console.log(`stderr: ${result.stderr.trimEnd()}`);
  return { code: result.status, stdout: result.stdout ?? '' };
}

const npmVersion = run('npm', ['--version']).stdout.trim();
const pnpm = run('pnpm', ['--version']);
const hasPnpm = pnpm.code === 0;
if (npmMajor) check(npmVersion.split('.')[0] === npmMajor, `npm --version is ${npmMajor}.x`);
console.log(`npm ${npmVersion}, pnpm ${hasPnpm ? pnpm.stdout.trim() : 'not installed'}\n`);

// `before` and `after` are the CLI's arguments around the folder, as README "For agents" places them: npm needs a
// `--` before the CLI's options, and the CLI's own `--` before the folder.
const cases = [
  { name: 'a dry run', before: ['--json', '--dry-run'], folder: 'my-tools', codes: [0, 3], kind: ['planned', 'failed'] },
  { name: 'a usage error', before: ['--bogus', '--json'], codes: [2], kind: ['failed'] },
  { name: '--version', before: ['--version', '--json'], codes: [0], kind: ['version'] },
];

for (const c of cases) {
  console.log(`\n== ${c.name}`);
  const direct = run(process.execPath, [cli, ...(c.folder ? [c.folder] : []), ...c.before]);
  check(c.codes.includes(direct.code), `${c.name}: direct run exits ${c.codes.join(' or ')}`);
  let expected;
  try {
    expected = JSON.parse(direct.stdout);
  } catch {
    check(false, `${c.name}: direct run prints JSON`);
    continue;
  }
  check(c.kind.includes(expected.kind), `${c.name}: direct run's kind is ${c.kind.join(' or ')}`);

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

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
rmSync(root, { recursive: true, force: true, maxRetries: 5 });
console.log('\nAll checks passed.');
