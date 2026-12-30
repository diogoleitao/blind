# Command Palette

`Cmd+K` opens the Command Palette, which fuzzy-searches every Session, Tab, Pane and [Workflow](workflows.md), and every action. Choose a Session, Tab or Pane to jump to it, a Workflow to start it, or an action to run it. Every action blind has is here, including those with no shortcut, such as [Check for Updates](check-for-updates.md), which a dev run leaves out. `Cmd+K` again closes it, whatever it is showing, without choosing anything.

## Searching only Sessions, Tabs, Hidden Tabs, Panes or Workflows

Start the query with `ss`, `tt`, `hh`, `pp` or `wf` to search only Sessions, Tabs, [Hidden Tabs](hidden-tabs.md), Panes or Workflows.

- `ss` lists Open Sessions before Closed ones.
- `tt`, `hh` and `pp` search every Open Session, unless their [settings](#settings) narrow them to the Current Session.
- `wf` lists nothing while you have no Workflow.

## Nesting

Before you type, the Command Palette lists only Sessions and actions, leaving Tabs and Panes to a search. It can instead list every Tab, then every Pane, after the Sessions, or list each Open Session's Tabs under it and each Tab's Panes under the Tab. Searching, and the `ss`, `tt`, `hh` and `pp` prefixes, list them flat either way.

## Kind markers

The Command Palette can mark Sessions, Tabs, Panes and Workflows with Ⓢ, Ⓣ, Ⓟ and Ⓦ before their names, unless [`commandPalette.nesting`](../configuration/settings.md#commandpalettenesting) is `hidden`.

## Open Settings

Open Settings, `Cmd+,`, lists every setting in the Command Palette, in the order the [Settings](../configuration/settings.md) page lists them, each with its value. The selected setting shows its description under it. Typing searches the settings by name. A setting the [settings file](../configuration/settings-file.md) gives a value it can't take shows the default it takes instead, marked `(invalid in settings.jsonc)`.

Choosing a setting lists its values, with the one in effect marked with `✓`. Choosing a value sets it in the settings file straight away, keeping the file's comments and other settings, and blind applies it as it applies a save by hand. The settings then come back with that setting selected. Escape goes back from a setting's values to the settings, and from the settings closes the Command Palette.

- `theme`, `menuBarIcon` and `activity.sound` list their values as Change Theme, Change Menu Bar Icon and Change Activity Sound do, previewing each one as you move through the list. Escape puts back the one from before.
- `pane.scrollbackLines`, `background.transparency`, `background.blurRadius` and `shell.program` take a value you type, which Enter sets. Until you type, the list shows the value in effect and what the setting takes. A number out of range or not whole, or an empty `shell.program`, sets nothing. `pane.scrollbackLines` also lists `unlimited`.

A settings file that isn't JSON with comments can't be changed this way until you fix it with Open Settings (JSON). If blind can't save the file, a notification says why, and the setting keeps its value.

Open Settings (JSON) opens the settings file itself; see [Settings file](../configuration/settings-file.md). Open Settings used to open the file: a shortcut you bound to `openSettings` now lists the settings, and `openSettingsJson` opens the file.

Open Keyboard Shortcuts (JSON) opens the keyboard shortcuts file, where every action's shortcut is set; see [Keyboard shortcuts](../configuration/keyboard-shortcuts.md). Shortcuts aren't listed by Open Settings.

## Moving it

Drag the Command Palette by its edge to move it up or down. Every Session's window opens it there, even after a restart, until the Reset Command Palette Position action puts it back.

## Settings

- [`commandPalette.sessionSearchOrder`](../configuration/settings.md#commandpalettesessionsearchorder): whether `ss` lists Open Sessions before Closed ones.
- [`commandPalette.tabSearchScope`](../configuration/settings.md#commandpalettetabsearchscope): whose Tabs `tt` searches, and whose Hidden Tabs `hh` searches.
- [`commandPalette.paneSearchScope`](../configuration/settings.md#commandpalettepanesearchscope): whose Panes `pp` searches.
- [`commandPalette.nesting`](../configuration/settings.md#commandpalettenesting): how the Command Palette lists Tabs and Panes before you type.
- [`commandPalette.kindMarkers`](../configuration/settings.md#commandpalettekindmarkers): whether Sessions, Tabs and Panes are marked with Ⓢ, Ⓣ and Ⓟ, and Workflows with Ⓦ.
