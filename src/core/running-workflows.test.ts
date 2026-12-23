import { describe, expect, it } from 'vitest'
import {
  noRunningWorkflows,
  type RunningWorkflowAction,
  type RunningWorkflowInput,
  type RunningWorkflows,
  runningWorkflowsAfter,
  type RunningWorkflowSource,
} from './running-workflows'
import type { Step, Workflow } from './workflows'

// What the fake source reports: the time, each open Tab's focused Pane, and each open Pane's running program and the
// Program Title Rename Tab would suggest from it, or that it's a Failed Pane. Tests change it between inputs, as core's
// state changes.
interface World {
  now: number;
  tabs: Record<string, { focusedPaneId: string }>;
  panes: Record<string, { runningProgram?: string; suggestedProgramTitle?: string; failed?: true }>;
}

// A source reading the world as it is at each call.
function sourceOf (world: World): RunningWorkflowSource {
  return {
    now: () => world.now,
    tab: (tabId) => world.tabs[tabId],
    pane: (paneId) => world.panes[paneId],
  }
}

// A world with one Tab, `tab-1`, whose focused Pane is `pane-1`, idle at its prompt, at time 0.
function oneTab (): World {
  return { now: 0, tabs: { 'tab-1': { focusedPaneId: 'pane-1' } }, panes: { 'pane-1': {} } }
}

function workflowOf (name: string, ...steps: Step[]): Workflow {
  return { name, steps }
}

// Starts the Workflow in `tab-1`, in a new Tab unless told otherwise, with no values unless given some.
function start (workflow: Workflow, { inNewTab = true, values = {} } = {}): RunningWorkflowInput {
  return { type: 'start', workflow, values, tabId: 'tab-1', inNewTab }
}

// Feeds inputs one after the other, keeping every action and the last wake time, as core does. `actionTaken` is not
// fed on its own: tests feed it, after changing the world as the action would.
function runner (world: World) {
  let workflows: RunningWorkflows = noRunningWorkflows
  const actions: RunningWorkflowAction[] = []
  let wakeAt: number | undefined
  const feed = (input: RunningWorkflowInput) => {
    const changed = runningWorkflowsAfter(workflows, input, sourceOf(world))
    workflows = changed.workflows
    actions.push(...changed.actions)
    wakeAt = changed.wakeAt
  }
  return {
    feed,
    actions,
    running: () => workflows.workflows.length,
    wakeAt: () => wakeAt,
    // Moves the time on to `time`, feeding `timePassed` at each wake time due on the way, as core's timer does.
    advanceTo (time: number) {
      for (let due = wakeAt; due !== undefined && due <= time; due = wakeAt) {
        world.now = due
        feed({ type: 'timePassed' })
      }
      world.now = time
    },
  }
}

// The text typed into the Pane, as core is told to.
const typed = (paneId: string, text: string): RunningWorkflowAction => ({ type: 'typeText', paneId, text })

