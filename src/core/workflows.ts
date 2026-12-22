import { type ActionStepAction, actionStepActions, takesText, type TextAction } from './app-actions'
import { isObject, readJsonc } from './jsonc'

// The App Actions an Action Step can run that take text, which the Step can give, and the others.
type TextActionStepAction = Extract<ActionStepAction, TextAction>
type OtherActionStepAction = Exclude<ActionStepAction, TextAction>

// The App Actions an Action Step can run, those that take text, which an Action Step can give, apart.
const textActionStepActions = actionStepActions.filter((action): action is TextActionStepAction => takesText(action))
const otherActionStepActions = actionStepActions.filter(
  (action): action is OtherActionStepAction => !takesText(action)
)

// One thing a Workflow does, in order. A Type Step types its text into the Pane, values filled in, then presses Enter.
export interface TypeStep {
  type: string;
}

// An Action Step runs an App Action on the Workflow's own Tab. An App Action that takes text takes `text`, values
// filled in, or else its suggestion.
export type ActionStep = { action: OtherActionStepAction } | { action: TextActionStepAction; text?: string }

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
    // An Action Step runs an app action on the Workflow's Tab, by its name in the keyboard shortcuts file. Rename Tab
    // takes its title from "text", values filled in.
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

// The file a Workflow by the name goes in, checked against every file the workflows folder holds: refused when the
// name makes no file name, when a file's Workflow has the name, ignoring case, even one skipped for sharing it, or when
// a file has the file name, ignoring case as macOS file names do.
function fileNameFor (
  name: string,
  files: readonly WorkflowFile[]
): { type: 'ready'; fileName: string } | ({ type: 'refused' } & NewWorkflowRefusal) {
  const fileName = workflowFileNameOf(name)
  if (!fileName) return { type: 'refused', reason: 'noFileName' }
  const names = files.flatMap(({ text }) => readWorkflow(text)?.name ?? [])
  if (names.some((taken) => isSameName(taken, name))) return { type: 'refused', reason: 'nameTaken' }
  if (fileIn(files, fileName)) return { type: 'refused', reason: 'fileExists', fileName }
  return { type: 'ready', fileName }
}

// The file in the workflows folder by the name, ignoring case as macOS file names do.
function fileIn (files: readonly WorkflowFile[], fileName: string) {
  return files.find((file) => file.fileName.toLowerCase() === fileName.toLowerCase())
}

// The new Workflow file for the name, checked against every file the workflows folder holds, as `fileNameFor` checks.
export function newWorkflowFileFor (name: string, files: readonly WorkflowFile[]): NewWorkflowFile {
  const made = fileNameFor(name, files)
  return made.type === 'refused' ? made : { ...made, text: newWorkflowText(name) }
}

// A file picked to Import a Workflow from: its name, and its text, or undefined when it couldn't be read.
export interface WorkflowSource {
  fileName: string;
  text: string | undefined;
}

// A Workflow file ready to be saved: its Workflow, and the file's name and text, the picked file's text as written.
export interface ReadyWorkflowImport {
  type: 'ready';
  workflow: Workflow;
  fileName: string;
  text: string;
}

// Why an Import is refused: the file couldn't be read; it isn't a valid Workflow file, by the rules of the workflows
// folder, saying what's wrong; or its Workflow, by its name, can't go in the folder for the reasons New Workflow creates
// none, a file already there named as it is.
export type WorkflowImportRefusal =
  | { reason: 'unreadable' }
  | { reason: 'invalid'; problem: WorkflowProblem }
  | ({ name: string } & NewWorkflowRefusal)

// The Import refused, with the name of the file picked.
export type RefusedWorkflowImport = { type: 'refused'; sourceFileName: string } & WorkflowImportRefusal

export type WorkflowImport = ReadyWorkflowImport | RefusedWorkflowImport

// The Workflow file the picked file makes, its text as written, named after its Workflow in snake_case and checked
// against every file the workflows folder holds, as New Workflow checks a name.
export function importWorkflow (source: WorkflowSource, files: readonly WorkflowFile[]): WorkflowImport {
  const { fileName: sourceFileName, text } = source
  if (text === undefined) return { type: 'refused', sourceFileName, reason: 'unreadable' }
  const checked = checkWorkflow(text)
  if ('problem' in checked) return { type: 'refused', sourceFileName, reason: 'invalid', problem: checked.problem }
  const { workflow } = checked
  const made = fileNameFor(workflow.name, files)
  if (made.type === 'ready') return { type: 'ready', workflow, fileName: made.fileName, text }
  const refused = { ...made, sourceFileName, name: workflow.name }
  return refused.reason === 'fileExists' ? { ...refused, fileName: fileIn(files, refused.fileName)!.fileName } : refused
}

// What makes the file no valid Workflow file, in words.
function problemText (problem: WorkflowProblem) {
  const texts = {
    notJsonc: () => "It isn't a JSON object, with comments allowed.",
    unknownKey: ({ key }) => `It has ${JSON.stringify(key)}, which no Workflow file has.`,
    noName: () => 'It has no "name".',
    noSteps: () => 'It has no "steps", or none in them.',
    badStep: ({ step }) => `Step ${step} is neither a Type Step nor an Action Step.`,
    actionNotAStep: ({ step, action }) => `Step ${step} runs ${action}, which no Step can run.`,
    placeholderBothWays: ({ placeholder }) => `It has {${placeholder}} both required and optional.`,
  } satisfies { [Kind in WorkflowProblem['kind']]: (problem: Extract<WorkflowProblem, { kind: Kind }>) => string }
  return (texts[problem.kind] as (problem: WorkflowProblem) => string)(problem)
}

