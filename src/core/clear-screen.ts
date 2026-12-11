import type { ScrollRegion } from './scroll-region'

// What clearing an xterm.js terminal's screen needs of it, with a screen or headless.
export interface ClearableTerminal {
  rows: number;
  buffer: { active: { type: 'normal' | 'alternate'; cursorX: number; cursorY: number } };
  write(data: string, callback?: () => void): void;
}

// Once the terminal has taken in everything written to it so far, clears its screen into the scrollback: each line
// above the cursor's moves into the scrollback, and the cursor's line, with those below it, moves to the top. Leaves the
// screen as it is while a full-screen program has it, which has no scrollback, or while the program has set a scroll
// region, within which scrolling would erase lines. Calls `done` once it's through.
export function clearScreen (
  terminal: ClearableTerminal,
  scrollRegion: () => ScrollRegion | undefined,
  done?: () => void
) {
  terminal.write('', () => {
    const { type, cursorX, cursorY } = terminal.buffer.active
    if (type !== 'normal' || cursorY === 0 || scrollRegion()) return done?.()
    // Line feeds on the bottom row scroll the lines above the cursor's away; the cursor then goes back up to its line.
    terminal.write(`\x1b[${terminal.rows}B${'\n'.repeat(cursorY)}\x1b[${terminal.rows}A\x1b[${cursorX + 1}G`, done)
  })
}
