import type { ActionStepAction } from './app-actions'
import type { PaneId, TabId } from './state'
import { fillIn, type Step, type Workflow } from './workflows'

// How long a Pane's output must have been quiet before a Type Step types into it.
const quietBeforeTypingMilliseconds = 500

// How long a Step waits at most before its Workflow stops.
const waitLimitMilliseconds = 30_000

// A running Workflow, by the id `start` gave it, acting on the Tab it started in, on the Step at `step`, counting
// from 0.
export interface RunningWorkflow {
  id: number;
  workflow: Workflow;
  values: Record<string, string>;
  tabId: TabId;
  inNewTab: boolean;
  step: number;
  wait: StepWait;
}

// What the Step waits on: a Pane, or, once an Action Step runs, its action, until core has carried it out.
type StepWait = PaneWait | { on: 'action' }

// The Pane its Tab focused as the Step began, with when the wait began, when that Pane last printed, and whether it
// has printed since. `unchecked` while an input for it came as another Workflow's action waited to be carried out.
interface PaneWait {
  on: 'pane';
  paneId: PaneId;
  since: number;
  lastOutputAt: number;
  printed: boolean;
  unchecked?: true;
}

// A running Workflow whose Step waits on a Pane.
type WaitingOnPane = RunningWorkflow & { wait: PaneWait }

// A running Workflow about to begin its Step, which waits on nothing yet.
type Unbegun = Omit<RunningWorkflow, 'wait'>

// The running Workflows, and the id the next one to start takes. Two can run in the same Tab at once.
export interface RunningWorkflows {
  nextId: number;
  workflows: RunningWorkflow[];
}

export const noRunningWorkflows: RunningWorkflows = { nextId: 1, workflows: [] }

// What a running Workflow reads of core: the time, a Tab's focused Pane, absent once the Tab closes or its Session is not
// open, and a Pane's running program and the Program Title Rename Tab would suggest from it, and whether it's a Failed
// Pane, absent once the Pane closes.
export interface RunningWorkflowSource {
  now(): number;
  tab(tabId: TabId): { focusedPaneId: PaneId } | undefined;
  pane(paneId: PaneId): { runningProgram?: string; suggestedProgramTitle?: string; failed?: true } | undefined;
}

// What core feeds the running Workflows: a Workflow to start in a Tab with its values filled in, a Pane that printed, a
// Pane whose running program or Program Title changed, a Pane whose Shell failed to start, any change of core's state,
// the wake time come, or an Action Step's action carried out.
export type RunningWorkflowInput =
  | { type: 'start'; workflow: Workflow; values: Record<string, string>; tabId: TabId; inNewTab: boolean }
  | { type: 'output'; paneId: PaneId }
  | { type: 'programChanged'; paneId: PaneId }
  | { type: 'shellFailedToStart'; paneId: PaneId }
  | { type: 'stateChanged' }
  | { type: 'timePassed' }
  | { type: 'actionTaken'; id: number }

// What core carries out for the running Workflows: typing text into a Pane, running an Action Step's App Action on a
// Tab, then feeding `actionTaken` with the Workflow's id, or telling the user the named Workflow stopped at a Step,
// counted from 1.
export type RunningWorkflowAction =
  | { type: 'typeText'; paneId: PaneId; text: string }
  | { type: 'runActionStep'; id: number; tabId: TabId; action: ActionStepAction; text?: string }
  | { type: 'stopped'; workflow: string; step: number }

// The running Workflows after an input, what core carries out, and when core next feeds `timePassed`: absent while no
// wait can fall due.
export interface RunningWorkflowsChange {
  workflows: RunningWorkflows;
  actions: RunningWorkflowAction[];
  wakeAt?: number;
}

// What one input needs while the running Workflows change: the source, the time read once, the actions so far, and
// whether one of them runs an Action Step, which core carries out before any other Workflow takes a Step.
interface Turn {
  source: RunningWorkflowSource;
  now: number;
  actions: RunningWorkflowAction[];
  acting: boolean;
}

// The running Workflows after the input, each acting on its own Tab, in the order they started. Reads core only
// through the source, and changes nothing it's given.
export function runningWorkflowsAfter (
  running: RunningWorkflows,
  input: RunningWorkflowInput,
  source: RunningWorkflowSource
): RunningWorkflowsChange {
  const turn: Turn = { source, now: source.now(), actions: [], acting: false }
  // Changes each running Workflow whose Step waits on a Pane, in order, dropping those the change stops.
  const eachOnPane = (workflows: RunningWorkflow[], change: (run: WaitingOnPane) => RunningWorkflow | undefined) =>
    workflows.flatMap((run) => (isOnPane(run) ? (change(run) ?? []) : [run]))
  let { nextId } = running
  let workflows: RunningWorkflow[]
  switch (input.type) {
    case 'start': {
      const { workflow, values, tabId, inNewTab } = input
      const started = begin({ id: nextId, workflow, values, tabId, inNewTab, step: 0 }, turn)
      nextId += 1
      workflows = started ? [...running.workflows, started] : running.workflows
      break
    }
    case 'output':
      workflows = eachOnPane(running.workflows, (run) =>
        run.wait.paneId === input.paneId
          ? takeStepIfReady({ ...run, wait: { ...run.wait, lastOutputAt: turn.now, printed: true } }, turn)
          : run
      )
      break
    case 'programChanged':
    case 'shellFailedToStart':
      workflows = eachOnPane(running.workflows, (run) =>
        run.wait.paneId === input.paneId ? takeStepIfReady(run, turn) : run
      )
      break
    case 'stateChanged':
      workflows = eachOnPane(running.workflows, (run) => (hasLostItsPane(run, turn) ? undefined : run))
      break
    case 'timePassed':
      workflows = eachOnPane(running.workflows, (run) => {
        if (hasTimedOut(run, turn)) return undefined
        return 'type' in stepOf(run) ? takeStepIfReady(run, turn) : run
      })
      break
    case 'actionTaken': {
      const taken = running.workflows.flatMap((run) =>
        run.id === input.id && run.wait.on === 'action' ? (begin(nextStepOf(run), turn) ?? []) : [run]
      )
      workflows = eachOnPane(taken, (run) => (run.wait.unchecked ? takeStepIfReady(run, turn) : run))
      break
    }
  }
  const wakeAt = wakeTimeOf(workflows, turn.now)
  return { workflows: { nextId, workflows }, actions: turn.actions, ...(wakeAt === undefined ? {} : { wakeAt }) }
}

