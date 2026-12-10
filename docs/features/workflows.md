# Workflows

A Workflow is a named, fixed list of Steps for something you do regularly, such as starting a PR review: open a Tab, start `claude`, then type `/review pr <id>`. You write each one as a [Workflow file](../configuration/workflow-files.md) and start it from the [Command Palette](command-palette.md).

## Starting one

- The Run Workflow action lists your Workflows by name. Type to search, and Enter starts the highlighted one. Run Workflow is listed only while you have at least one valid Workflow, and has no shortcut until you give it one under [`keyBindings`](../configuration/key-bindings.md).
- Starting the query with `wf` lists only Workflows, searching what follows.
- A search with no prefix finds Workflows by name too, marked Ⓦ when [`commandPalette.kindMarkers`](../configuration/settings.md#commandpalettekindmarkers) is on.

## Values

When a Step's text holds placeholders, such as `{id}`, the Command Palette asks for each one's value in turn, labelled with the Workflow's name and the placeholder's, before anything runs. An optional placeholder, such as `{extra?}`, says `(optional)`: Enter with nothing typed accepts it empty. A required one stays open until you type something. Escape at any of them cancels, and nothing runs.

Values are typed exactly as you give them, with no shell escaping; see [Workflow files](../configuration/workflow-files.md#placeholders).

## Where it runs

By default a Workflow opens a new Tab, the way New Tab does, in the directory [`tab.startDirectory`](../configuration/settings.md#tabstartdirectory) picks. Set [`workflow.tab`](../configuration/settings.md#workflowtab) to `current` to run it in the Current Tab instead. Then, when the Current Pane runs a program, blind asks first; Cancel runs nothing.

A running Workflow keeps acting on the Tab it started in, even after you move to another Tab or Session. Closing that Tab, the Pane it types into, or that Tab's Session stops it.

## Type Steps

A Type Step types its text, values filled in, into the focused Pane of the Workflow's Tab, then presses Enter. It waits first until that Pane's output has been quiet for 500 ms. In a new Tab, the first Type Step also waits for the Shell to be idle at its prompt: to have printed something, and to run no program.

A wait longer than 30 seconds stops the Workflow, and a Banner names the Workflow and the number of the Step it stopped at, such as `PR review stopped at Step 2`.

## Settings

- [`workflow.tab`](../configuration/settings.md#workflowtab): whether a Workflow runs in a new Tab or in the Current Tab.
