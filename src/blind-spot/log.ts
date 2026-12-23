// Blind Spot's log: its stdout and stderr, which the app sends to `blind-spot.log`. Every line written through the
// console, Blind Spot's own and its dependencies', starts with the time it was written, and the log says when Blind Spot
// started and how it ended. A start line with no end line after it means Blind Spot was killed, which can't be caught.
import { constants } from 'node:os'
import { format, inspect } from 'node:util'
import type { Build } from '../core/ports'
import type { EndReason } from './blind-spot'

// The signals Blind Spot ends on, each named in its end line.
export const signals = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const
type Signal = (typeof signals)[number]

// What ends Blind Spot with an error, whose stack follows its end line.
type Failure = 'uncaught exception' | 'unhandled rejection'

type Ending = EndReason | 'another Blind Spot is listening' | Signal

export type Log = ReturnType<typeof createLog>

const isSignal = (reason: string): reason is Signal => signals.some((signal) => signal === reason)
const isFailure = (reason: string): reason is Failure =>
  reason === 'uncaught exception' || reason === 'unhandled rejection'

const pad = (value: number, width = 2) => String(value).padStart(width, '0')

// ISO 8601 in local time, with milliseconds and the offset from UTC, e.g. 2026-12-23T11:49:14.212+00:00.
function timestampOf (date: Date) {
  const offset = -date.getTimezoneOffset()
  const sign = offset < 0 ? '-' : '+'
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
  return `${day}T${time}${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
}

// Timestamps what `console` writes from here, a multi-line message on its first line.
export function createLog ({ console, now, exit }: { console: Console; now: () => Date; exit: (code: number) => void }) {
  for (const method of ['log', 'warn', 'error'] as const) {
    const write = console[method].bind(console)
    console[method] = (...data: unknown[]) => write(`${timestampOf(now())} ${format(...data)}`)
  }

  return {
    started ({ pid, build, protocolVersion }: { pid: number; build: Build; protocolVersion: number }) {
      const { version, commit, dev } = build
      console.log(`Blind Spot started: pid=${pid} build=${version} ${commit}${dev ? ' dev' : ''} protocol=${protocolVersion}`)
    },
    // Writes why Blind Spot ended, then exits: with 1 for an error, with 128 and the signal's number for a signal, as a
    // shell reports it, and otherwise with 0.
    ended (...[reason, error]: [Ending] | [Failure, unknown]) {
      if (isFailure(reason)) {
        console.error(`Blind Spot ended: ${reason}\n${inspect(error)}`)
        return exit(1)
      }
      console.log(`Blind Spot ended: ${reason}`)
      exit(isSignal(reason) ? 128 + constants.signals[reason] : 0)
    },
  }
}