function isOnPane (run: RunningWorkflow): run is WaitingOnPane {
  return run.wait.on === 'pane'
}

function stepOf (run: Unbegun): Step {
  return run.workflow.steps[run.step]
}

// The Workflow moved on to its next Step, which waits on nothing yet.
function nextStepOf ({ wait: _ended, ...run }: RunningWorkflow): Unbegun {
  return { ...run, step: run.step + 1 }
}

// The Step waits on its Tab's focused Pane. With no Step left, the Workflow is done.
function begin (run: Unbegun, turn: Turn): RunningWorkflow | undefined {
  if (run.step >= run.workflow.steps.length) return undefined
  const paneId = turn.source.tab(run.tabId)?.focusedPaneId
  if (paneId === undefined) return undefined
  return takeStepIfReady({ ...run, wait: { on: 'pane', paneId, since: turn.now, lastOutputAt: turn.now, printed: false } }, turn)
}

// A Workflow whose Tab, or the Pane it waits on, has closed stops, as does one whose Session has closed: no window
// shows its Panes then, so they report no output to wait on.
function hasLostItsPane (run: WaitingOnPane, turn: Turn) {
  return !turn.source.pane(run.wait.paneId) || !turn.source.tab(run.tabId)
}

// Takes the Step once what it waits for has come. A Type Step types once its Pane's output has been quiet for 500 ms;
// the first in a new Tab also waits for the Shell to be idle at its prompt: to have printed, and to run no program. An
// Action Step runs at once, then waits for core to carry out its action; but Rename Tab with no text waits until the
// Pane waited on has a Program Title to suggest, then takes that one. While another Workflow's action waits to be
// carried out, which may close the Pane, the Step is left to be checked once it is. A Step waiting on a Failed Pane
// stops its Workflow, telling the user, so nothing types into it: typing Enter there would start its Shell again.
function takeStepIfReady (waiting: WaitingOnPane, turn: Turn): RunningWorkflow | undefined {
  if (turn.acting) return { ...waiting, wait: { ...waiting.wait, unchecked: true } }
  const { unchecked: _checked, ...wait } = waiting.wait
  const run = { ...waiting, wait }
  if (hasLostItsPane(run, turn)) return undefined
  const pane = turn.source.pane(wait.paneId)!
  if (pane.failed) return stop(run, turn)
  const step = stepOf(run)
  if ('action' in step) {
    const takesProgramTitle = step.action === 'renameTab' && step.text === undefined
    const given = 'text' in step && step.text !== undefined ? fillIn(step.text, run.values) : undefined
    const text = takesProgramTitle ? pane.suggestedProgramTitle : given
    if (takesProgramTitle && text === undefined) return run
    turn.acting = true
    const { id, tabId } = run
    turn.actions.push({ type: 'runActionStep', id, tabId, action: step.action, ...(text === undefined ? {} : { text }) })
    return { ...run, wait: { on: 'action' } }
  }
  const awaitsPrompt = run.inNewTab && run.step === 0
  if (awaitsPrompt && (!wait.printed || pane.runningProgram !== undefined)) return run
  if (turn.now - wait.lastOutputAt < quietBeforeTypingMilliseconds) return run
  turn.actions.push({ type: 'typeText', paneId: wait.paneId, text: `${fillIn(step.type, run.values)}\r` })
  return begin(nextStepOf(run), turn)
}

// A Step's wait is limited to 30 seconds, counted on its own. Passing it stops the Workflow, telling the user.
function hasTimedOut (run: WaitingOnPane, turn: Turn) {
  if (turn.now < run.wait.since + waitLimitMilliseconds) return false
  stop(run, turn)
  return true
}

// The Workflow stops at its Step, telling the user.
function stop (run: RunningWorkflow, turn: Turn): undefined {
  turn.actions.push({ type: 'stopped', workflow: run.workflow.name, step: run.step + 1 })
  return undefined
}

// The earliest time a wait's limit, or a Type Step's quiet wait still to come, falls due.
function wakeTimeOf (workflows: RunningWorkflow[], now: number) {
  const due = workflows.filter(isOnPane).flatMap((run) => {
    const quietAt = run.wait.lastOutputAt + quietBeforeTypingMilliseconds
    const quietDue = 'type' in stepOf(run) && quietAt > now ? [quietAt] : []
    return [run.wait.since + waitLimitMilliseconds, ...quietDue]
  })
  return due.length > 0 ? Math.min(...due) : undefined
}
