/**
 * Removes credentials from a line of pnpm's or git's output before it is printed or reported:
 * a URL's user and password (the user is often the token itself, as in `https://<token>@github.com`
 * or `https://<token>:x-oauth-basic@github.com`), the value of npmrc's auth keys and of an
 * Authorization header, in text or JSON form, and whole tokens shaped like npm's, GitHub's and
 * GitLab's. A credential in another shape isn't caught.
 */
const PATTERNS: [RegExp, string][] = [
  // scheme://user:password@host, scheme://user@host and scheme://:password@host. The user part
  // runs to the last `@`, as URL parsers read it, so a password containing `@` is hidden whole.
  // The scheme is bounded so a long run of letters and dots can't make the match quadratic. A `/`
  // ends the match: `https://registry.example/@scope/pkg` has no user.
  [/(\b[a-z][a-z0-9+.-]{0,31}:\/\/)[^\s/]+@/gi, '$1***@'],
  // npmrc keys, often printed with their registry prefix (//r.example/:_authToken=...), also in
  // JSON form ("_authToken": "..."), as Node prints an object ('_authToken': '...'), escaped
  // inside a JSON string (\"_authToken\":\"...\"), with a quote left open, and as an environment
  // variable (NPM_CONFIG__AUTHTOKEN=...).
  [/(_authToken|_auth|_password)(\\?["']?\s*[:=]\s*\\?["']?)[^\s"'\\]+/gi, '$1$2***'],
  // `Authorization: Bearer x`, and the JSON forms `"authorization":"Bearer x"` and
  // `\"authorization\":\"Bearer x\"`.
  [/(authorization\\?["']?\s*[:=]\s*\\?["']?(?:Bearer|Basic|token)\s+)[^\s"'\\,}]+/gi, '$1***'],
  [/\bnpm_[A-Za-z0-9]{36}\b/g, '***'],
  // GitHub's personal (ghp_), OAuth (gho_), user-to-server (ghu_), server (ghs_) and refresh (ghr_).
  [/\bgh[pousr]_[A-Za-z0-9]{36}\b/g, '***'],
  [/\bgithub_pat_[A-Za-z0-9_]{82}\b/g, '***'],
  [/\bglpat-[A-Za-z0-9_-]{20,}/g, '***'],
];

/** Longer lines are cut: a minified bundle on one line says nothing a person can read. */
const LONGEST = 2000;

/**
 * A line cut to `LONGEST` characters, without the word the cut went through: a token cut in two
 * no longer matches its pattern, so its first half must not be shown.
 */
function cut(line: string): string {
  if (line.length <= LONGEST) return line;
  return `${line.slice(0, LONGEST).replace(/\S*$/, '')}…`;
}

export function redact(line: string): string {
  return PATTERNS.reduce(
    (text, [pattern, replacement]) => text.replace(pattern, replacement),
    cut(line)
  );
}
