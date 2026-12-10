import { describe, expect, it } from 'vitest'
import { fillIn, loadWorkflows, newWorkflowText, placeholdersOf, workflowFileNameOf } from './workflows'

describe('loading Workflow files', () => {
  it('loads a Workflow by its name, with its Type Steps in order', () => {
    const loaded = loadWorkflows([
      {
        fileName: 'pr_review.jsonc',
        text: `{
          // Reviews a PR.
          "name": "PR review",
          "steps": [{ "type": "claude" }, { "type": "/review pr {id}" }]
        }`,
      },
    ])

    expect(loaded).toEqual({
      workflows: [{ name: 'PR review', steps: [{ type: 'claude' }, { type: '/review pr {id}' }] }],
      rejected: [],
    })
  })

  it('loads Action Steps, with and without text', () => {
    const loaded = loadWorkflows([
      {
        fileName: 'pr_review.jsonc',
        text: `{
          "name": "PR review",
          "steps": [{ "action": "splitPaneVertically" }, { "action": "renameTab" }, { "action": "renameTab", "text": "review {id}" }]
        }`,
      },
    ])

    expect(loaded).toEqual({
      workflows: [
        {
          name: 'PR review',
          steps: [
            { action: 'splitPaneVertically' },
            { action: 'renameTab' },
            { action: 'renameTab', text: 'review {id}' },
          ],
        },
      ],
      rejected: [],
    })
  })

  it.each([
    ['not JSON', '{ "name": "Deploy", '],
    ['no name', '{ "steps": [{ "type": "make deploy" }] }'],
    ['a blank name', '{ "name": " ", "steps": [{ "type": "make deploy" }] }'],
    ['no Steps', '{ "name": "Deploy", "steps": [] }'],
    ['a Step that is no Type Step', '{ "name": "Deploy", "steps": [{ "run": "make deploy" }] }'],
    ['a Type Step that is no text', '{ "name": "Deploy", "steps": [{ "type": 42 }] }'],
    ['an action Steps cannot run, such as Change Theme', '{ "name": "Deploy", "steps": [{ "action": "changeTheme" }] }'],
    ['an action Steps cannot run, such as New Tab', '{ "name": "Deploy", "steps": [{ "action": "newTab" }] }'],
    ['an action Steps cannot run, such as Quit', '{ "name": "Deploy", "steps": [{ "action": "quit" }] }'],
    ['an action Steps cannot run, such as Run Workflow', '{ "name": "Deploy", "steps": [{ "action": "runWorkflow" }] }'],
    ['an action no app has', '{ "name": "Deploy", "steps": [{ "action": "deploy" }] }'],
    ['text for an action that asks for none', '{ "name": "Deploy", "steps": [{ "action": "hideTab", "text": "x" }] }'],
    ['text that is no text', '{ "name": "Deploy", "steps": [{ "action": "renameTab", "text": 42 }] }'],
    ['a Step both typing and acting', '{ "name": "Deploy", "steps": [{ "type": "make", "action": "hideTab" }] }'],
    ['a field no Action Step has', '{ "name": "Deploy", "steps": [{ "action": "hideTab", "wait": 1 }] }'],
    ['a field no Workflow has', '{ "name": "Deploy", "steps": [{ "type": "make deploy" }], "tab": "new" }'],
  ])('skips and names a file with %s', (_case, text) => {
    const loaded = loadWorkflows([
      { fileName: 'deploy.jsonc', text },
      { fileName: 'test.jsonc', text: '{ "name": "Test", "steps": [{ "type": "npm test" }] }' },
    ])

    expect(loaded.workflows.map((workflow) => workflow.name)).toEqual(['Test'])
    expect(loaded.rejected).toEqual(['deploy.jsonc'])
  })

  it('skips and names every file sharing a name, ignoring case', () => {
    const loaded = loadWorkflows([
      { fileName: 'review.jsonc', text: '{ "name": "PR review", "steps": [{ "type": "claude" }] }' },
      { fileName: 'test.jsonc', text: '{ "name": "Test", "steps": [{ "type": "npm test" }] }' },
      { fileName: 'pr_review.jsonc', text: '{ "name": "pr Review", "steps": [{ "type": "claude" }] }' },
    ])

    expect(loaded.workflows.map((workflow) => workflow.name)).toEqual(['Test'])
    expect(loaded.rejected).toEqual(['pr_review.jsonc', 'review.jsonc'])
  })

  it('takes the name as the file gives it, whatever the file is called', () => {
    const loaded = loadWorkflows([{ fileName: 'x.jsonc', text: '{ "name": "PR review", "steps": [{ "type": "claude" }] }' }])

    expect(loaded.workflows.map((workflow) => workflow.name)).toEqual(['PR review'])
  })

  it('skips and names a file using one name both as a required and as an optional placeholder', () => {
    const loaded = loadWorkflows([
      { fileName: 'review.jsonc', text: '{ "name": "PR review", "steps": [{ "type": "claude {id}" }, { "type": "{id?}" }] }' },
    ])

    expect(loaded).toEqual({ workflows: [], rejected: ['review.jsonc'] })
  })
})

