import { describe, expect, it } from 'vitest';
import { redact } from '../src/redact';

const npm = `npm_${'a1B2'.repeat(9)}`;
const ghp = `ghp_${'a1B2'.repeat(9)}`;
const ghs = `ghs_${'a1B2'.repeat(9)}`;
const pat = `github_pat_${'a1_B'.repeat(20)}x1`;

describe('redact', () => {
  it.each([
    ['https://ada:hunter2@r.example/x', 'https://ada:***@r.example/x'],
    ['git+ssh://ada:hunter2@host/repo.git', 'git+ssh://ada:***@host/repo.git'],
    ['https://:hunter2@r.example/x', 'https://:***@r.example/x'],
    [`https://${ghs}@github.com/o/r.git`, 'https://***@github.com/o/r.git'],
    ['https://ada@r.example/x', 'https://***@r.example/x'],
    ['//r.example/:_authToken=abc123', '//r.example/:_authToken=***'],
    ['_authToken = "abc123"', '_authToken = "***"'],
    ['//r.example/:_auth=YWRhOmh1bnRlcjI=', '//r.example/:_auth=***'],
    ['//r.example/:_password=aHVudGVyMg==', '//r.example/:_password=***'],
    ['Authorization: Bearer abc.def', 'Authorization: Bearer ***'],
    ['AUTHORIZATION: Basic YWRhOmh1bnRlcjI=', 'AUTHORIZATION: Basic ***'],
    ['Authorization: token abc123', 'Authorization: token ***'],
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
    expect(redact(`https://a:b@x.example and ${npm}`)).toBe('https://a:***@x.example and ***');
  });

  it.each([
    'npm_config_registry=https://r.example',
    'ghp_x',
    'ERR_PNPM_FETCH  GET https://registry.npmjs.org/left-pad: 404',
    'Progress: resolved 120, reused 118, downloaded 2, added 120',
  ])('leaves %s alone', (line) => {
    expect(redact(line)).toBe(line);
  });
});
