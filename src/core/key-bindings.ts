// The physical layout of the keyboard a key was pressed on, as macOS reports it.
export type KeyboardType = 'ansi' | 'iso' | 'jis'

// A key pressed in a Session's window as the keyboard reports it: `key` is what the key produces under the layout and
// modifiers, e.g. `}` for Shift+], and `code` names the physical key, e.g. `BracketRight`. `keyboard` is the keyboard's
// physical layout, absent when it isn't known.
export interface KeyPress {
  key: string;
  code: string;
  meta: boolean;
  shift: boolean;
  alt: boolean;
  control: boolean;
  keyboard?: KeyboardType;
}

// A key with the modifiers that must be held, and no others. `key` is lowercase, or a key name like `arrowleft`.
export interface Shortcut {
  key: string;
  meta: boolean;
  shift: boolean;
  alt: boolean;
  control: boolean;
}

const modifierNames: Record<string, keyof Omit<Shortcut, 'key'>> = {
  cmd: 'meta',
  command: 'meta',
  shift: 'shift',
  alt: 'alt',
  option: 'alt',
  ctrl: 'control',
  control: 'control',
}

// Keys written by name, as their `KeyPress` keys in lowercase.
const keyNames: Record<string, string> = {
  left: 'arrowleft',
  right: 'arrowright',
  up: 'arrowup',
  down: 'arrowdown',
  enter: 'enter',
  return: 'enter',
  tab: 'tab',
  space: ' ',
  backspace: 'backspace',
  delete: 'delete',
  escape: 'escape',
  esc: 'escape',
  home: 'home',
  end: 'end',
  pageup: 'pageup',
  pagedown: 'pagedown',
  plus: '+',
  ...Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`f${index + 1}`, `f${index + 1}`])),
}

// A shortcut written like `Cmd+Shift+D`: modifiers, then one character or key name, joined by `+`, ignoring case.
// Undefined unless it holds Cmd or Ctrl, so no binding takes typed characters, Shifted or Optioned ones included, from
// the Pane's terminal.
export function parseShortcut (text: string): Shortcut | undefined {
  const parts = text.split('+').map((part) => part.trim().toLowerCase())
  const last = parts.pop()!
  const key = keyNames[last] ?? ([...last].length === 1 ? last : undefined)
  if (key === undefined) return undefined
  const shortcut: Shortcut = { key, meta: false, shift: false, alt: false, control: false }
  for (const part of parts) {
    const modifier = modifierNames[part]
    if (!modifier) return undefined
    shortcut[modifier] = true
  }
  return shortcut.meta || shortcut.control ? shortcut : undefined
}

export function sameShortcut (a: Shortcut, b: Shortcut) {
  return a.key === b.key && a.meta === b.meta && a.shift === b.shift && a.alt === b.alt && a.control === b.control
}

// Keys Shift turns into other characters, matched by what they produce unshifted.
const unshiftedKeys: Record<string, string> = { '{': '[', '}': ']', '~': '`' }

// Punctuation and digits, matched by their key's position too, since Shift and keyboard layouts change what they
// produce.
const positionalKeys: Record<string, string> = {
  Backquote: '`',
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  ...Object.fromEntries(Array.from({ length: 10 }, (_, digit) => [`Digit${digit}`, String(digit)])),
}

export function matchesShortcut (keyPress: KeyPress, shortcut: Shortcut) {
  const { meta, shift, alt, control } = keyPress
  if (meta !== shortcut.meta || shift !== shortcut.shift || alt !== shortcut.alt || control !== shortcut.control) {
    return false
  }
  const key = keyPress.key.toLowerCase()
  return [key, unshiftedKeys[key], positionalKeys[keyPress.code], optionLetter(keyPress)].includes(shortcut.key)
}

// The Activity Sidebar's shortcut, which isn't configurable: Cmd+B, and no binding takes it.
export const activitySidebarShortcut = parseShortcut('Cmd+B')!

// The Overview's shortcut, which isn't configurable: Cmd+O, and no binding takes it.
export const overviewShortcut = parseShortcut('Cmd+O')!

// The Session Switcher's shortcut, which isn't configurable: Cmd and the key left of 1, Shift going backwards. That key
// is Backquote on an ANSI keyboard, where an ISO keyboard has the key next to left Shift instead. On an ISO keyboard
// it's IntlBackslash, which it may not report, so it's also matched by the `§` it types on the U.S. layout, `±` with
// Shift.
export function isSessionCycleKey ({ meta, alt, control, code, key, keyboard }: KeyPress) {
  if (!meta || alt || control) return false
  if (keyboard === 'iso') return code === 'IntlBackslash' || ['§', '±'].includes(key)
  return code === 'Backquote'
}

// Option turns a letter into another character, e.g. `∂` for D, so with Option held a letter matches by its key's
// position. Without Option, letters match by what they produce, following the keyboard layout.
function optionLetter ({ alt, code }: KeyPress) {
  return alt && /^Key[A-Z]$/.test(code) ? code.slice('Key'.length).toLowerCase() : undefined
}
