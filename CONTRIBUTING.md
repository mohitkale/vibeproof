# Contributing to vibeproof

Thank you for helping. The most useful reports are a real problem that vibeproof missed, and a false alarm. For both, open an issue with a few lines of made-up code that show it. Never post a real key or private code.

## Run the tests

You need Node.js 22 or later. There is nothing to install.

```bash
node --test tests/*.test.mjs
```

The tests also check the texts: no long dashes, no personal addresses, and the numbers in the README must match [docs/proof.md](docs/proof.md).

## Add or change a check

1. The rules are in `skills/launch-review/scripts/lib/`. The live site check is in `skills/check-live-site/scripts/`.
2. Add two tests: code with the problem that must be found, and correct code that must stay quiet. A false alarm costs people more time than a missed small problem.
3. If the problem is a common one, plant it in `demo/broken-app`, and list it in `demo/planted.json`. The app in `demo/sound-app` must always stay at zero problems.
4. Build made-up keys in tests from parts, so that secret scanners do not report them.
5. Files in `shared/` are copied into the skills. Change them in `shared/`, then run `node scripts/sync-shared.mjs`.
6. Run `node scripts/prove.mjs`. It writes `docs/proof.md` again. Then update the numbers in the README.

## Rules for every script

- No dependencies.
- It reads only, and never runs code from the project.
- It never prints a secret.
- Every finding says what could happen, the smallest fix, and how to check the fix, in plain words.

By contributing, you agree that your work is published under the [MIT license](LICENSE).
