# Changelog

The format is based on Keep a Changelog, and this project uses semantic versioning.

## [1.1.0] - 2026-12-30

### Added

- `check-live-site`: looks at your running site from the outside for keys in browser files, sign-in cookies, https, security headers, open CORS, public `.env` and `.git` files, source maps and error pages.
- `launch-review` now finds request text that the server puts into a page, unescaped values in EJS, Handlebars and Jinja templates, unchecked MongoDB searches, redirects to any address, unsafe uploads, and system commands in Python.
- Sign-in cookies without `Secure`, with `SameSite=None` or with `httpOnly: false`, also in Flask and Django.
- Keys of Gemini, Groq, xAI, OpenRouter, Perplexity, Hugging Face, Replicate, npm and Google service accounts, and AI, email and other private keys in settings that are copied into the browser code.

### Fixed

- Firebase and Google Maps web keys, which are made to be public, are no longer reported as leaked secrets.

## [1.0.0] - 2026-12-28

### Added

- `launch-review`: one command that reviews a project, a folder or a public GitHub repository in 13 areas and gives a ready or not ready verdict.
- `plan-architecture`: plain questions, then the simplest architecture that fits.
- `test-user-access`: two test users try to reach each other's records in the running app.
- `load-test-and-cost`: a small, capped load test and a cost estimate with sources.
- `seo-readiness`: search and AI search checks for a running site.
- Two demo apps, one broken and one sound, and `scripts/prove.mjs`, which runs every check against them and writes `docs/proof.md`.
