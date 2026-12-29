# Privacy policy: vibeproof

**Last updated:** 2026-12-30

**Maintainer:** Mohit Kale

## Summary

vibeproof has no server, no analytics and no telemetry. The maintainer receives nothing. It is a set of instructions and small scripts that run on your computer.

## What the scripts read and send

| Script | Reads | Sends |
| --- | --- | --- |
| `review.mjs` | Files in the project you choose | Nothing |
| `review.mjs --online` | The same | Package names to registry.npmjs.org and pypi.org. Package names and versions to api.osv.dev. The skill asks you first. A private package name is sent too. |
| `fetch-repo.mjs` | A public GitHub repository | A normal git download request to github.com, without your sign-in |
| `access-test.mjs`, `load-test.mjs` | Your plan, and test sign-in details from environment variables | Requests to the app you name, only on your computer or a test site you confirm |
| `seo-check.mjs` | Up to 30 pages of the site you name | Normal page requests to that site |
| `site-check.mjs` | The first page of a site you confirm is yours, up to 40 of its script files, and four fixed addresses such as `/.env` | Normal page requests to that site, without a sign-in |
| `estimate-cost.mjs` | Your cost file | Nothing |

A secret that the review finds is never printed. The report names only the file, the line and the kind of key.

The temporary copy of a GitHub repository is deleted at the end of the review. If the review is stopped halfway, a folder whose name starts with `vibeproof-` can stay in your system's temporary folder.

## Your AI assistant

Your assistant reads your code and the reports to do the review. That text goes to the company that runs the assistant, such as Anthropic, OpenAI or Cursor, under your agreement with them. Do not review a project that you may not share with them.

## Contact

Please use the issue tracker of the repository. Do not post secrets, private code or reports there.