// The Banner's text naming the Workflow a wait stopped and the number of the Step it stopped at, counting from 1.
export function workflowStoppedBannerText (workflow: string, step: number) {
  return `${workflow} stopped at Step ${step}`
}

// The Banner's text saying why New Workflow created nothing for the name.
export function newWorkflowRefusalBannerText (name: string, refusal: NewWorkflowRefusal) {
  if (refusal.reason === 'noFileName') return `${name} has no letter or digit to name its file after`
  if (refusal.reason === 'nameTaken') return `A Workflow named ${name} exists already`
  return `${refusal.fileName} exists already in the workflows folder`
}

// What to tell the user of a refused Import: which file, and why.
export function workflowImportRefusalMessage (refused: RefusedWorkflowImport) {
  const details = {
    unreadable: () => "It couldn't be read, or is larger than 1 MB.",
    invalid: ({ problem }) => problemText(problem),
    noFileName: ({ name }) => `${name} has no letter or digit to name its file after.`,
    nameTaken: ({ name }) => `A Workflow named ${name} exists already.`,
    fileExists: ({ fileName }) => `The workflows folder already has ${fileName}.`,
  } satisfies {
    [Reason in WorkflowImportRefusal['reason']]: (refusal: Extract<WorkflowImportRefusal, { reason: Reason }>) => string
  }
  const detail = (details[refused.reason] as (refusal: WorkflowImportRefusal) => string)(refused)
  return { title: `Couldn't import ${refused.sourceFileName}`, detail }
}

// The Workflows loaded, by name, each one's Workflow file's name, by the Workflow's name, and the names of the Workflow
// files skipped.
export interface LoadedWorkflows {
  workflows: Workflow[];
  fileNames: Record<string, string>;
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

// A name used both as a required and as an optional placeholder, if any.
function placeholderUsedBothWays (workflow: Workflow) {
  const all = workflow.steps.flatMap((step) => partsOf(textOf(step))).filter((part) => 'name' in part)
  return all.find((one) => all.some((other) => other.name === one.name && other.optional !== one.optional))?.name
}

// What makes a file no valid Workflow file: it isn't a JSON object with comments allowed; it has a key no Workflow file
// has; it has no name, or no Steps; a Step, numbered from 1, is neither a Type Step nor an Action Step, or runs an
// action no Step can run; or a placeholder is both required and optional.
export type WorkflowProblem =
  | { kind: 'notJsonc' }
  | { kind: 'unknownKey'; key: string }
  | { kind: 'noName' }
  | { kind: 'noSteps' }
  | { kind: 'badStep'; step: number }
  | { kind: 'actionNotAStep'; step: number; action: string }
  | { kind: 'placeholderBothWays'; placeholder: string }

// The file's Workflow, or what makes it no valid Workflow file.
function checkWorkflow (text: string): { workflow: Workflow } | { problem: WorkflowProblem } {
  const content = readJsonc(text)
  if (!content) return { problem: { kind: 'notJsonc' } }
  const { $schema: _schema, name, steps, ...unknown } = content
  const [unknownKey] = Object.keys(unknown)
  if (unknownKey !== undefined) return { problem: { kind: 'unknownKey', key: unknownKey } }
  if (typeof name !== 'string' || name.trim() === '') return { problem: { kind: 'noName' } }
  if (!Array.isArray(steps) || steps.length === 0) return { problem: { kind: 'noSteps' } }
  const readSteps: Step[] = []
  for (const [index, step] of steps.entries()) {
    const read = readStep(step)
    if (read === undefined) return { problem: { kind: 'badStep', step: index + 1 } }
    if (typeof read === 'string') return { problem: { kind: 'actionNotAStep', step: index + 1, action: read } }
    readSteps.push(read)
  }
  const workflow = { name, steps: readSteps }
  const placeholder = placeholderUsedBothWays(workflow)
  return placeholder === undefined ? { workflow } : { problem: { kind: 'placeholderBothWays', placeholder } }
}

// The file's Workflow, or undefined when the file isn't a valid Workflow file.
function readWorkflow (text: string): Workflow | undefined {
  const checked = checkWorkflow(text)
  return 'workflow' in checked ? checked.workflow : undefined
}

// The Step; the action, when it's an Action Step of an action no Step can run; or undefined when it's no Type Step or
// Action Step.
function readStep (step: unknown): Step | string | undefined {
  if (!isObject(step)) return undefined
  const { type, action, text, ...unknown } = step
  if (Object.keys(unknown).length > 0) return undefined
  if (typeof type === 'string') return action === undefined && text === undefined ? { type } : undefined
  if (typeof action !== 'string') return undefined
  const textAction = textActionStepActions.find((candidate) => candidate === action)
  if (textAction && text === undefined) return { action: textAction }
  if (textAction) return typeof text === 'string' ? { action: textAction, text } : undefined
  const otherAction = otherActionStepActions.find((candidate) => candidate === action)
  if (!otherAction) return action
  return text === undefined ? { action: otherAction } : undefined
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
    fileNames: Object.fromEntries(unique.map(({ workflow, fileName }) => [workflow.name, fileName])),
    rejected: rejected.toSorted((a, b) => a.localeCompare(b)),
  }
}
