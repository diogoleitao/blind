import type { PaletteAction } from './core'
import { isObject, readJsonc } from './jsonc'

// The app actions an Action Step can run: those acting within the Workflow's own Session and Tab. Listed one by one, so
// that a new app action isn't a Step until someone decides it should be. Those that ask for text, which an Action Step
// can give, come first.
const textActionStepActions = ['renameSession', 'renameTab'] as const satisfies readonly PaletteAction[]
const otherActionStepActions = [
  'setSessionRoot',
  'clearSessionRoot',
  'clearTabTitle',
  'hideTab',
  'splitPaneVertically',
  'splitPaneHorizontally',
  'closePane',
  'nextPane',
  'previousPane',
  'focusPaneLeft',
  'focusPaneRight',
  'focusPaneUp',
  'focusPaneDown',
  'clearScrollback',
] as const satisfies readonly PaletteAction[]

export type ActionStepAction = (typeof textActionStepActions)[number] | (typeof otherActionStepActions)[number]

// One thing a Workflow does, in order. A Type Step types its text into the Pane, values filled in, then presses Enter.
export interface TypeStep {
  type: string;
}

// An Action Step runs an app action on the Workflow's own Tab. An action that asks for text takes `text`, values filled
// in, or else its suggestion.
export type ActionStep =
  | { action: (typeof otherActionStepActions)[number] }
  | { action: (typeof textActionStepActions)[number]; text?: string }

export type Step = TypeStep | ActionStep

// A named, fixed list of Steps, from a Workflow file.
export interface Workflow {
  name: string;
  steps: Step[];
}

// A `*.jsonc` file in the workflows folder, as read.
export interface WorkflowFile {
  fileName: string;
  text: string;
}

// The file the Workflow schema is written to, in the workflows folder.
export const workflowSchemaFileName = 'workflow.schema.json'

// The JSON schema of a Workflow file, which the file names in `$schema` so editors validate and autocomplete it.
export const workflowSchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'Blind Workflow',
  description:
    'A named, fixed list of Steps, started from the Command Palette. In a Step\'s text, {name} is a placeholder the Command Palette asks a value for as the Workflow starts, and {name?} an optional one; {{ and }} stand for literal braces. Values are typed exactly as given, with no shell escaping.',
  type: 'object',
  required: ['name', 'steps'],
  properties: {
    $schema: { type: 'string' },
    name: {
      description: "The name the Command Palette lists. No other Workflow's, ignoring case.",
      type: 'string',
      pattern: '\\S',
    },
    steps: {
      description: 'What the Workflow does, in order.',
      type: 'array',
      minItems: 1,
      items: {
        oneOf: [
          {
            description: 'A Type Step.',
            type: 'object',
            required: ['type'],
            additionalProperties: false,
            properties: {
              type: {
                description:
                  "Types the text, values filled in, into the Pane, then presses Enter, once the Pane's output has been quiet for 500 ms.",
                type: 'string',
              },
            },
          },
          {
            description: 'An Action Step that asks for text.',
            type: 'object',
            required: ['action'],
            additionalProperties: false,
            properties: {
              action: {
                description:
                  "Runs the app action on the Workflow's Tab, as the Command Palette runs it on the Current Tab, without asking for text. With no text, Rename Tab waits until the program in the focused Pane has set a title it would suggest.",
                enum: textActionStepActions,
              },
              text: {
                description: "The text the action uses, values filled in, in place of the action's suggestion.",
                type: 'string',
              },
            },
          },
          {
            description: 'An Action Step that asks for no text.',
            type: 'object',
            required: ['action'],
            additionalProperties: false,
            properties: {
              action: {
                description: "Runs the app action on the Workflow's Tab, as the Command Palette runs it on the Current Tab.",
                enum: otherActionStepActions,
              },
            },
          },
        ],
      },
    },
  },
  additionalProperties: false,
} as const

// The file a new Workflow goes in: its name in snake_case, lowercased with each run of characters other than letters
// and digits made one `_`, none at either end. A name with no letter or digit has none.
export function workflowFileNameOf (name: string) {
  const snakeCase = name
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, '_')
    .replaceAll(/^_|_$/g, '')
  return snakeCase === '' ? undefined : `${snakeCase}.jsonc`
}

// A new Workflow file for the name, as typed: a commented example, a valid Workflow as written, to edit from.
export function newWorkflowText (name: string) {
  return `{
  "$schema": "./${workflowSchemaFileName}",
  "name": ${JSON.stringify(name)},
  // What the Workflow does, in order. Replace these example Steps with your own.
  "steps": [
    // A Type Step types its text into the Pane, then presses Enter. {who} is a placeholder: the Command Palette asks
    // for its value as the Workflow starts. {who?} would make it optional.
    { "type": "echo Hello, {who}" },
    // An Action Step runs an app action on the Workflow's Tab, by its key binding name. Rename Tab takes its title from
    // "text", values filled in.
    { "action": "renameTab", "text": "Hello {who}" }
  ]
}
`
}

// Whether two Workflow names are the same, which they are ignoring case.
function isSameName (a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase()
}

// Why New Workflow creates no file for a name.
export type NewWorkflowRefusal =
  | { reason: 'noFileName' }
  | { reason: 'nameTaken' }
  | { reason: 'fileExists'; fileName: string }

// The Workflow file New Workflow creates for a name, or why it creates none.
export type NewWorkflowFile = { type: 'ready'; fileName: string; text: string } | ({ type: 'refused' } & NewWorkflowRefusal)

