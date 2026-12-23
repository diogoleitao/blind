import { describe, expect, it } from 'vitest'
import { createControllableClock } from '../core/fakes'
import { createQuit, type Quit } from './quit'

// A Quit whose quit confirmation and scrollback flush wait until the test answers them, and whose core, like the real
// one, saves at once once quitting is confirmed and tells Quit it has. Everything Quit does is logged in order.
function fakedQuit () {
  const log: string[] = []
  const clock = createControllableClock(0)
  let answerConfirmation: ((confirmed: boolean) => void) | undefined
  let finishFlush: (() => void) | undefined
  const quit = createQuit({
    ask: (prompt) => {
      log.push(prompt.restart ? 'asked to restart' : 'asked to quit')
      return new Promise((resolve) => {
        answerConfirmation = resolve
      })
    },
    flushScrollback: () => {
      log.push('flushing')
      return new Promise((resolve) => {
        finishFlush = resolve
      })
    },
    clock,
    requestQuit: () => log.push('requested'),
    quitConfirmed: (options) => {
      log.push(`confirmed ${JSON.stringify(options)}`)
      quit.saved()
    },
    relaunch: () => log.push('relaunched'),
    exit: () => log.push('exited'),
  })
  // Lets Quit's awaits run.
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  return {
    quit,
    log,
    clock,
    settle,
    answer: async (confirmed: boolean) => {
      answerConfirmation!(confirmed)
      await settle()
    },
    finishFlush: async () => {
      finishFlush!()
      await settle()
    },
  }
}

describe('quitting', () => {
  it('stops the app quitting before it has saved, asking core whether to quit instead', () => {
    const { quit, log } = fakedQuit()
    expect(quit.appQuitting()).toBe(false)
    expect(log).toEqual(['requested'])
  })

  it('takes the scrollback once the quit confirmation is confirmed, then saves, ending the Shells as core asked, and exits', async () => {
    const { quit, log, answer, finishFlush } = fakedQuit()
    quit.confirm({ type: 'confirmQuit', endShells: true })
    await answer(true)
    expect(log).toEqual(['asked to quit', 'flushing'])
    await finishFlush()
    expect(log).toEqual(['asked to quit', 'flushing', 'confirmed {"endShells":true}', 'exited'])
  })

  it('lets the app quit once it has saved', async () => {
    const { quit, log, answer, finishFlush } = fakedQuit()
    quit.confirm({ type: 'confirmQuit' })
    await answer(true)
    await finishFlush()
    expect(quit.appQuitting()).toBe(true)
    expect(log).not.toContain('requested')
  })

  it('does nothing once the quit confirmation is cancelled, and asks again at the next quit', async () => {
    const { quit, log, answer } = fakedQuit()
    quit.confirm({ type: 'confirmQuit' })
    await answer(false)
    expect(log).toEqual(['asked to quit'])
    expect(quit.appQuitting()).toBe(false)
    quit.confirm({ type: 'confirmQuit' })
    expect(log).toEqual(['asked to quit', 'requested', 'asked to quit'])
  })

  it("doesn't ask a second time while the quit confirmation is up", async () => {
    const { quit, log, answer, finishFlush } = fakedQuit()
    quit.confirm({ type: 'confirmQuit' })
    quit.confirm({ type: 'confirmQuit' })
    expect(log).toEqual(['asked to quit'])
    await answer(true)
    await finishFlush()
    expect(log.filter((entry) => entry.startsWith('confirmed'))).toHaveLength(1)
  })

  it('takes the scrollback then saves without asking when core needs no confirmation', async () => {
    const { quit, log, finishFlush } = fakedQuit()
    quit.saveUnasked({ type: 'saveForQuit', endShells: true })
    expect(log).toEqual(['flushing'])
    await finishFlush()
    expect(log).toEqual(['flushing', 'confirmed {"endShells":true}', 'exited'])
  })

  it('leaves a quit needing no confirmation to the quit confirmation already up', async () => {
    const { quit, log, answer } = fakedQuit()
    quit.confirm({ type: 'confirmQuit' })
    quit.saveUnasked({ type: 'saveForQuit' })
    expect(log).toEqual(['asked to quit'])
    await answer(false)
    expect(log).toEqual(['asked to quit'])
  })
})

describe('taking the scrollback', () => {
  it('saves without it once a second has passed with the scrollback not yet taken', async () => {
    const { quit, log, clock, settle } = fakedQuit()
    quit.saveUnasked({ type: 'saveForQuit' })
    clock.advance(999)
    await settle()
    expect(log).toEqual(['flushing'])
    clock.advance(1)
    await settle()
    expect(log).toEqual(['flushing', 'confirmed {"endShells":false}', 'exited'])
  })

  it('saves once when the scrollback comes after the second is up', async () => {
    const { quit, log, clock, settle, finishFlush } = fakedQuit()
    quit.saveUnasked({ type: 'saveForQuit' })
    clock.advance(1_000)
    await settle()
    await finishFlush()
    expect(log).toEqual(['flushing', 'confirmed {"endShells":false}', 'exited'])
  })
})

