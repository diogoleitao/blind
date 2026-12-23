import type { Build } from './ports'

// A Build's commit, marked ` (dev)` for a dev run's.
export const commitOf = ({ commit, dev }: Build) => `${commit}${dev ? ' (dev)' : ''}`

// A new issue on Blind's repository, filled in with the title and body, which the user reads and submits in the browser.
export function newIssueUrl (title: string, body: string) {
  return `https://github.com/diogoleitao/blind/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`
}
