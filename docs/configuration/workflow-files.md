# Workflow files

Every [Workflow](../features/workflows.md) is a Workflow file in the workflows folder, `~/.config/blind/workflows/`, next to the [settings file](settings-file.md).

## Writing a Workflow file

A Workflow file is a `.jsonc` file in the workflows folder: JSON with comments allowed. [New Workflow](../features/workflows.md#creating-one) creates one from a commented example for you to edit, and [Import Workflow](../features/workflows.md#importing-one) saves one someone else wrote. It needs a `name`, which no other Workflow has, ignoring case, and a list of `steps` with at least one Step. Run Workflow lists it by that name; the file's own name doesn't matter.

```jsonc
{
  "$schema": "./workflow.schema.json",
  "name": "PR review",
  "steps": [
    { "type": "claude -n review-pr-{id} \"/review pr {id} {extra?}\"" },
    { "action": "renameTab" }
  ]
}
```

A Step is one of two kinds:

- A Type Step, `{ "type": "<text>" }`, types the text into the Pane, values filled in, then presses Enter.
- An Action Step, `{ "action": "<name>" }`, runs an App Action; see [Action Steps](#action-steps).

blind writes the Workflow file's JSON schema, `workflow.schema.json`, to the workflows folder every time it starts. Name it in `$schema`, as above, and an editor that reads `$schema`, such as VS Code, suggests every field and flags a value it can't take.

blind watches the folder, so a Workflow takes effect as you save it, and a new one shows in Run Workflow straight away.

A file that isn't JSON with comments, has no `name` or no Steps, has a Step blind doesn't know, names an action a Step can't run, gives `text` to an action that asks for none, or has a field no Workflow has is skipped. So is every file whose Workflow has the same name as another's, ignoring case. A notification names the files skipped.

## Action Steps

`<name>` is the action's name as the [keyboard shortcuts file](keyboard-shortcuts.md) names it. A Step can run these:

| `action` | Command Palette action | Takes `text` |
| --- | --- | --- |
| `renameSession` | Rename Session | yes |
| `setSessionRoot` | Set Session Root | no |
| `clearSessionRoot` | Clear Session Root | no |
| `renameTab` | Rename Tab | yes |
| `clearTabTitle` | Clear Tab Title | no |
| `hideTab` | Hide Tab | no |
| `splitPaneVertically` | Split Pane Vertically | no |
| `splitPaneHorizontally` | Split Pane Horizontally | no |
| `closePane` | Close Pane | no |
| `nextPane` | Next Pane | no |
| `previousPane` | Previous Pane | no |
| `focusPaneLeft` | Focus Pane Left | no |
| `focusPaneRight` | Focus Pane Right | no |
| `focusPaneUp` | Focus Pane Above | no |
| `focusPaneDown` | Focus Pane Below | no |
| `clearScreen` | Clear Screen | no |

No other action can be a Step: not those that open a list or a file picker, such as Change Theme, those that move to, open, close or delete another Session or Tab, such as New Tab, the Quit actions, those about the app rather than the Tab, such as Open Settings and Open Settings (JSON), nor Run Workflow, Edit Workflow, New Workflow or Import Workflow.

Rename Session and Rename Tab take an optional `text`, which can hold placeholders like a Type Step's: `{ "action": "renameTab", "text": "review {id}" }` titles the Tab `review 123` for `id` 123. Without `text`, they take their suggestion without asking; see [Action Steps](../features/workflows.md#action-steps) for what each suggests and when Rename Tab waits.

## Placeholders

- `{name}` in a Step's text is a required placeholder. A Rename Session or Rename Tab Step's `text` can hold them too. A name is letters, digits and `_`.
- `{name?}` is an optional one. Left empty, it also takes away the one space directly before it, if there is one, so `/review pr {id} {extra?}` with `extra` left empty types `/review pr 123`.
- `{{` and `}}` stand for literal braces: `{{id}}` types `{id}`.
- Any other brace is typed as it is.

The Command Palette asks for each placeholder once, in the order it first appears across the Steps, however many times it's used. A file using the same name both as `{name}` and as `{name?}` is skipped.

Values are typed exactly as given, with no shell escaping. A `"` in a value can end a quoted string early: with the PR review above, a value `say "hi"` for `extra` types `claude -n review-pr-123 "/review pr 123 say "hi""`, which the Shell reads differently from what you meant. Leave such characters out of values, or quote the placeholder in the Step with quotes the value won't hold.
