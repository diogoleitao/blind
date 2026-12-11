import { describe, expect, it } from 'vitest'
import { matchCountText } from './find-in-pane'

describe("Find in Pane's match count", () => {
  it('numbers the newest match, the last in the scrollback, as the first', () => {
    expect(matchCountText('foo', 2, 3)).toBe('1 of 3')
  })

  it('shows nothing while nothing is searched for', () => {
    expect(matchCountText('', -1, 0)).toBe('')
  })

  it('says when nothing matches', () => {
    expect(matchCountText('foo', -1, 0)).toBe('No matches')
  })

  // The addon gives no index when there are more matches than it highlights.
  it('gives no position when there are more matches than are highlighted', () => {
    expect(matchCountText('foo', -1, 1000)).toBe('1000+ matches')
  })
})
