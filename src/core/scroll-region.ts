// The rows a program has the screen scroll within, counted from 1, as it set them.
export interface ScrollRegion {
  top: number;
  bottom: number;
}

// What watching an xterm.js terminal's scroll region needs of it, with a screen or headless.
export interface ParsingTerminal {
  rows: number;
  parser: {
    registerCsiHandler(
      id: { prefix?: string; intermediates?: string; final: string },
      callback: (params: (number | number[])[]) => boolean
    ): unknown;
    registerEscHandler(id: { intermediates?: string; final: string }, callback: () => boolean): unknown;
  };
  onResize(listener: () => void): unknown;
}

// Watches the scroll region the program in the terminal sets, which xterm.js keeps to itself. Answers it, or undefined
// while it is the whole screen, as it is again once the terminal resizes or the program resets it.
export function watchScrollRegion (terminal: ParsingTerminal): () => ScrollRegion | undefined {
  let scrollRegion: ScrollRegion | undefined
  const forget = () => {
    scrollRegion = undefined
    return false
  }
  // Returning false leaves each sequence to the terminal's own handling too.
  terminal.parser.registerCsiHandler({ final: 'r' }, (params) => {
    const top = typeof params[0] === 'number' && params[0] > 0 ? params[0] : 1
    const bottom = typeof params[1] === 'number' && params[1] > 0 ? params[1] : terminal.rows
    if (top < bottom) scrollRegion = top === 1 && bottom === terminal.rows ? undefined : { top, bottom }
    return false
  })
  terminal.parser.registerEscHandler({ final: 'c' }, forget)
  terminal.parser.registerCsiHandler({ intermediates: '!', final: 'p' }, forget)
  terminal.onResize(forget)
  return () => scrollRegion
}
