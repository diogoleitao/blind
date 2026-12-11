# Inside a Pane

## Clickable links

`Cmd+click` opens URLs and file paths, including relative paths and `path:line:col`.

## Find in Pane

`Cmd+F`, or the Find in Pane action, searches the Pane's scrollback and shows the match count. Matches go from the newest to the oldest: typing selects the newest match, `Enter` selects the next older one and `Shift+Enter` the next newer one, wrapping around at either end. The newest match is `1 of` the count. Opening Find in Pane drops any text selected in the Pane.

## Clear Screen

`Cmd+Shift+K`, or the Clear Screen action, moves the Current Pane's screen into its scrollback, so the prompt sits on the top line with the earlier output above it, still there to scroll back to. Only lines past the [`pane.scrollbackLines`](../configuration/settings.md#panescrollbacklines) limit drop off the top, as they do with any new output. While a full-screen program such as vim has the screen, or a program has set a scroll region, it does nothing.

## Copy and paste

`Cmd+C` copies and `Cmd+V` pastes.

## Terminal identity

Every Shell gets `TERM_PROGRAM=blind`, so programs can tell they're running in blind, even when blind was started from another terminal.
