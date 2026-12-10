# Workflow files

Every [Workflow](../features/workflows.md) is a Workflow file in the workflows folder, `~/.config/blind/workflows/`, next to the [config file](config-file.md).

## Writing a Workflow file

A Workflow file is a `.jsonc` file in the workflows folder: JSON with comments allowed. It needs a `name`, which no other Workflow has, ignoring case, and a list of `steps` with at least one Step. Run Workflow lists it by that name; the file's own name doesn't matter.

```jsonc
{
  "$schema": "./workflow.schema.json",
  "name": "PR review",
  "steps": [
    { "type": "claude -n review-pr-{id} \"/review pr {id} {extra?}\"" }
  ]
}
```

For now the only Step is a Type Step, `{ "type": "<text>" }`: it types the text into the Pane, values filled in, then presses Enter.

blind writes the Workflow file's JSON schema, `workflow.schema.json`, to the workflows folder every time it starts. Name it in `$schema`, as above, and an editor that reads `$schema`, such as VS Code, suggests every field and flags a value it can't take.

blind watches the folder, so a Workflow takes effect as you save it, and a new one shows in Run Workflow straight away.

A file that isn't JSON with comments, has no `name` or no Steps, has a Step blind doesn't know, or has a field no Workflow has is skipped. So is every file whose Workflow has the same name as another's, ignoring case. A notification names the files skipped.

## Placeholders

- `{name}` in a Step's text is a required placeholder. A name is letters, digits and `_`.
- `{name?}` is an optional one. Left empty, it also takes away the one space directly before it, if there is one, so `/review pr {id} {extra?}` with `extra` left empty types `/review pr 123`.
- `{{` and `}}` stand for literal braces: `{{id}}` types `{id}`.
- Any other brace is typed as it is.

The Command Palette asks for each placeholder once, in the order it first appears across the Steps, however many times it's used. A file using the same name both as `{name}` and as `{name?}` is skipped.

Values are typed exactly as given, with no shell escaping. A `"` in a value can end a quoted string early: with the PR review above, a value `say "hi"` for `extra` types `claude -n review-pr-123 "/review pr 123 say "hi""`, which the Shell reads differently from what you meant. Leave such characters out of values, or quote the placeholder in the Step with quotes the value won't hold.
