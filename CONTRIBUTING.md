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

## Blind Spot's protocol version

`protocolVersion` in `src/blind-spot/protocol.ts` names the messages the app and Blind Spot exchange. An app that finds a Blind Spot of another version ends it, and every Shell with it, and starts its own.

Raise it with any change to a message's shape or meaning, the types it uses from `src/core` included, such as a new `ShellEvent` that reaches `PaneReport`. Two changes are the exception and leave the version as it is: a message gaining an optional field, and a message losing one. Blind Spot's Build can be older than the app's, and an app or Blind Spot of the same version copes with either. The app hears none of an added field from an older Blind Spot. An app or Blind Spot that still knows a removed field already handles its absence, because the field is optional. A removal that changes meaning, such as the field's information now travelling in another message, or an older app or Blind Spot acting wrongly on its absence, owes a bump as any change of meaning does.

`hello`, `shutdown`, and `welcome`'s `type`, `version` and `build` never change, except to gain or lose optional fields, so that any app can tell any Blind Spot's version and end it. `type` and `version`, which let any app tell any Blind Spot's version and end it, are required, and the check below holds them. `welcome`'s Shells and scrollback only travel between matching versions, so they change as any other message does.

Both mistakes cost something. A missed bump leaves a new app talking to an older Blind Spot whose messages no longer match. A needless bump makes the app end the running Blind Spot on install, and every Shell with it.

`src/blind-spot/protocol-copies.ts` holds two hand-written copies of the messages, which `npm run typecheck` checks against the live ones, each way:

- The current version's copy: every message as of the version stated next to it. A new message, a new required field, a field's type changed or a required field made optional fails until the version is raised and the copy rewritten, and raising the version without rewriting the copy fails too.
- The cross-version copy: `hello`, `shutdown`, and `welcome`'s `type`, `version` and `build`. Never replace it: those same changes to these fail whatever the version.

To bump, raise `protocolVersion`, then rewrite the current version's copy in place, with the new version next to it and every type spelled out in full, importing nothing, dropping any removed optional field it kept. Only the current version's copy is kept.

An added optional field passes the check without a bump, but add it to the current version's copy in the same change, leaving the version as it is: a field missing from the copy goes unchecked from then on, so a later change to its type would pass too.

A removed optional field passes the check the same way, leaving the version as it is. Keep it in the current version's copy, and in the cross-version copy where it applies, with a comment saying it was removed: an app or Blind Spot of the same version may still send it, so re-adding it with another type then fails, where a field taken out of the copy would let that through. The current version's copy drops it at the next bump. The cross-version copy keeps it for good, as an older Blind Spot of any version may still send it. Removing `welcome`'s `build` as a whole also takes `build` out of the keys `LiveWelcome` picks, or the check fails to compile.

One change gets no check, so the rule alone carries it: a change of meaning that keeps the shape, a removal that changes meaning included. Record it by raising the version and writing a new copy identical to the last except for its version and any removed optional field it kept.

The copies are written by hand rather than generated because TypeScript 7's native compiler offers no stable JavaScript API to resolve the types into a snapshot.

## Releases

Versions follow [semver](https://semver.org) and come from the commit types: `fix:`, `perf:` and `revert:` bump the patch, `feat:` the minor, and `!` after the type or a `BREAKING CHANGE:` footer the major. `build:`, `chore:`, `ci:`, `docs:`, `refactor:`, `style:` and `test:` commits don't make a release on their own and stay out of the changelog.

[release-please](https://github.com/googleapis/release-please) runs on every push to `main` (`.github/workflows/release-please.yml`, configured by `release-please-config.json` and `.release-please-manifest.json`) and keeps one release PR open. That PR bumps the version in `package.json` and `package-lock.json`, the version in the app's Build, and adds the release's entry to `CHANGELOG.md`. Once the PR is merged, release-please tags the merge commit `vX.Y.Z` and publishes a GitHub Release with the same notes. Don't edit or merge the release PR by hand.

The `release-schedule` workflow, `.github/workflows/release-schedule.yml`, merges the release PR every other Monday at 09:00 UTC, starting on 4 Jan 2027 (`FIRST_RELEASE`), then tags and publishes the release. It runs release-please itself after merging because a merge made with the workflow's `GITHUB_TOKEN` doesn't trigger other workflows, so `release-please.yml` never sees it: don't remove that step as a duplicate. With no open release PR, because nothing since the last release makes one, it does nothing. It only merges when the latest `CI` run for `main`'s head commit succeeded: when that run failed, is still running or is missing, the workflow fails without merging, GitHub emails whoever last changed its schedule (or whoever started a manual run), and the release waits for the next release Monday or a manual run. To release off-cycle, run the workflow from the Actions tab or with `gh workflow run release-schedule.yml`: a manual run skips the week check and keeps the CI check.

A release is a tag and its notes. Blind isn't distributed as a binary: installing stays building from source.
