import { isObject, readJsonc } from './jsonc'

// One thing a Workflow does, in order. A Type Step types its text into the Pane, values filled in, then presses Enter.
export interface TypeStep {
  type: string;
}

export type Step = TypeStep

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
    },
  },
  additionalProperties: false,
} as const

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

// The Workflow's placeholders, each once, in order of first appearance across its Steps.
export function placeholdersOf (workflow: Workflow): Placeholder[] {
  const placeholders = workflow.steps
    .flatMap((step) => partsOf(step.type))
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
  const all = workflow.steps.flatMap((step) => partsOf(step.type)).filter((part) => 'name' in part)
  return all.some((one) => all.some((other) => other.name === one.name && other.optional !== one.optional))
}

// The file's Workflow, or undefined when the file isn't a valid Workflow file.
function readWorkflow (text: string): Workflow | undefined {
  const content = readJsonc(text)
  if (!content) return undefined
  const { $schema: _schema, name, steps, ...unknown } = content
  if (Object.keys(unknown).length > 0) return undefined
  if (typeof name !== 'string' || name.trim() === '') return undefined
  if (!Array.isArray(steps) || steps.length === 0 || !steps.every(isTypeStep)) return undefined
  const workflow = { name, steps: steps.map(({ type }) => ({ type })) }
  return hasConflictingPlaceholders(workflow) ? undefined : workflow
}

function isTypeStep (step: unknown): step is TypeStep {
  return isObject(step) && Object.keys(step).length === 1 && typeof step.type === 'string'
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
  const sharing = (name: string) => read.filter(({ workflow }) => workflow.name.toLowerCase() === name.toLowerCase())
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
