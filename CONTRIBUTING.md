# Contributing

## Commit messages

Every commit must follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).

## Linting

Code follows [neostandard](https://github.com/neostandard/neostandard), standard.js for TypeScript, used as it is so style is never up for debate. Run `npm run lint` to check and `npm run lint:fix` to fix what can be fixed automatically. When code breaks a rule, change the code: `eslint.config.js` gets no rule overrides and no neostandard style options.

## User docs

The user docs live under `docs/`, indexed by `docs/README.md`. A change to user-visible behaviour updates its page under `docs/` (Usage, Features, Configuration or The `blind` command) in the same commit. Adding or removing a feature also updates its one-line entry in the README and its line in `docs/README.md`. The Settings and Keyboard shortcuts pages under `docs/configuration/`, and the Action Steps table in the Workflow files page there, are generated from the code: run `npm run docs` and commit the result rather than editing them by hand. The table sits between two comments in the otherwise hand-written page, and `npm run docs` rewrites only what lies between them. `npm test` fails when any of them is out of date.

## Git hooks

`npm install` points git at `.githooks`, whose `pre-commit` hook runs `npm run lint`, `npm run typecheck` and `npm test` and aborts the commit on the first failure. It checks every file on disk, so what is staged makes no difference to the result. `git commit --no-verify` skips it.

## CI

The `CI` workflow, `.github/workflows/ci.yml`, runs the same checks as the `pre-commit` hook on a macOS runner, for every push to `main` and every pull request. A commit made with `--no-verify` still gets checked there. It runs on macOS because Blind is a macOS app, and node-pty starts Shells on macOS through a code path it doesn't use on Linux, which tests such as the pty leak check in `src/blind-spot/spawn-shell.test.ts` only exercise there.

## Releases

Versions follow [semver](https://semver.org) and come from the commit types: `fix:`, `perf:` and `revert:` bump the patch, `feat:` the minor, and `!` after the type or a `BREAKING CHANGE:` footer the major. `build:`, `chore:`, `ci:`, `docs:`, `refactor:`, `style:` and `test:` commits don't make a release on their own and stay out of the changelog.

[release-please](https://github.com/googleapis/release-please) runs on every push to `main` (`.github/workflows/release-please.yml`, configured by `release-please-config.json` and `.release-please-manifest.json`) and keeps one release PR open. That PR bumps the version in `package.json` and `package-lock.json`, the version in the app's Build, and adds the release's entry to `CHANGELOG.md`. Once the PR is merged, release-please tags the merge commit `vX.Y.Z` and publishes a GitHub Release with the same notes. Don't edit or merge the release PR by hand.

The `release-schedule` workflow, `.github/workflows/release-schedule.yml`, merges the release PR every other Monday at 09:00 UTC, starting on 4 Jan 2027 (`FIRST_RELEASE`), then tags and publishes the release. It runs release-please itself after merging because a merge made with the workflow's `GITHUB_TOKEN` doesn't trigger other workflows, so `release-please.yml` never sees it: don't remove that step as a duplicate. With no open release PR, because nothing since the last release makes one, it does nothing. It only merges when the latest `CI` run for `main`'s head commit succeeded: when that run failed, is still running or is missing, the workflow fails without merging, GitHub emails whoever last changed its schedule (or whoever started a manual run), and the release waits for the next release Monday or a manual run. To release off-cycle, run the workflow from the Actions tab or with `gh workflow run release-schedule.yml`: a manual run skips the week check and keeps the CI check.

A release is a tag and its notes. Blind isn't distributed as a binary: installing stays building from source.
