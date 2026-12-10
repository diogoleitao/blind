import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { workflowSchema } from '../core/workflows'
import { createWorkflowFiles } from './workflow-files'

let directory: string

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'blind-workflows-'))
})

afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

describe('the workflows folder', () => {
  it('reads every .jsonc file in it, by its name', () => {
    writeFileSync(join(directory, 'pr_review.jsonc'), '{ "name": "PR review" }')
    writeFileSync(join(directory, 'notes.txt'), 'not a Workflow')
    const workflowFiles = createWorkflowFiles(directory)

    expect(workflowFiles.read()).toEqual([{ fileName: 'pr_review.jsonc', text: '{ "name": "PR review" }' }])
  })

  it('reads none without the folder', () => {
    expect(createWorkflowFiles(join(directory, 'workflows')).read()).toEqual([])
  })

  it('writes the Workflow schema into it, making the folder', () => {
    createWorkflowFiles(join(directory, 'workflows')).writeSchema()

    const written = readFileSync(join(directory, 'workflows', 'workflow.schema.json'), 'utf8')
    expect(JSON.parse(written)).toEqual(workflowSchema)
  })
})
