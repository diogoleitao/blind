# `blind workflows import`

In the app: the Import Workflow action (see [Importing one](../features/workflows.md#importing-one)).

```sh
blind workflows import <file>
```

`blind workflows import <file>` saves a [Workflow file](../configuration/workflow-files.md) someone else wrote into the workflows folder, `~/.config/blind/workflows`, as the Command Palette's Import Workflow does, and says where it saved it. The file is saved as it is, comments included, named after its Workflow's name in snake_case: `PR review` goes in `pr_review.jsonc`.

Unlike Import Workflow, it saves the file without showing the Workflow first.

It refuses, saying why:

- a file it can't read, or one larger than 1 MB
- a file that isn't a valid Workflow file, naming what's wrong
- a file whose Workflow's name another Workflow has, ignoring case, or has no letter or digit
- a file whose snake_case file name a file in the workflows folder already has, ignoring case, naming that file

It never writes over a file. A running Blind lists the new Workflow in Run Workflow straight away.