describe('runningWorkflowsAfter', () => {
  describe('Type Steps in a new Tab', () => {
    it("types the Step's text, values filled in, then Enter, once the Shell has printed and been quiet for 500 ms", () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('Test', { type: 'npm test {suite}' }), { values: { suite: 'unit' } }))
      run.advanceTo(2_000)
      expect(run.actions).toEqual([])
      run.feed({ type: 'output', paneId: 'pane-1' })
      run.advanceTo(2_300)
      run.feed({ type: 'output', paneId: 'pane-1' })
      run.advanceTo(2_799)
      expect(run.actions).toEqual([])
      run.advanceTo(2_800)

      expect(run.actions).toEqual([typed('pane-1', 'npm test unit\r')])
      expect(run.running()).toBe(0)
      expect(run.wakeAt()).toBeUndefined()
    })

    it('waits for the Shell to run no program before the first Type Step', () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('Test', { type: 'npm test' })))
      run.feed({ type: 'output', paneId: 'pane-1' })
      world.panes['pane-1'] = { runningProgram: 'nvm' }
      run.feed({ type: 'programChanged', paneId: 'pane-1' })
      run.advanceTo(1_000)
      expect(run.actions).toEqual([])
      world.panes['pane-1'] = {}
      run.feed({ type: 'programChanged', paneId: 'pane-1' })

      expect(run.actions).toEqual([typed('pane-1', 'npm test\r')])
    })

    it('waits for the output to be quiet for 500 ms again before each next Type Step', () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('Test', { type: 'npm ci' }, { type: 'npm test' })))
      run.feed({ type: 'output', paneId: 'pane-1' })
      run.advanceTo(500)
      run.advanceTo(700)
      run.feed({ type: 'output', paneId: 'pane-1' })
      run.advanceTo(1_199)
      expect(run.actions).toEqual([typed('pane-1', 'npm ci\r')])
      run.advanceTo(1_200)

      expect(run.actions).toEqual([typed('pane-1', 'npm ci\r'), typed('pane-1', 'npm test\r')])
    })
  })

  describe('Type Steps in the Current Tab', () => {
    it('types once the output has been quiet for 500 ms, waiting for no prompt', () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('Test', { type: 'npm test' }), { inNewTab: false }))
      run.advanceTo(499)
      expect(run.actions).toEqual([])
      run.advanceTo(500)

      expect(run.actions).toEqual([typed('pane-1', 'npm test\r')])
    })
  })

  describe('the time limit', () => {
    it('stops a Workflow whose wait passes 30 seconds, naming it and its Step, counted from 1', () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('Test', { type: 'npm test' })))
      run.advanceTo(29_999)
      expect(run.actions).toEqual([])
      run.advanceTo(30_000)
      expect(run.actions).toEqual([{ type: 'stopped', workflow: 'Test', step: 1 }])
      run.feed({ type: 'output', paneId: 'pane-1' })
      run.advanceTo(31_000)

      expect(run.actions).toEqual([{ type: 'stopped', workflow: 'Test', step: 1 }])
      expect(run.running()).toBe(0)
      expect(run.wakeAt()).toBeUndefined()
    })

    it("counts each Step's wait on its own", () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('Build', { type: 'npm ci' }, { type: 'npm run build' })))
      run.advanceTo(29_000)
      run.feed({ type: 'output', paneId: 'pane-1' })
      run.advanceTo(29_500)
      expect(run.actions).toEqual([typed('pane-1', 'npm ci\r')])
      for (let time = 29_900; time <= 59_500; time += 400) {
        run.advanceTo(time)
        run.feed({ type: 'output', paneId: 'pane-1' })
      }

      expect(run.actions).toEqual([typed('pane-1', 'npm ci\r'), { type: 'stopped', workflow: 'Build', step: 2 }])
    })
  })

  describe('a Failed Pane', () => {
    it('stops a Workflow at once when the Pane its Step waits on fails to start its Shell, naming it and its Step', () => {
      const world = oneTab()
      const run = runner(world)
      run.feed(start(workflowOf('Test', { type: 'npm test' })))

      world.panes['pane-1'] = { failed: true }
      run.feed({ type: 'shellFailedToStart', paneId: 'pane-1' })

      expect(run.actions).toEqual([{ type: 'stopped', workflow: 'Test', step: 1 }])
      expect(run.running()).toBe(0)
      expect(run.wakeAt()).toBeUndefined()
    })

    it('leaves a Workflow waiting on another Pane running', () => {
      const world = oneTab()
      world.tabs['tab-2'] = { focusedPaneId: 'pane-2' }
      world.panes['pane-2'] = {}
      const run = runner(world)
      run.feed(start(workflowOf('Test', { type: 'npm test' })))

      world.panes['pane-2'] = { failed: true }
      run.feed({ type: 'shellFailedToStart', paneId: 'pane-2' })

      expect(run.actions).toEqual([])
      expect(run.running()).toBe(1)
    })

    it.each([
      ['Type', { type: 'npm test' }],
      ['Action', { action: 'renameTab', text: 'tests' }],
    ] as const)('stops a Workflow whose %s Step begins on a Failed Pane, never acting on it', (_kind, step) => {
      const world = oneTab()
      world.now = 1_000
      world.panes['pane-1'] = { failed: true }
      const run = runner(world)

      run.feed(start(workflowOf('Test', step), { inNewTab: false }))

      expect(run.actions).toEqual([{ type: 'stopped', workflow: 'Test', step: 1 }])
      expect(run.running()).toBe(0)
    })
  })

  describe('Action Steps', () => {
    it('runs its App Action on its Tab at once, with its text, values filled in, waiting for it to be carried out', () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('Review', { action: 'renameTab', text: 'review {id}' }), { values: { id: '123' } }))

      expect(run.actions).toEqual([
        { type: 'runActionStep', id: 1, tabId: 'tab-1', action: 'renameTab', text: 'review 123' },
      ])
      expect(run.running()).toBe(1)
      expect(run.wakeAt()).toBeUndefined()
      run.feed({ type: 'actionTaken', id: 1 })
      expect(run.running()).toBe(0)
    })

    it('waits on the Pane focused after the action for the next Step', () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('Dev', { action: 'splitPaneVertically' }, { type: 'npm test' })))
      world.panes['pane-2'] = {}
      world.tabs['tab-1'] = { focusedPaneId: 'pane-2' }
      run.feed({ type: 'stateChanged' })
      run.feed({ type: 'actionTaken', id: 1 })
      run.advanceTo(500)

      expect(run.actions).toEqual([
        { type: 'runActionStep', id: 1, tabId: 'tab-1', action: 'splitPaneVertically' },
        typed('pane-2', 'npm test\r'),
      ])
    })

    it('goes on after Close Pane closes the Pane it waited on', () => {
      const world = oneTab()
      world.panes['pane-2'] = {}
      world.tabs['tab-1'] = { focusedPaneId: 'pane-2' }
      const run = runner(world)

      run.feed(start(workflowOf('Dev', { action: 'closePane' }, { type: 'npm test' }), { inNewTab: false }))
      delete world.panes['pane-2']
      world.tabs['tab-1'] = { focusedPaneId: 'pane-1' }
      run.feed({ type: 'stateChanged' })
      run.feed({ type: 'actionTaken', id: 1 })
      run.advanceTo(500)

      expect(run.actions.at(-1)).toEqual(typed('pane-1', 'npm test\r'))
    })
  })

  describe('Rename Tab with no text', () => {
    const renameTab = { type: 'runActionStep', id: 1, tabId: 'tab-1', action: 'renameTab' } as const

    it('waits for a Program Title to suggest, then takes it', () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('Review', { action: 'renameTab' })))
      world.panes['pane-1'] = { runningProgram: 'claude' }
      run.feed({ type: 'programChanged', paneId: 'pane-1' })
      run.advanceTo(5_000)
      expect(run.actions).toEqual([])
      world.panes['pane-1'] = { runningProgram: 'claude', suggestedProgramTitle: 'review-pr-123' }
      run.feed({ type: 'programChanged', paneId: 'pane-1' })

      expect(run.actions).toEqual([{ ...renameTab, text: 'review-pr-123' }])
    })

    it('takes the Program Title of the Pane it waited on after another is focused', () => {
      const world = oneTab()
      world.panes['pane-2'] = {}
      const run = runner(world)

      run.feed(start(workflowOf('Review', { action: 'renameTab' })))
      world.tabs['tab-1'] = { focusedPaneId: 'pane-2' }
      run.feed({ type: 'stateChanged' })
      world.panes['pane-2'] = { runningProgram: 'claude', suggestedProgramTitle: 'other' }
      run.feed({ type: 'programChanged', paneId: 'pane-2' })
      world.panes['pane-1'] = { runningProgram: 'claude', suggestedProgramTitle: 'review-pr-123' }
      run.feed({ type: 'programChanged', paneId: 'pane-1' })

      expect(run.actions).toEqual([{ ...renameTab, text: 'review-pr-123' }])
    })

    it('stops after 30 seconds when no Program Title comes', () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('Edit', { action: 'renameTab' })))
      world.panes['pane-1'] = { runningProgram: 'vim' }
      run.feed({ type: 'programChanged', paneId: 'pane-1' })
      run.advanceTo(29_999)
      expect(run.actions).toEqual([])
      run.advanceTo(30_000)

      expect(run.actions).toEqual([{ type: 'stopped', workflow: 'Edit', step: 1 }])
      expect(run.running()).toBe(0)
    })
  })

  describe('its own Tab', () => {
    it('keeps to the Tab it started in after the user moves to another Tab and Session', () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('Dev', { type: 'npm run dev' }, { action: 'hideTab' })))
      world.tabs['tab-2'] = { focusedPaneId: 'pane-2' }
      world.panes['pane-2'] = {}
      run.feed({ type: 'stateChanged' })
      run.feed({ type: 'output', paneId: 'pane-2' })
      run.advanceTo(1_000)
      expect(run.actions).toEqual([])
      run.feed({ type: 'output', paneId: 'pane-1' })
      run.advanceTo(1_500)

      expect(run.actions).toEqual([
        typed('pane-1', 'npm run dev\r'),
        { type: 'runActionStep', id: 1, tabId: 'tab-1', action: 'hideTab' },
      ])
    })

    it('stops once its Tab closes, telling nothing', () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('Test', { type: 'npm test' })))
      world.tabs = {}
      world.panes = {}
      run.feed({ type: 'stateChanged' })

      expect(run.running()).toBe(0)
      expect(run.wakeAt()).toBeUndefined()
      run.advanceTo(60_000)
      expect(run.actions).toEqual([])
    })

    it('stops once the Pane it waits on closes, telling nothing', () => {
      const world = oneTab()
      world.panes['pane-2'] = {}
      world.tabs['tab-1'] = { focusedPaneId: 'pane-2' }
      const run = runner(world)

      run.feed(start(workflowOf('Test', { type: 'npm test' }), { inNewTab: false }))
      delete world.panes['pane-2']
      world.tabs['tab-1'] = { focusedPaneId: 'pane-1' }
      run.feed({ type: 'stateChanged' })

      expect(run.running()).toBe(0)
      run.advanceTo(60_000)
      expect(run.actions).toEqual([])
    })

    it('lets one Action Step be carried out before another Workflow acts on the same input', () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('First', { action: 'renameTab' })))
      run.feed(start(workflowOf('Second', { action: 'renameTab' })))
      world.panes['pane-1'] = { runningProgram: 'claude', suggestedProgramTitle: 'review' }
      run.feed({ type: 'programChanged', paneId: 'pane-1' })
      expect(run.actions).toEqual([{ type: 'runActionStep', id: 1, tabId: 'tab-1', action: 'renameTab', text: 'review' }])
      run.feed({ type: 'actionTaken', id: 1 })

      expect(run.actions.at(-1)).toEqual({
        type: 'runActionStep',
        id: 2,
        tabId: 'tab-1',
        action: 'renameTab',
        text: 'review',
      })
    })

    it('stops a Workflow whose Pane closes while another Workflow acts on the same input', () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('First', { action: 'renameTab' })))
      run.feed(start(workflowOf('Second', { action: 'renameTab' })))
      world.panes['pane-1'] = { runningProgram: 'claude', suggestedProgramTitle: 'review' }
      run.feed({ type: 'programChanged', paneId: 'pane-1' })
      world.tabs = {}
      world.panes = {}
      run.feed({ type: 'stateChanged' })
      run.feed({ type: 'actionTaken', id: 1 })

      expect(run.actions).toEqual([{ type: 'runActionStep', id: 1, tabId: 'tab-1', action: 'renameTab', text: 'review' }])
      expect(run.running()).toBe(0)
    })

    it('runs two Workflows in the same Tab, each on its own', () => {
      const world = oneTab()
      const run = runner(world)

      run.feed(start(workflowOf('Name', { action: 'renameTab', text: 'one' })))
      run.feed(start(workflowOf('Rename', { action: 'renameTab', text: 'two' }, { action: 'hideTab' })))
      run.feed({ type: 'actionTaken', id: 2 })

      expect(run.actions).toEqual([
        { type: 'runActionStep', id: 1, tabId: 'tab-1', action: 'renameTab', text: 'one' },
        { type: 'runActionStep', id: 2, tabId: 'tab-1', action: 'renameTab', text: 'two' },
        { type: 'runActionStep', id: 2, tabId: 'tab-1', action: 'hideTab' },
      ])
      expect(run.running()).toBe(2)
    })
  })
})
