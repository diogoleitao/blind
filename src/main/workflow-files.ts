import { workflowSchema, workflowSchemaFileName } from '../core/workflows'
import { createJsoncFolder } from './jsonc-folder'

// The Workflow files `*.jsonc` in `directory`, with the Workflow schema written next to them. Each failure is reported
// with its error, e.g. to the console.
export function createWorkflowFiles (
  directory: string,
  reportError: (message: string, error: unknown) => void = (message, error) => console.error(message, error)
) {
  return createJsoncFolder(directory, {
    kind: 'Workflow',
    schemaFileName: workflowSchemaFileName,
    schema: workflowSchema,
    reportError,
  })
}
