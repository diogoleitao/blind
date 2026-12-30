# Changelog

## 1.0.0 (2026-12-30)


### Features

* Check for Updates finds an Update on GitHub's main and installs it from a throwaway clone in a new Tab, warning first when it ends every Shell ([1ef9c10](https://github.com/diogoleitao/blind/commit/1ef9c103e74f8dbea579e0a8f9db4a3fd6e0ca67)), closes [#155](https://github.com/diogoleitao/blind/issues/155)
* Cmd+B for the Activity Sidebar can't be rebound ([04b1cde](https://github.com/diogoleitao/blind/commit/04b1cde7f2816b1b64cb8bb78330078b3db49ca8)), closes [#148](https://github.com/diogoleitao/blind/issues/148)
* Cmd+F closes Find in Pane when pressed again ([95a185e](https://github.com/diogoleitao/blind/commit/95a185eb658d8a552605967ac8da6a60abe19932))
* Cmd+O opens the Overview, listing every Open Session and its Tabs ([df9468e](https://github.com/diogoleitao/blind/commit/df9468e25d81977c01dda1c11cb3ebfc5f1b3238)), closes [#149](https://github.com/diogoleitao/blind/issues/149)
* Command Palette query starting with hh lists only Hidden Tabs, from the Sessions commandPalette.tabSearchScope gives, as tt does for every Tab ([5e2a650](https://github.com/diogoleitao/blind/commit/5e2a65016b366692d355a3de20c44f95760a063e)), closes [#170](https://github.com/diogoleitao/blind/issues/170)
* Edit Workflow opens a Workflow's file for editing ([a5e32d9](https://github.com/diogoleitao/blind/commit/a5e32d936a80b9e54d852e672549ca22d0f385f3)), closes [#153](https://github.com/diogoleitao/blind/issues/153)
* Escape closes the Activity Sidebar, and Cmd+K closes the Command Palette ([17e1a6e](https://github.com/diogoleitao/blind/commit/17e1a6e9c2fda04ccf55800412d29a10dfbcd0e5))
* the first Blind Spot failure of a launch offers to report it as a GitHub issue filled in with what's needed to diagnose it ([3b404fd](https://github.com/diogoleitao/blind/commit/3b404fd8d65c44f42474f14bfb584a3972b5484e)), closes [#162](https://github.com/diogoleitao/blind/issues/162)


### Bug Fixes

* a second copy of Blind quits and the running one shows the app, so the two no longer push each other off Blind Spot ([766f371](https://github.com/diogoleitao/blind/commit/766f3711784f7d409e23446c6130b6ad18d96f89)), closes [#125](https://github.com/diogoleitao/blind/issues/125)
* a Shell that fails to start leaves a Failed Pane, which shows why and starts its Shell again on Enter, instead of ending Blind Spot and every Shell with it ([a1cdfb7](https://github.com/diogoleitao/blind/commit/a1cdfb75c90414d5ddc3bae1b07b0482171e8a1a)), closes [#161](https://github.com/diogoleitao/blind/issues/161)
* after Blind Spot is lost, each fresh Shell takes its window's terminal size, not Blind Spot's starting 80x24 ([93f03f9](https://github.com/diogoleitao/blind/commit/93f03f9bae6eb5e929546ae20d92a0dfb4343e81)), closes [#145](https://github.com/diogoleitao/blind/issues/145)
* Blind Spot ending on a signal, e.g. on an OS restart or shutdown, or once the app has begun quitting, no longer shows the Blind Spot failure box or notification, and quitting starts no fresh Blind Spot ([c4b34e2](https://github.com/diogoleitao/blind/commit/c4b34e2f15ccc543012019156dcc472b2c1d4ea5)), closes [#165](https://github.com/diogoleitao/blind/issues/165)
* Check for Updates says Blind is up to date, or that an Update is already being installed, in a dialog that stays until dismissed, not a Banner that fades too soon ([2eb04d0](https://github.com/diogoleitao/blind/commit/2eb04d0ed32736d2728c9134b5c28f3b53a11018))
* every line in Blind Spot's log starts with a timestamp, and the log says when Blind Spot started and how it ended ([ff6c41b](https://github.com/diogoleitao/blind/commit/ff6c41b5f22c8e0f2bada664122e7fd88f338f87)), closes [#163](https://github.com/diogoleitao/blind/issues/163)
* opening the running Blind.app again from Finder or Spotlight shows the app, as a second copy does ([86ebf4c](https://github.com/diogoleitao/blind/commit/86ebf4c93b54236cda2ed49e0b3b9abb63d59f7d)), closes [#126](https://github.com/diogoleitao/blind/issues/126)
* starting a Shell no longer leaves a pty open in Blind Spot, so ptys don't run out while it runs ([76f65fc](https://github.com/diogoleitao/blind/commit/76f65fc38b7aba68e04c78c1affb4247a716ee66)), closes [#160](https://github.com/diogoleitao/blind/issues/160)


### Continuous Integration

* release-please keeps a release PR open for main, starting at 1.0.0 ([7268126](https://github.com/diogoleitao/blind/commit/72681269b608169d3446c1370b3500d5c9bf71db)), closes [#120](https://github.com/diogoleitao/blind/issues/120)
