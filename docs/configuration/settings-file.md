# Settings file

Every setting lives in one file, `~/.config/blind/settings.jsonc`: JSON with comments allowed. The Open Settings (JSON) action, in the [Command Palette](../features/command-palette.md) and the [Menu Bar Icon](../features/menu-bar-icon.md)'s menu, opens it in the app macOS opens `.jsonc` files with, creating it first if it's missing, or shows it in Finder when no app opens them.

The Open Settings action, `Cmd+,`, lists every setting in the Command Palette and changes them there, writing them to this file; see [Open Settings](../features/command-palette.md#open-settings).

From the terminal: [`blind settings open`](../blind-command/settings.md#blind-settings-open) opens it in `$EDITOR`, or in its default app without one, creating it first if it's missing.

A setting the file leaves out is at its default, so the file only needs what you change.

Shortcuts live in a file of their own next to this one, the [keyboard shortcuts file](keyboard-shortcuts.md), `~/.config/blind/keyboard-shortcuts.jsonc` ([ADR 0006](../adr/0006-settings-and-keyboard-shortcuts-in-separate-files.md)). What this page says about where the file lives, changes applying on save and autocomplete holds for that file too.

## Running from the repo

blind run from the repo with `npm run dev` or `blind dev` keeps its settings file, keyboard shortcuts file and [themes folder](theme-files.md) in `~/.config/blind-dev/` instead, apart from the installed app's, so the two never share settings.

## Changes apply on save

blind watches each file and applies each change as you save it; there's nothing to restart.

A setting given a value it can't take, or that doesn't exist, is at its default, and a notification names it. A file that isn't JSON with comments leaves every setting as it was, and a notification says so. Either way, your keyboard shortcuts are unaffected.

## Autocomplete in your editor

blind writes the file's JSON schema, `settings.schema.json`, next to it every time it starts, so it always matches the version you're running. A new settings file names it in `$schema`:

```jsonc
{
  // Your editor suggests every setting and its default from the schema.
  "$schema": "./settings.schema.json"
}
```

An editor that reads `$schema`, such as VS Code, then suggests every setting with its description and default, and flags a value the setting can't take. The keyboard shortcuts file has its own schema, `keyboard-shortcuts.schema.json`.

## Groups and dotted names

Settings are grouped by what they act on, such as `pane` or `commandPalette`, and the docs name a setting by its group and its name joined by a dot, such as `pane.scrollBar` ([ADR 0004](../adr/0004-settings-grouped-by-glossary-term.md)). In the file, that is the setting inside its group:

```jsonc
{
  "$schema": "./settings.schema.json",
  "pane": { "scrollBar": "visible" },
  "theme": "Tokyo Night"
}
```

A few settings, such as `theme`, are in no group and go by their name alone.

## References

- [Settings](settings.md): every setting, with its values and default.
- [Keyboard shortcuts](keyboard-shortcuts.md): the keyboard shortcuts file, and every action's shortcut.
