import { createRequire } from 'node:module'
import type { KeyboardType } from '../core/key-bindings'

interface KeyboardAddon {
  keyboardType(): KeyboardType;
}

// Loads the native addon at `path`, which answers the physical layout of the keyboard last typed on. A failure to load
// answers undefined, leaving the key left of 1 matched as an ANSI keyboard's, rather than stopping the app.
export function loadKeyboardType (path: string): () => KeyboardType | undefined {
  try {
    const addon: KeyboardAddon = createRequire(import.meta.url)(path)
    return () => addon.keyboardType()
  } catch (error) {
    console.warn(`Couldn't load the native addon ${path}; the key left of 1 is taken to be an ANSI keyboard's:`, error)
    return () => undefined
  }
}
