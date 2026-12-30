# Check for Updates

The Check for Updates action, in the [Command Palette](command-palette.md) and the [Menu Bar Icon](menu-bar-icon.md)'s menu, asks GitHub whether `main` on [blind's repository](https://github.com/diogoleitao/blind) has commits newer than the [Build](show-build.md) you're running. It has no shortcut until you give it one, as `checkForUpdates` in the [keyboard shortcuts file](../configuration/keyboard-shortcuts.md). blind checks only when you run it, never on its own.

A dev run, from `npm run dev` or [`blind dev`](../blind-command/dev.md), offers no Check for Updates, and a shortcut bound to it does nothing there.

## What it finds

- **Up to date**: a dialog says `Blind is up to date`, where the quit confirmation shows, until you dismiss it with Return, Escape or a click on OK. Nothing else happens.
- **An Update is available**: a box names the commit you're running, `main`'s commit, and how many commits apart they are, with **Install…** and **Not now**. Not now changes nothing.
- **The check failed**: a box says why, with **OK**. Being offline, reaching GitHub's limit on requests made without signing in (the box says when to try again), and a Build whose commit isn't an older commit on `main`, such as one built from a commit not yet pushed, all fail the check.

When `main` runs Blind Spot, which holds the Shells (see [Shells that outlive the app](shells-outlive-the-app.md#blind-spot)), at another protocol version than yours, the box also warns that installing ends every Shell, and lists the programs running in each Session, as [Quit and End Shells](shells-outlive-the-app.md#quit-and-end-shells) does. Sessions come back with fresh Shells as blind restarts.

## Installing

Install… opens a new Tab in the Current Session, the update Tab, which:

1. clones blind's repository into a new folder under `$TMPDIR`, apart from any clone you work in
2. builds whatever `main` is at that moment, and installs it into `/Applications` with `npm run install-app`, its output shown in the Tab
3. removes the folder.

Then it asks blind to restart into the new copy, which you confirm as you confirm quitting; Cancel keeps the old copy running until you next quit. The Tab then closes.

When any step fails, the folder is still removed and `/Applications/Blind.app` is left as it was. The Tab stays open with the output and asks `Report this failure? [y/N]`. `y` opens a new issue on blind's repository in your browser, filled in with the end of the output, the commit it was building, the Build you're running, and the versions of macOS, `node` and `npm`, with your home folder shown as `~`. Nothing is sent until you submit it there. Enter or `n` opens nothing.

While the update Tab is open, including after blind restarts meanwhile or while its Session is closed, Check for Updates checks nothing: it makes that Tab the Current Tab, and a dialog like the up to date one says an Update is already being installed. Close the Tab to check again. A Tab whose Shell has ended and started afresh, such as after quitting ended the Shells, is no longer the update Tab.

The check doesn't pin the commit it found: a commit that reaches `main` between the check and the clone is installed too, unwarned if it changes Blind Spot's protocol version. A notification then says the Shells ended as blind restarts.

From the terminal: [`blind install`](../blind-command/install.md) builds and installs the last commit of the clone you work in.
