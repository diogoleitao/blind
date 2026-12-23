# Shells that outlive the app

Quitting blind, however it stops, leaves every Shell running, so claude, vim or a build go on while blind is gone. The exception is a Session with neither a name nor a Root directory, which quitting deletes, stopping its Shells, unless [`session.withoutNameOrRootOnClose`](../configuration/settings.md#sessionwithoutnameorrootonclose) is `keep`. The next time blind starts, it shows each program as you left it, with everything it printed meanwhile. A Pane whose Shell exited meanwhile keeps its output and gets a fresh Shell.

While no window shows a Pane, its program can still raise [Activity](activity.md).

An OS restart still ends every Shell. After one, [Restore](restore.md) brings back your Sessions with fresh Shells.

## Blind Spot

A background process, Blind Spot, holds the Shells while blind is gone. It ends on its own once none is left. Why blind works this way is in [ADR 0005](../adr/0005-shells-outlive-the-app-in-a-background-process.md).

### When Blind Spot fails

Should Blind Spot end without being asked, every Shell ends with it. blind starts a fresh Blind Spot at once, and each Pane of an Open Session keeps what its Shell printed, marked off, above a fresh Shell. Should blind fail to reach Blind Spot as it starts, it can't run any Shell, so it says why, names Blind Spot's log, `blind-spot.log`, and quits.

The first time either happens after blind starts, a box says so, with two buttons:

- **Report…** opens a new issue on blind's GitHub repository in your browser, filled in. Nothing is sent until you submit it there, and you can edit it first.
- **Not now** drops the report. It isn't offered again.

The issue holds which of the two happened and when, the version and commit of blind and of Blind Spot, the macOS version, how many Sessions and Shells there were, and Blind Spot's log since it last started, its oldest lines left out when it's too long for the link. Your home folder is written as `~`. It holds nothing else: no Session or Tab names, no working directories, no Shell output.

Blind Spot ending again before blind quits shows a notification instead of the box.

Blind Spot ending on a signal, such as macOS restarting or shutting down, `kill`, or Activity Monitor's Quit, isn't a failure, and neither is Blind Spot ending once blind has begun quitting: neither shows the box or the notification. Its Shells still end with it, so outside quitting each Pane keeps what its Shell printed, marked off, above a fresh Shell, as it does after a failure.

A single Shell failing to start doesn't end Blind Spot: its Pane becomes a [Failed Pane](tabs-and-panes.md#when-a-shell-fails-to-start) and every other Shell runs on. Blind Spot's log gets a line for it, with the Pane, the shell, its directory, how many Shells and open files Blind Spot had, and why.

## Quit and End Shells

Quit and End Shells, in the [Command Palette](command-palette.md) and the [Menu Bar Icon](menu-bar-icon.md)'s menu, quits blind and ends every Shell, naming the programs it ends first. It has no shortcut by default; bind one in the [keyboard shortcuts file](../configuration/keyboard-shortcuts.md) as `quitAndEndShells`.

## Settings

- [`shell.onQuit`](../configuration/settings.md#shellonquit): whether quitting leaves every Shell running or ends them.