describe("a Workflow's placeholders", () => {
  it('lists each once, in order of first appearance across the Steps, marking the optional ones', () => {
    const steps = [{ type: 'claude -n review-pr-{id}' }, { type: '/review {repo_1} pr {id} {extra?}' }]

    expect(placeholdersOf({ name: 'PR review', steps })).toEqual([
      { name: 'id', optional: false },
      { name: 'repo_1', optional: false },
      { name: 'extra', optional: true },
    ])
  })

  it("includes those in an Action Step's text", () => {
    const steps = [{ type: 'claude' }, { action: 'renameTab' as const, text: 'review {repo} {id}' }]

    expect(placeholdersOf({ name: 'PR review', steps })).toEqual([
      { name: 'repo', optional: false },
      { name: 'id', optional: false },
    ])
  })

  it('takes doubled braces as literal braces, and braces around anything but a name as text', () => {
    const steps = [{ type: 'echo {{id}} {not a name} {} {a}' }]

    expect(placeholdersOf({ name: 'Echo', steps })).toEqual([{ name: 'a', optional: false }])
  })
})

describe('filling in values', () => {
  it('types each value exactly as given, with no escaping', () => {
    expect(fillIn('claude -n review-pr-{id} "/review pr {id}"', { id: '12 "3' })).toBe(
      'claude -n review-pr-12 "3 "/review pr 12 "3"'
    )
  })

  it('turns doubled braces into single ones', () => {
    expect(fillIn('echo {{id}} {id}', { id: '7' })).toBe('echo {id} 7')
  })

  it('leaves braces around anything but a name as they are', () => {
    expect(fillIn('echo {not a name} {}', {})).toBe('echo {not a name} {}')
  })

  it('fills in a given optional value', () => {
    expect(fillIn('/review pr {id} {extra?}', { id: '123', extra: 'focus on tests' })).toBe(
      '/review pr 123 focus on tests'
    )
  })

  it('drops an empty optional value with the one space directly before it', () => {
    expect(fillIn('/review pr {id}  {extra?}"', { id: '123', extra: '' })).toBe('/review pr 123 "')
  })

  it('drops no other character before an empty optional value', () => {
    expect(fillIn('/review pr {id}-{extra?}', { id: '123', extra: '' })).toBe('/review pr 123-')
  })
})

describe("a new Workflow's file name", () => {
  it.each([
    ['PR review', 'pr_review.jsonc'],
    ['  Deploy -- to prod!  ', 'deploy_to_prod.jsonc'],
    ['Café 2', 'café_2.jsonc'],
  ])('is %j in snake_case: %s', (name, fileName) => {
    expect(workflowFileNameOf(name)).toBe(fileName)
  })

  it('is none for a name with no letter or digit', () => {
    expect(workflowFileNameOf('!!!')).toBeUndefined()
  })
})

describe("a new Workflow's file", () => {
  it('names the Workflow schema and is a valid Workflow as written, named as typed, with a Type Step and an Action Step', () => {
    const text = newWorkflowText('PR "review"')
    const { workflows, rejected } = loadWorkflows([{ fileName: 'pr_review.jsonc', text }])

    expect(text).toContain('"$schema": "./workflow.schema.json"')
    expect(text).toContain('//')
    expect(rejected).toEqual([])
    expect(workflows).toHaveLength(1)
    const [workflow] = workflows
    expect(workflow.name).toBe('PR "review"')
    expect(workflow.steps.map((step) => Object.keys(step)[0])).toEqual(['type', 'action'])
    expect(placeholdersOf(workflow)).not.toEqual([])
  })
})
