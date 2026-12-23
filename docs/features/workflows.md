# Workflows

A Workflow is a named, fixed list of Steps for something you do regularly, such as starting a PR review: open a Tab, start `claude` on `/review pr <id>`, then name the Tab after Claude's session. You write each one as a [Workflow file](../configuration/workflow-files.md), starting from an example New Workflow creates, or import one someone else wrote, and start it from the [Command Palette](command-palette.md).

## Creating one

The New Workflow action asks for the Workflow's name, then creates its Workflow file in the workflows folder and opens it in the app macOS opens `.jsonc` files with, as Open Settings (JSON) opens the settings file. Without such an app, it shows the file in Finder. New Workflow is always listed, even with no Workflow yet, and has no shortcut until you give it one in the [keyboard shortcuts file](../configuration/keyboard-shortcuts.md).

- The file is named after the name in snake_case: lowercased, each run of characters other than letters and digits made one `_`, with none at either end. `PR review` goes in `pr_review.jsonc`.
- The file holds the name as you typed it and a commented example: a Type Step and an Action Step using a placeholder. It's a valid Workflow as written, so it shows in Run Workflow straight away; edit the Steps into your own.
- Enter with nothing typed, or only spaces, keeps asking, and Escape cancels.
- A name with no letter or digit, such as `!!!`, a name another Workflow has, ignoring case, or a name whose file is already in the folder creates nothing, and a Banner says why. New Workflow never writes over a file.
- A file that can't be written isn't opened, and a notification gives the error, such as `EACCES: permission denied, open '.../pr_review.jsonc'` for a workflows folder you can't write to.

## Importing one

The Import Workflow action saves a Workflow file someone else wrote into the workflows folder. Pick the file, and the Command Palette shows the Workflow's name and every Step, numbered from 1: its kind, Type or Action, and its text, or its action's name with any `text` after `›`. Placeholders show as written, such as `{id}` and `{extra?}`. Enter saves it, and Escape cancels, saving nothing. Cancelling the file picker does nothing. Import Workflow is always listed, even with no Workflow yet, and has no shortcut until you give it one in the [keyboard shortcuts file](../configuration/keyboard-shortcuts.md).

- The file is saved as it is, comments included, named after its Workflow's name in snake_case as New Workflow names one: `PR review` goes in `pr_review.jsonc`. It shows in Run Workflow straight away.
- Import refuses, saying why:
  - a file it can't read, or one larger than 1 MB
  - a file that isn't a valid [Workflow file](../configuration/workflow-files.md), naming what's wrong, such as `Step 1 runs newTab, which no Step can run.`
  - a file whose Workflow's name another Workflow has, ignoring case, or has no letter or digit
  - a file whose snake_case file name a file in the folder already has, ignoring case, naming that file

  Enter then picks another file. Import Workflow never writes over a file.

- When the file can't be saved, a notification gives the error, such as `EACCES: permission denied, open '.../pr_review.jsonc'` for a workflows folder you can't write to.

From the terminal: [`blind workflows import <file>`](../blind-command/workflows-import.md) imports a Workflow the same way, without showing it first.

## Starting one

- The Run Workflow action lists your Workflows by name. Type to search, and Enter starts the highlighted one. Run Workflow is listed only while you have at least one valid Workflow, and has no shortcut until you give it one in the [keyboard shortcuts file](../configuration/keyboard-shortcuts.md).
- Starting the query with `wf` lists only Workflows, searching what follows.
- A search with no prefix finds Workflows by name too, marked Ⓦ when [`commandPalette.kindMarkers`](../configuration/settings.md#commandpalettekindmarkers) is on.

## Editing one

The Edit Workflow action lists your Workflows by name, as Run Workflow does. Type to search, and Enter opens the highlighted one's Workflow file in the app macOS opens `.jsonc` files with, as Open Settings (JSON) opens the settings file, running nothing. Without such an app, it shows the file in Finder. Escape cancels, opening nothing. Edit Workflow is listed only while you have at least one valid Workflow, and has no shortcut until you give it one in the [keyboard shortcuts file](../configuration/keyboard-shortcuts.md).

- Only valid Workflows are listed. A file blind skipped, such as one that isn't valid JSON, isn't listed: open it from the workflows folder.
- Saving the file takes effect at once, as blind watches the folder.

## Values

When a Step's text holds placeholders, such as `{id}`, the Command Palette asks for each one's value in turn, labelled with the Workflow's name and the placeholder's, before anything runs. An optional placeholder, such as `{extra?}`, says `(optional)`: Enter with nothing typed accepts it empty. A required one stays open until you type something. Escape at any of them cancels, and nothing runs.

Values are typed exactly as you give them, with no shell escaping; see [Workflow files](../configuration/workflow-files.md#placeholders).

## Where it runs

By default a Workflow opens a new Tab, the way New Tab does, in the directory [`tab.startDirectory`](../configuration/settings.md#tabstartdirectory) picks. Set [`workflow.tab`](../configuration/settings.md#workflowtab) to `current` to run it in the Current Tab instead. Then, when the Current Pane runs a program, blind asks first; Cancel runs nothing.

A running Workflow keeps acting on the Tab it started in, even after you move to another Tab or Session. Closing that Tab, the Pane a Step waits on, or that Tab's Session stops it. A Close Pane Step closing that Pane doesn't: the next Step goes on in the Pane focused after.

## Type Steps

A Type Step types its text, values filled in, into the focused Pane of the Workflow's Tab, then presses Enter. It waits first until that Pane's output has been quiet for 500 ms. In a new Tab, the first Type Step also waits for the Shell to be idle at its prompt: to have printed something, and to run no program.

## Action Steps

An Action Step runs an App Action the Command Palette lists on the Workflow's Tab and its focused Pane, as if that Tab were the Current Tab, wherever you are. These are the actions a Step can run:

- Rename Session, Set Session Root, Clear Session Root
- Rename Tab, Clear Tab Title, Hide Tab
- Split Pane Vertically, Split Pane Horizontally, Close Pane
- Next Pane, Previous Pane, Focus Pane Left, Focus Pane Right, Focus Pane Above, Focus Pane Below
- Clear Screen

Rename Tab and Rename Session never ask. Given text, they use it, values filled in. Without it, they take what they would suggest: Rename Session the folder name of the focused Pane's directory, Rename Tab the focused Pane's Program Title, as [`tab.renameSuggestion`](../configuration/settings.md#tabrenamesuggestion) picks it.

Rename Tab with no text waits until the program in the focused Pane has set a title it would suggest: by default, until Claude Code has. That's how the PR review [example](../configuration/workflow-files.md#action-steps) names its Tab `review-pr-<id>`: `claude -n` sets Claude's session name, which Claude shows as its title. Every other Action Step runs at once.

## Time limit

A wait longer than 30 seconds stops the Workflow, and a Banner names the Workflow and the number of the Step it stopped at, such as `PR review stopped at Step 2`. So does a Step waiting on a Pane whose Shell fails to start, at once: a Workflow never types into a [Failed Pane](tabs-and-panes.md#when-a-shell-fails-to-start), so it never starts its Shell again.

## Settings

- [`workflow.tab`](../configuration/settings.md#workflowtab): whether a Workflow runs in a new Tab or in the Current Tab.
