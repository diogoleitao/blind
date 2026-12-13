# Menu Bar Icon

blind's icon in the macOS menu bar lists your Open and Closed Sessions, so any of them is one click away. Choosing a Closed Session reopens it; see [Sessions](sessions.md#closed-sessions).

Its menu also offers New Session, [Open Settings (JSON)](../configuration/settings-file.md), [Open Keyboard Shortcuts (JSON)](../configuration/keyboard-shortcuts.md), Quit Blind and [Quit and End Shells](shells-outlive-the-app.md#quit-and-end-shells).

The Change Menu Bar Icon action lists the icons in the [Command Palette](command-palette.md), with the one in effect marked with `✓`, and shows each one as you move through the list. The `✓` stays on the one in effect wherever the selection moves. Choosing one keeps it, and Escape goes back to the one from before.

## Settings

- [`menuBarIcon`](../configuration/settings.md#menubaricon): whether the icon follows the menu bar's colour or keeps its own, which the Change Menu Bar Icon action also sets.
