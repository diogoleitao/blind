// Find in Pane goes from the newest match to the oldest, so it numbers them that way, while the search addon numbers
// them from the top of the scrollback, the oldest first, from 0.
export function matchCountText (query: string, resultIndex: number, resultCount: number) {
  if (query === '') return ''
  if (resultCount === 0) return 'No matches'
  if (resultIndex === -1) return `${resultCount}+ matches`
  return `${resultCount - resultIndex} of ${resultCount}`
}
