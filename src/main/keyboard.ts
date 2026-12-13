import { createRequire } from 'node:module'
import type { KeyboardType } from '../core/key-bindings'

interface KeyboardAddon {
  keyboardType(): KeyboardType;
  watchSessionCycleKey(listener: (backwards: boolean) => void): void;
}

// What the native addon in `native/` tells about the keyboard. Without the addon, keys are matched as on an ANSI
// keyboard, and Cmd and the key left of 1 reach the window's key events only when no macOS shortcut uses them.
export interface Keyboard {
  // The physical layout of the keyboard last typed on, absent when it isn't known.
  type(): KeyboardType | undefined;
  // Calls `listener` for each press of Cmd and the key left of 1 in Blind's windows, `backwards` with Shift, which then
  // never reaches the window's key events.
  watchSessionCycleKey(listener: (backwards: boolean) => void): void;
}

// Loads the addon at `path`. A failure to load leaves the keyboard unknown rather than stopping the app.
export function loadKeyboard (path: string): Keyboard {
  try {
    const addon: KeyboardAddon = createRequire(import.meta.url)(path)
    return {
      type: () => addon.keyboardType(),
      watchSessionCycleKey: (listener) => addon.watchSessionCycleKey(listener),
    }
  } catch (error) {
    console.warn(`Couldn't load the native addon ${path}; the key left of 1 is taken to be an ANSI keyboard's:`, error)
    return { type: () => undefined, watchSessionCycleKey () {} }
  }
}
