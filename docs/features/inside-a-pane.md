# Inside a Pane

## Clickable links

`Cmd+click` opens URLs and file paths, including relative paths and `path:line:col`.

## Find in Pane

`Cmd+F`, or the Find in Pane action, searches the Pane's scrollback and shows the match count. Matches go from the newest to the oldest: typing selects the newest match, `Enter` selects the next older one and `Shift+Enter` the next newer one, wrapping around at either end. The newest match is `1 of` the count. Opening Find in Pane drops any text selected in the Pane. Escape or `Cmd+F` again closes it. After a click in the Pane, `Cmd+F` goes back to the search instead.

## Clear Screen

`Cmd+Shift+K`, or the Clear Screen action, moves the Current Pane's screen into its scrollback, so the prompt sits on the top line with the earlier output above it, still there to scroll back to. Only lines past the [`pane.scrollbackLines`](../configuration/settings.md#panescrollbacklines) limit drop off the top, as they do with any new output. While a full-screen program such as vim has the screen, or a program has set a scroll region, it does nothing.

## Copy and paste

`Cmd+C` copies and `Cmd+V` pastes.

## Keys sent to the Shell

These keys send the Shell something other than what a terminal sends by default, as iTerm2's Natural Text Editing does:

- `Option+Left` sends `Esc b`, which moves back a word.
- `Option+Right` sends `Esc f`, which moves forward a word.
- `Shift+Enter` sends `Esc Enter`, as `Option+Enter` does, which programs like Claude Code take as a newline.
- `Cmd+Backspace` sends `Ctrl+U`, which deletes to the start of the line in bash and the whole line in zsh's default emacs keymap.

A [keyboard shortcut](../configuration/keyboard-shortcuts.md) bound to `Cmd+Backspace` takes it instead.

## Terminal identity

Every Shell gets `TERM_PROGRAM=blind`, so programs can tell they're running in blind, even when blind was started from another terminal.
