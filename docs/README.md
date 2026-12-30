# blind documentation

What blind can do, how to set it up the way you like, and how to use it day to day. Terms such as Session, Tab and Pane are defined in [`GLOSSARY.md`](../GLOSSARY.md).

## Usage

- [Getting started](usage/getting-started.md): bring blind down with the Hotkey, name a first Session, split a Pane, open the Command Palette and hide blind again.
- [One Session per project](usage/one-session-per-project.md): name a Session, set its Root directory, open one per project and switch between them.
- [Leaving programs running](usage/leaving-programs-running.md): close a Session or quit blind while claude or a build runs, come back to its output, and end it when you want it gone.
- [Following Activity](usage/following-activity.md): find out when Claude Code finishes in another Session, from the Tab bar, the Activity Sidebar and the Activity Sound.

## Features

- [Hotkey](features/hotkey.md): bring blind down over every app on one key, and keep it out of the Dock and `Cmd+Tab`.
- [Sessions](features/sessions.md): one Session per project, named or not, cycled through in the Session Switcher, closed and reopened, or deleted.
- [Shells that outlive the app](features/shells-outlive-the-app.md): quit blind and every program keeps running, held by Blind Spot, except in a Session with neither a name nor a Root directory.
- [Restore](features/restore.md): every Session comes back with its Tabs, splits, working directories and scrollback.
- [Tabs and Panes](features/tabs-and-panes.md): Tabs, nested splits, titles, start directories, Shells that fail to start, and closing.
- [Hidden Tabs](features/hidden-tabs.md): take a Tab out of the Tab bar without closing it.
- [Command Palette](features/command-palette.md): search every Session, Tab, Pane, Workflow and action with `Cmd+K`, and change settings with Open Settings, `Cmd+,`.
- [Workflows](features/workflows.md): start a fixed list of Steps you set up for something you do regularly, filling in values as it starts, and create one from an example, import one, or open one for editing.
- [Activity](features/activity.md): see which Panes want your attention, and list them in the Activity Sidebar.
- [Overview](features/overview.md): list every Open Session and its Tabs with `Cmd+O`, and see where Claude Code is Thinking.
- [Inside a Pane](features/inside-a-pane.md): clickable links, Find in Pane, keys sent to the Shell and terminal identity.
- [Appearance](features/appearance.md): Themes, importing them from other terminals, and see-through windows.
- [Menu Bar Icon](features/menu-bar-icon.md): every Session one click away from the menu bar.
- [Show Build](features/show-build.md): the version and commit blind and Blind Spot are running.
- [Check for Updates](features/check-for-updates.md): find out whether `main` on GitHub has newer commits, and build and install them in a new Tab.
- [Limitations](features/limitations.md): what blind can't do yet.

## Configuration

- [Settings file](configuration/settings-file.md): where the settings file and the keyboard shortcuts file live, how changes apply, editor autocomplete, and how settings are named.
- [Settings](configuration/settings.md): every setting, with its values and default.
- [Keyboard shortcuts](configuration/keyboard-shortcuts.md): the keyboard shortcuts file, every action's shortcut, and how to rebind it.
- [Theme files](configuration/theme-files.md): write a Theme file, or import one from another terminal.
- [Workflow files](configuration/workflow-files.md): write a Workflow file, its Type and Action Steps and placeholders.
- [Activity Sound](configuration/activity-sound.md): the sound a Pane gaining Activity plays, when it plays, and how to choose it.

## The `blind` command

- [The `blind` command](blind-command/README.md): put the command on your `PATH` with `npm link`, and every command it has.
- [`blind settings`](blind-command/settings.md): list every setting and change it in the terminal, or open the settings file in your editor.
- [`blind shortcuts open`](blind-command/shortcuts.md): open the keyboard shortcuts file in your editor.
- [`blind themes import`](blind-command/themes-import.md): make a Theme file from another terminal's theme.
- [`blind workflows import`](blind-command/workflows-import.md): save a Workflow file someone else wrote into the workflows folder.
- [`blind install`](blind-command/install.md): build and install the last commit, and restart a running Blind into it.
- [`blind link`](blind-command/link.md): rebuild the `blind` command and link it again.
- [`blind dev`](blind-command/dev.md): run blind from the repo, from any directory.
