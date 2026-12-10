import { describe, expect, it } from 'vitest'
import { parseConfig } from './config'

describe('the workflow.tab setting', () => {
  it('runs Workflows in a new Tab by default', () => {
    expect(parseConfig('{}', [])!.settings.workflow.tab).toBe('new')
  })

  it('can run them in the Current Tab', () => {
    expect(parseConfig('{ "workflow": { "tab": "current" } }', [])!.settings.workflow.tab).toBe('current')
  })

  it('rejects any other value, keeping the default', () => {
    const parsed = parseConfig('{ "workflow": { "tab": "split" } }', [])!

    expect(parsed.settings.workflow.tab).toBe('new')
    expect(parsed.rejected).toEqual(['workflow.tab'])
  })
})
