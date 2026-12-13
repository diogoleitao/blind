# Settings and keyboard shortcuts live in separate files

Supersedes ADR 0004's "`keyBindings` stays one block". Every setting lives in `settings.jsonc`, grouped by glossary term as ADR 0004 describes, and every action's shortcut lives in `keyboard-shortcuts.jsonc` as a flat map from action name to shortcut. Each file has one shape, each has its own Open … (JSON) action, schema and notices, and a broken file freezes only its own half, so a typo in a shortcut doesn't freeze the theme. Open Settings and `blind settings` already treated shortcuts apart from every other setting; the split puts that line on disk.

## Considered Options

- **One file, as before**: one place to look, but two shapes in one file, and one parse error froze settings and shortcuts alike.
- **A wrapped `keyboardShortcuts` block in its own file**: a level of nesting the file name already says.
- **Reading `config.jsonc` and the new files together, the new ones winning**: no copy step, but a period where editing `config.jsonc` works until it silently doesn't, and notices would have to say which file a value came from.