describe('being stopped', () => {
  it('takes the scrollback then saves without asking on SIGTERM, ending the Shells as the setting says', async () => {
    const { quit, log, finishFlush } = fakedQuit()
    quit.terminated()
    expect(log).toEqual(['flushing'])
    await finishFlush()
    expect(log).toEqual(['flushing', 'confirmed undefined', 'exited'])
  })

  it('saves once when SIGTERM comes twice', async () => {
    const { quit, log, finishFlush } = fakedQuit()
    quit.terminated()
    quit.terminated()
    await finishFlush()
    expect(log).toEqual(['flushing', 'confirmed undefined', 'exited'])
  })

  it('saves and quits once on SIGTERM while the quit confirmation is up and is then confirmed', async () => {
    const { quit, log, answer, finishFlush } = fakedQuit()
    quit.confirm({ type: 'confirmQuit' })
    quit.terminated()
    await answer(true)
    await finishFlush()
    expect(log).toEqual(['asked to quit', 'flushing', 'confirmed undefined', 'exited'])
  })

  it('saves and quits on SIGTERM while the quit confirmation is up, even once it is cancelled', async () => {
    const { quit, log, answer, finishFlush } = fakedQuit()
    quit.confirm({ type: 'confirmQuit' })
    quit.terminated()
    await answer(false)
    await finishFlush()
    expect(log).toEqual(['asked to quit', 'flushing', 'confirmed undefined', 'exited'])
  })

  it('saves at once on an OS restart or shutdown, without waiting for the scrollback, and lets the app quit', () => {
    const { quit, log } = fakedQuit()
    quit.shutdown()
    expect(log).toEqual(['confirmed undefined', 'exited'])
    expect(quit.appQuitting()).toBe(true)
  })
})

describe('having begun quitting', () => {
  it('is not so before any quit, while the quit confirmation is up, or once it is cancelled, and asks core nothing', async () => {
    const { quit, log, answer } = fakedQuit()
    expect(quit.quitting()).toBe(false)
    quit.confirm({ type: 'confirmQuit' })
    expect(quit.quitting()).toBe(false)
    await answer(false)
    expect(quit.quitting()).toBe(false)
    expect(log).toEqual(['asked to quit'])
  })

  it('is so once a confirmed quit begins saving, before the scrollback is taken', async () => {
    const { quit, answer } = fakedQuit()
    quit.confirm({ type: 'confirmQuit' })
    await answer(true)
    expect(quit.quitting()).toBe(true)
  })

  it.each([
    ['an OS restart or shutdown', (quit: Quit) => quit.shutdown()],
    ['being told to stop', (quit: Quit) => quit.terminated()],
    ['a quit needing no confirmation', (quit: Quit) => quit.saveUnasked({ type: 'saveForQuit' })],
  ])('is so at once on %s', (_, begin) => {
    const { quit } = fakedQuit()
    begin(quit)
    expect(quit.quitting()).toBe(true)
  })
})

describe('restarting', () => {
  it('starts Blind again once a restart is confirmed, before saving and exiting', async () => {
    const { quit, log, answer, finishFlush } = fakedQuit()
    quit.confirm({ type: 'confirmQuit', restart: true })
    await answer(true)
    await finishFlush()
    expect(log).toEqual(['asked to restart', 'relaunched', 'flushing', 'confirmed {"endShells":false}', 'exited'])
  })

  it('makes the quit being asked about a restart when one is asked for meanwhile', async () => {
    const { quit, log, answer, finishFlush } = fakedQuit()
    quit.confirm({ type: 'confirmQuit' })
    quit.confirm({ type: 'confirmQuit', restart: true })
    await answer(true)
    await finishFlush()
    expect(log).toEqual(['asked to quit', 'relaunched', 'flushing', 'confirmed {"endShells":false}', 'exited'])
  })

  it('stays a restart when a plain quit is asked for meanwhile', async () => {
    const { quit, log, answer } = fakedQuit()
    quit.confirm({ type: 'confirmQuit', restart: true })
    quit.confirm({ type: 'confirmQuit' })
    await answer(true)
    expect(log).toContain('relaunched')
  })

  it('drops a restart asked for once saving a quit needing no confirmation has begun, since nobody confirmed it', async () => {
    const { quit, log, finishFlush } = fakedQuit()
    quit.saveUnasked({ type: 'saveForQuit' })
    quit.confirm({ type: 'confirmQuit', restart: true })
    await finishFlush()
    expect(log).toEqual(['flushing', 'confirmed {"endShells":false}', 'exited'])
  })

  it('drops a restart asked for once a confirmed quit has begun saving, since the user confirmed only the quit', async () => {
    const { quit, log, answer, finishFlush } = fakedQuit()
    quit.confirm({ type: 'confirmQuit' })
    await answer(true)
    quit.confirm({ type: 'confirmQuit', restart: true })
    await finishFlush()
    expect(log).toEqual(['asked to quit', 'flushing', 'confirmed {"endShells":false}', 'exited'])
  })

  it('leaves nothing of a cancelled restart for the next quit', async () => {
    const { quit, log, answer, finishFlush } = fakedQuit()
    quit.confirm({ type: 'confirmQuit', restart: true })
    await answer(false)
    quit.confirm({ type: 'confirmQuit' })
    await answer(true)
    await finishFlush()
    expect(log).not.toContain('relaunched')
  })
})
