# Sessions

A Session is a window of blind that holds one project: its Tabs, its Panes and their Shells. Keep one Session per project, each with its own name. Sessions persist across quits and OS restarts; see [Restore](restore.md).

## Names and Root directories

A Session's name is optional, and no two Sessions share one. Name a Session with the Rename Session action in the [Command Palette](command-palette.md).

An Unnamed Session shows under a numbered placeholder label, such as `Session 1`, followed by its working directory where there is room, such as `Session 1 (~/some/dir)`. The placeholder is not its name.

A Session can belong to a Root directory, set with Set Session Root and removed with Clear Session Root. Its new Tabs start there; see [Tabs and Panes](tabs-and-panes.md#start-directories). Setting a Root directory on an Unnamed Session names the Session after the last part of the directory's path.

The Tab bar shows the Session's label on a row below its Tabs.

## Cycling through Sessions

Hold Cmd and press the key left of 1, `` ` `` on an ANSI keyboard and `§` on an ISO one, to open the Session Switcher: a list of your Open Sessions in the middle of the window, with the one after the Current Session highlighted. Each further press moves the highlight down, and adding Shift moves it up. Let go of Cmd to switch to the highlighted Session. A quick press and release switches to the next Session without drawing the list, which appears only once Cmd has been held for a moment.

While the Session Switcher is open, press a row's number, 1 to 9, to switch to that Session at once, Enter to switch to the highlighted one, or Escape to stay where you are. It closes without switching when blind stops being the active app or the Hotkey hides it, and opening it closes the [Command Palette](command-palette.md). It lists Open Sessions only, and does nothing with fewer than two.

This shortcut can't be rebound. [`session.cycleMode`](../configuration/settings.md#sessioncyclemode) can make each press swap in the next Session at once instead, naming it in the Session Banner or showing nothing. The Next Session and Previous Session actions in the Command Palette always swap at once. `Cmd+N` (New Session) opens a new Session.

You can also jump to any Session from the [Command Palette](command-palette.md) or the [Menu Bar Icon](menu-bar-icon.md).

## Closed Sessions

Closing a Session's window, or the Close Session action, keeps the Session as a Closed Session, and its Shells keep running in the background. A Session with neither a name nor a Root directory is deleted instead, stopping its Shells, unless [`session.withoutNameOrRootOnClose`](../configuration/settings.md#sessionwithoutnameorrootonclose) is `keep`; quitting deletes such Sessions too, and Cmd+Q or Quit Blind asks first, naming them. Reopen a Closed Session from the [Command Palette](command-palette.md) or the [Menu Bar Icon](menu-bar-icon.md) to find each program as you left it, with everything it printed meanwhile. A Pane whose Shell exited meanwhile keeps its output and gets a fresh Shell.

## Deleting a Session

The Delete Session action removes a Session for good, open or closed, and stops its Shells. Its confirmation names the programs that end.

## Settings

- [`session.cycleOrder`](../configuration/settings.md#sessioncycleorder): the order Open Sessions are cycled through and listed in.
- [`session.cycleMode`](../configuration/settings.md#sessioncyclemode): whether Cmd and the key left of 1 open the Session Switcher or swap in the next Session at each press, with the Session Banner or without.
- [`session.withoutNameOrRootOnClose`](../configuration/settings.md#sessionwithoutnameorrootonclose): what closing a Session with neither a name nor a Root directory does to it.
