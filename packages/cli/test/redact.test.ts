import { describe, expect, it } from 'vitest';
import { redact } from '../src/redact';

const npm = `npm_${'a1B2'.repeat(9)}`;
const ghp = `ghp_${'a1B2'.repeat(9)}`;
const ghs = `ghs_${'a1B2'.repeat(9)}`;
const pat = `github_pat_${'a1_B'.repeat(20)}x1`;

describe('redact', () => {
  it.each([
    ['https://ada:hunter2@r.example/x', 'https://***@r.example/x'],
    ['git+ssh://ada:hunter2@host/repo.git', 'git+ssh://***@host/repo.git'],
    ['https://:hunter2@r.example/x', 'https://***@r.example/x'],
    [`https://${'0a1b'.repeat(10)}:x-oauth-basic@github.com/o/r`, 'https://***@github.com/o/r'],
    [`https://${ghs}@github.com/o/r.git`, 'https://***@github.com/o/r.git'],
    ['https://ada@r.example/x', 'https://***@r.example/x'],
    ['https://ada:p@ss@r.example/x', 'https://***@r.example/x'],
    ['//r.example/:_authToken=abc123', '//r.example/:_authToken=***'],
    ['_authToken = "abc123"', '_authToken = "***"'],
    ['_authToken="abc123', '_authToken="***'],
    ['{"_authToken": "abc123"}', '{"_authToken": "***"}'],
    ['_password: abc123', '_password: ***'],
    ["{ '//r.example/:_authToken': 'abc123' }", "{ '//r.example/:_authToken': '***' }"],
    ['{\\"//r.example/:_authToken\\":\\"abc123\\"}', '{\\"//r.example/:_authToken\\":\\"***\\"}'],
    ['NPM_CONFIG__AUTHTOKEN=abc123', 'NPM_CONFIG__AUTHTOKEN=***'],
    ['//r.example/:_auth=YWRhOmh1bnRlcjI=', '//r.example/:_auth=***'],
    ['//r.example/:_password=aHVudGVyMg==', '//r.example/:_password=***'],
    ['Authorization: Bearer abc.def', 'Authorization: Bearer ***'],
    ['AUTHORIZATION: Basic YWRhOmh1bnRlcjI=', 'AUTHORIZATION: Basic ***'],
    ['Authorization: token abc123', 'Authorization: token ***'],
    ['{"authorization":"Bearer abc.def"}', '{"authorization":"Bearer ***"}'],
    ['{\\"authorization\\":\\"Bearer abc.def\\"}', '{\\"authorization\\":\\"Bearer ***\\"}'],
    ["headers: { authorization: 'Basic YWRh' }", "headers: { authorization: 'Basic ***' }"],
    [`token glpat-${'a1_B'.repeat(5)}`, 'token ***'],
    [`token ${npm} used`, 'token *** used'],
    [`token ${ghp}`, 'token ***'],
    ...['gho', 'ghu', 'ghs', 'ghr'].map((prefix) => [
      `token ${prefix}_${'a1B2'.repeat(9)}`,
      'token ***',
    ]),
    [`token ${pat}`, 'token ***'],
  ])('hides the credential in %s', (line, hidden) => {
    expect(redact(line)).toBe(hidden);
  });

  it('hides two credentials on one line', () => {
    expect(redact(`https://a:b@x.example and ${npm}`)).toBe('https://***@x.example and ***');
  });

  it.each([
    'npm_config_registry=https://r.example',
    'ghp_x',
    'ERR_PNPM_FETCH  GET https://registry.npmjs.org/left-pad: 404',
    'GET https://registry.npmjs.org/@types/node 200',
    'https://r.example:8080/path@x',
    'Progress: resolved 120, reused 118, downloaded 2, added 120',
  ])('leaves %s alone', (line) => {
    expect(redact(line)).toBe(line);
  });

  it('cuts a long line, without the word the cut went through', () => {
    const line = `${'word '.repeat(500)}${ghp}`;
    const hidden = redact(`${'x '.repeat(999)}${ghp}`);
    expect(hidden).toBe(`${'x '.repeat(999)}…`);
    expect(redact(line).length).toBeLessThanOrEqual(2001);
    expect(redact(line)).not.toContain('ghp_');
  });

  it('takes linear time on a long line with no spaces', () => {
    const started = performance.now();
    for (const line of ['a.'.repeat(500_000), 'a'.repeat(1_000_000)]) redact(line);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
