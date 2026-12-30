import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

// The script the update Tab runs, as the app carries it.
const script = resolve(import.meta.dirname, '../../resources/install-update.sh')

const running = '45e9d74c0ffee0ddba11fa1afe1e55c0de5eed5a'
const main = '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d'

// Every folder a test made, removed after it.
const made: string[] = []

afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true })
})

// Fake `git`, `npm`, `node`, `open` and `sw_vers`, each logging how it was run, and from where, to `$FAKE_LOG`. `git
// clone` makes the folder it clones into and `git rev-parse HEAD` names `main`'s commit; `npm run install-app` prints
// `$FAKE_OUTPUT` lines, and the step `$FAKE_FAIL` names fails, after printing why.
const fakes: Record<string, string> = {
  git: `
    echo "git $* (in $PWD)" >> "$FAKE_LOG"
    case $1 in
      clone)
        if [ "$FAKE_FAIL" = clone ]; then echo "fatal: unable to access 'https://github.com/diogoleitao/blind/'"; exit 128; fi
        mkdir -p "$5"; echo "Cloning into '$5'..." ;;
      -C) echo ${main} ;;
    esac`,
  npm: `
    case $1 in
      --version) echo 11.0.0; exit ;;
    esac
    echo "npm $* (in $PWD)" >> "$FAKE_LOG"
    case $2 in
      install-app)
        i=1; while [ $i -le "\${FAKE_OUTPUT:-1}" ]; do echo "build line $i in $HOME/somewhere ${'-'.repeat(120)}"; i=$((i + 1)); done
        if [ "$FAKE_FAIL" = install-app ]; then echo "Error: electron-builder failed"; exit 1; fi ;;
      *)
        if [ "$FAKE_FAIL" = ci ]; then echo "npm error code ERESOLVE"; exit 1; fi
        echo "added 300 packages" ;;
    esac`,
  node: 'echo v24.1.0',
  open: `
    echo "open $*" >> "$FAKE_LOG"
    [ "$FAKE_FAIL" != restart ]`,
  sw_vers: 'echo 27.2',
}

// Runs the script as the update Tab does, for a running Build 1.4.0, with the fakes first on PATH, TMPDIR in a folder of
// its own, the home folder at /Users/me, and `input` typed into it.
function install ({ fail, output, input = '' }: { fail?: string; output?: number; input?: string } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'install-update-test-'))
  made.push(folder)
  const bin = join(folder, 'bin')
  const temporary = join(folder, 'tmp')
  mkdirSync(bin)
  mkdirSync(temporary)
  for (const [name, body] of Object.entries(fakes)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  const log = join(folder, 'log')
  writeFileSync(log, '')
  const result = spawnSync('/bin/bash', [script, '1.4.0', running], {
    input,
    encoding: 'utf8',
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      TMPDIR: `${temporary}/`,
      HOME: '/Users/me',
      FAKE_LOG: log,
      FAKE_FAIL: fail ?? '',
      FAKE_OUTPUT: String(output ?? 1),
    },
  })
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    ran: readFileSync(log, 'utf8').trim().split('\n').filter((line) => line !== ''),
    left: readdirSync(temporary),
    temporary,
  }
}

