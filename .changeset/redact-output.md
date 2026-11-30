---
"create-ts-monorepo-starter": patch
---

Credentials in the pnpm and git output the CLI quotes are now hidden: a URL's user and password (the user is often a token, as in `https://<token>@github.com`), npm's `_authToken`, `_auth` and `_password` values (also in JSON form, as Node prints an object, and as environment variables), `Authorization` headers (Bearer, Basic and token, also in JSON form), and npm, GitHub and GitLab tokens show as `***`. Lines longer than 2,000 characters are cut. This covers the last lines shown when an install fails, the lines quoted when pnpm can't switch versions, and git's warnings.