// The new Workflow file for the name, checked against every file the workflows folder holds: refused when the name
// makes no file name, when a file's Workflow has the name, ignoring case, even one skipped for sharing it, or when a
// file has the file name, ignoring case as macOS file names do.
export function newWorkflowFileFor (name: string, files: readonly WorkflowFile[]): NewWorkflowFile {
  const fileName = workflowFileNameOf(name)
  if (!fileName) return { type: 'refused', reason: 'noFileName' }
  const names = files.flatMap(({ text }) => readWorkflow(text)?.name ?? [])
  if (names.some((taken) => isSameName(taken, name))) return { type: 'refused', reason: 'nameTaken' }
  if (files.some((file) => file.fileName.toLowerCase() === fileName.toLowerCase())) {
    return { type: 'refused', reason: 'fileExists', fileName }
  }
  return { type: 'ready', fileName, text: newWorkflowText(name) }
}

// The Workflows loaded, by name, and the names of the Workflow files skipped.
export interface LoadedWorkflows {
  workflows: Workflow[];
  rejected: string[];
}

// A placeholder in a Step's text: `{name}` is required, `{name?}` optional.
export interface Placeholder {
  name: string;
  optional: boolean;
}

// A run of a Step's text: literal text, or a placeholder.
type Part = { text: string } | Placeholder

// `{{` and `}}` stand for literal braces; `{name}` and `{name?}`, with a name of letters, digits and `_`, are
// placeholders; any other brace is text.
const partPattern = /\{\{|\}\}|\{([A-Za-z0-9_]+)(\?)?\}/g

function partsOf (text: string): Part[] {
  const parts: Part[] = []
  let end = 0
  for (const match of text.matchAll(partPattern)) {
    if (match.index > end) parts.push({ text: text.slice(end, match.index) })
    if (match[1] === undefined) parts.push({ text: match[0][0] })
    else parts.push({ name: match[1], optional: match[2] !== undefined })
    end = match.index + match[0].length
  }
  if (end < text.length) parts.push({ text: text.slice(end) })
  return parts
}

// The Step's text, which placeholders can be in: a Type Step's, or an Action Step's given text.
function textOf (step: Step) {
  return 'type' in step ? step.type : ('text' in step && step.text) || ''
}

// The Workflow's placeholders, each once, in order of first appearance across its Steps.
export function placeholdersOf (workflow: Workflow): Placeholder[] {
  const placeholders = workflow.steps
    .flatMap((step) => partsOf(textOf(step)))
    .filter((part): part is Placeholder => 'name' in part)
  return placeholders.filter(({ name }, index) => placeholders.findIndex((other) => other.name === name) === index)
}

// The text with each placeholder's value typed exactly as given and doubled braces made single. An empty optional
// value takes the one space of the Step's text directly before its placeholder with it.
export function fillIn (text: string, values: Record<string, string>) {
  const parts = partsOf(text)
  return parts
    .map((part, index) => {
      if ('name' in part) return values[part.name] ?? ''
      const next = parts[index + 1]
      const dropsSpace = next && 'name' in next && next.optional && !values[next.name] && part.text.endsWith(' ')
      return dropsSpace ? part.text.slice(0, -1) : part.text
    })
    .join('')
}

// Whether a name is used both as a required and as an optional placeholder.
function hasConflictingPlaceholders (workflow: Workflow) {
  const all = workflow.steps.flatMap((step) => partsOf(textOf(step))).filter((part) => 'name' in part)
  return all.some((one) => all.some((other) => other.name === one.name && other.optional !== one.optional))
}

// The file's Workflow, or undefined when the file isn't a valid Workflow file.
function readWorkflow (text: string): Workflow | undefined {
  const content = readJsonc(text)
  if (!content) return undefined
  const { $schema: _schema, name, steps, ...unknown } = content
  if (Object.keys(unknown).length > 0) return undefined
  if (typeof name !== 'string' || name.trim() === '') return undefined
  if (!Array.isArray(steps) || steps.length === 0) return undefined
  const readSteps = steps.map(readStep)
  if (!readSteps.every((step) => step !== undefined)) return undefined
  const workflow = { name, steps: readSteps }
  return hasConflictingPlaceholders(workflow) ? undefined : workflow
}

// The Step, or undefined when it's no Type Step or Action Step.
function readStep (step: unknown): Step | undefined {
  if (!isObject(step)) return undefined
  const { type, action, text, ...unknown } = step
  if (Object.keys(unknown).length > 0) return undefined
  if (typeof type === 'string') return action === undefined && text === undefined ? { type } : undefined
  const textAction = textActionStepActions.find((candidate) => candidate === action)
  if (textAction && text === undefined) return { action: textAction }
  if (textAction) return typeof text === 'string' ? { action: textAction, text } : undefined
  const otherAction = otherActionStepActions.find((candidate) => candidate === action)
  return otherAction && text === undefined ? { action: otherAction } : undefined
}

// Every valid Workflow file's Workflow, by name. A file that isn't a valid Workflow file is skipped, as is every file
// whose Workflow's name another file's has, ignoring case.
export function loadWorkflows (files: WorkflowFile[]): LoadedWorkflows {
  const rejected: string[] = []
  const read = files
    .toSorted((a, b) => a.fileName.localeCompare(b.fileName))
    .flatMap(({ fileName, text }) => {
      const workflow = readWorkflow(text)
      if (!workflow) rejected.push(fileName)
      return workflow ? [{ fileName, workflow }] : []
    })
  const sharing = (name: string) => read.filter(({ workflow }) => isSameName(workflow.name, name))
  const unique = read.filter(({ workflow, fileName }) => {
    if (sharing(workflow.name).length === 1) return true
    rejected.push(fileName)
    return false
  })
  return {
    workflows: unique.map(({ workflow }) => workflow).toSorted((a, b) => a.name.localeCompare(b.name)),
    rejected: rejected.toSorted((a, b) => a.localeCompare(b)),
  }
}