describe('installing an Update', () => {
  it('clones Blind into a new folder under TMPDIR, installs it from there, removes the folder, then asks Blind to restart', () => {
    const { status, ran, left, temporary, output } = install()

    expect(status).toBe(0)
    const [clone, , dependencies, build, restart] = ran
    const folder = /^git clone --depth 1 https:\/\/github\.com\/diogoleitao\/blind (\S+) /.exec(clone)?.[1]
    expect(folder).toMatch(new RegExp(`^${temporary}/blind-update\\.\\w+/blind$`))
    expect(dependencies).toBe(`npm ci (in ${folder})`)
    expect(build).toBe(`npm run install-app (in ${folder})`)
    expect(restart).toBe('open -a /Applications/Blind.app blind://restart')
    expect(ran).toHaveLength(5)
    expect(left).toEqual([])
    expect(output).toContain('build line 1')
    expect(output).not.toContain('Report this failure?')
  })

  it("keeps the Tab open, saying why, when Blind can't be asked to restart", () => {
    const { status, output, left } = install({ fail: 'restart' })

    expect(status).not.toBe(0)
    expect(left).toEqual([])
    expect(output).toContain("Installed 1a2b3c4, but Blind couldn't be asked to restart; quit it and open it again to use it.")
    expect(output).not.toContain('Report this failure?')
  })

  // The issue the page opened was filled in with.
  function issueOpened (ran: string[]) {
    const opened = ran.filter((line) => line.startsWith('open https://'))
    expect(opened).toHaveLength(1)
    const url = opened[0].replace(/^open /, '')
    const parsed = new URL(url)
    expect(`${parsed.origin}${parsed.pathname}`).toBe('https://github.com/diogoleitao/blind/issues/new')
    return { url, title: parsed.searchParams.get('title'), body: parsed.searchParams.get('body')! }
  }

  describe.each([
    ['cloning', 'clone', 'cloning Blind', 'main, not cloned', "fatal: unable to access 'https://github.com/diogoleitao/blind/'"],
    ['installing its dependencies', 'ci', 'installing its dependencies', main, 'npm error code ERESOLVE'],
    ['building and installing', 'install-app', 'building and installing it', main, 'Error: electron-builder failed'],
  ])('failing while %s', (_step, fail, failedWhile, building, lastLine) => {
    it('removes the folder, keeps the Tab open and asks whether to report the failure', () => {
      const { status, output, left, ran } = install({ fail, input: '\n' })

      expect(status).not.toBe(0)
      expect(left).toEqual([])
      expect(output).toContain(`Installing the Update failed while ${failedWhile}. /Applications/Blind.app is as it was.`)
      expect(output.trimEnd().endsWith('Report this failure? [y/N]')).toBe(true)
      expect(ran.some((line) => line.startsWith('open'))).toBe(false)
    })

    it('on y, opens a new issue filled in with the end of the output, the commit built, the running Build and the versions of macOS, node and npm', () => {
      const { ran } = install({ fail, input: 'y\n' })

      const { title, body } = issueOpened(ran)
      expect(title).toBe('Installing an Update failed on 1.4.0')
      expect(body).toContain(
        [
          `Installing an Update failed while ${failedWhile}.`,
          '',
          `- Building: ${building}`,
          '- Running: 1.4.0',
          `- Running commit: ${running}`,
          '- macOS: 27.2',
          '- node: v24.1.0',
          '- npm: 11.0.0',
        ].join('\n')
      )
      expect(body).toMatch(new RegExp(`\`\`\`\\n(.*\\n)*${lastLine.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n\`\`\`\\n$`))
    })
  })

  it.each(['n\n', 'N\n', 'no\n', ''])('opens nothing when %j answers whether to report the failure', (input) => {
    const { ran } = install({ fail: 'install-app', input })

    expect(ran.some((line) => line.startsWith('open'))).toBe(false)
  })

  it('shows the home folder as ~ in the issue, which is public', () => {
    const { ran } = install({ fail: 'install-app', input: 'y\n' })

    const { body } = issueOpened(ran)
    expect(body).toContain('build line 1 in ~/somewhere')
    expect(body).not.toContain('/Users/me')
  })

  it("fills the issue with as many of the output's last 60 lines as fit in a URL of 8000 characters, newest first kept", () => {
    const { ran } = install({ fail: 'install-app', output: 500, input: 'y\n' })

    const { url, body } = issueOpened(ran)
    expect(url.length).toBeLessThanOrEqual(8000)
    expect(url.length).toBeGreaterThan(7500)
    expect(body).toMatch(/build line 500 in ~\/somewhere -+\nError: electron-builder failed\n```\n$/)
    expect(body).not.toContain('build line 441 in')
    const kept = Number(/The last (\d+) lines of its output:/.exec(body)![1])
    expect(kept).toBeLessThan(60)
    expect(body.split('\n').filter((line) => line.startsWith('build line '))).toHaveLength(kept - 1)
  })

  it('fills the issue with all of a short output, from the clone on', () => {
    const { ran } = install({ fail: 'install-app', output: 2, input: 'y\n' })

    const { body } = issueOpened(ran)
    expect(body).toMatch(/The last 5 lines of its output:\n\n```\nCloning into '[^']+'\.\.\.\nadded 300 packages\nbuild line 1 in/)
  })
})
