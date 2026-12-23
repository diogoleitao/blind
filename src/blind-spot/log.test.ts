import { Console } from 'node:console'
import { Writable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLog } from './log'

afterEach(() => {
  vi.unstubAllEnvs()
})

// A console writing into what the test reads, the time fixed at 11:49:14.212 UTC on 23 Dec 2026, and an exit that is
// recorded in line with what was written.
function createWorld () {
  const written: string[] = []
  const stream = new Writable({
    write (chunk, _encoding, callback) {
      written.push(String(chunk))
      callback()
    },
  })
  const console = new Console(stream, stream)
  const log = createLog({
    console,
    now: () => new Date('2026-12-23T11:49:14.212Z'),
    exit: (code) => written.push(`exit ${code}`),
  })
  return { console, log, written }
}

describe("Blind Spot's log", () => {
  it('starts every line written to the console with the local time, its milliseconds and its offset', () => {
    vi.stubEnv('TZ', 'UTC')
    const { console, written } = createWorld()

    console.log('one')
    console.warn('two %d', 2)
    console.error('Unhandled pty write error', new Error('EIO'))

    expect(written[0]).toBe('2026-12-23T11:49:14.212+00:00 one\n')
    expect(written[1]).toBe('2026-12-23T11:49:14.212+00:00 two 2\n')
    expect(written[2]).toMatch(/^2026-12-23T11:49:14\.212\+00:00 Unhandled pty write error Error: EIO\n {4}at /)
  })

  it('writes the offset of a time zone ahead of UTC, and one behind it', () => {
    const { console, written } = createWorld()

    vi.stubEnv('TZ', 'Asia/Kolkata')
    console.log('ahead')
    vi.stubEnv('TZ', 'America/New_York')
    console.log('behind')

    expect(written).toEqual(['2026-12-23T17:19:14.212+05:30 ahead\n', '2026-12-23T06:49:14.212-05:00 behind\n'])
  })

  it('writes when Blind Spot started, with its pid, Build and protocol version', () => {
    vi.stubEnv('TZ', 'UTC')
    const { log, written } = createWorld()

    log.started({ pid: 4242, build: { version: '1.4.0', commit: '45e9d74' }, protocolVersion: 7 })
    log.started({ pid: 4243, build: { version: '1.4.0', commit: '45e9d74', dev: true }, protocolVersion: 7 })

    expect(written).toEqual([
      '2026-12-23T11:49:14.212+00:00 Blind Spot started: pid=4242 build=1.4.0 45e9d74 protocol=7\n',
      '2026-12-23T11:49:14.212+00:00 Blind Spot started: pid=4243 build=1.4.0 45e9d74 dev protocol=7\n',
    ])
  })

  it("writes a Shell that failed to start: its Pane, shell and working directory, Blind Spot's Shells and fds, then why", () => {
    vi.stubEnv('TZ', 'UTC')
    const { log, written } = createWorld()

    log.shellFailedToStart({
      paneId: 'pane-12',
      shell: '/bin/zsh',
      workingDirectory: '/Users/me/api',
      runningShells: 7,
      fds: 213,
      reason: 'posix_openpt failed: Device not configured',
    })

    expect(written).toEqual([
      '2026-12-23T11:49:14.212+00:00 Shell failed to start: pane=pane-12 shell=/bin/zsh cwd=/Users/me/api shells=7 fds=213: posix_openpt failed: Device not configured\n',
    ])
  })

  it.each([
    ['shutdown', 0],
    ['idle', 0],
    ['no app connected in time', 0],
    ['another Blind Spot is listening', 0],
    ['SIGTERM', 143],
    ['SIGINT', 130],
    ['SIGHUP', 129],
  ] as const)('writes that Blind Spot ended for %s, then exits with code %d', (reason, code) => {
    vi.stubEnv('TZ', 'UTC')
    const { log, written } = createWorld()

    log.ended(reason)

    expect(written).toEqual([`2026-12-23T11:49:14.212+00:00 Blind Spot ended: ${reason}\n`, `exit ${code}`])
  })

  it.each(['uncaught exception', 'unhandled rejection'] as const)(
    "writes that Blind Spot ended for an %s, with the error's stack, then exits with code 1",
    (reason) => {
      vi.stubEnv('TZ', 'UTC')
      const { log, written } = createWorld()
      const error = new Error('socket gone')

      log.ended(reason, error)

      expect(written).toHaveLength(2)
      expect(written[0]).toMatch(
        new RegExp(`^2026-12-23T11:49:14\\.212\\+00:00 Blind Spot ended: ${reason}\\nError: socket gone\\n {4}at `)
      )
      expect(written[1]).toBe('exit 1')
    }
  )

  it('writes what was rejected when it is no error', () => {
    vi.stubEnv('TZ', 'UTC')
    const { log, written } = createWorld()

    log.ended('unhandled rejection', 'timed out')

    expect(written).toEqual(["2026-12-23T11:49:14.212+00:00 Blind Spot ended: unhandled rejection\n'timed out'\n", 'exit 1'])
  })
})
