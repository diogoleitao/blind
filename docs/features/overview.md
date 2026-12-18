# Overview

The Overview lists every Open Session and all of its Tabs in one place, [Hidden Tabs](hidden-tabs.md) included, and shows where Claude Code is still Thinking.

## Opening it

`Cmd+O`, or the Toggle Overview action in the [Command Palette](command-palette.md), slides the Overview over the left of the window. `Cmd+O` can't be rebound: in the [keyboard shortcuts file](../configuration/keyboard-shortcuts.md), a shortcut you give `toggleOverview`, or `Cmd+O` given to another action, is rejected with a notification naming it, and that action keeps its default.

The Overview takes the side opposite the [Activity Sidebar](activity.md#activity-sidebar): the right when [`activitySidebar.side`](../configuration/settings.md#activitysidebarside) puts the Activity Sidebar on the left. Only one of the two is open at a time, so opening one closes the other.

Escape or `Cmd+O` closes it, and the keyboard goes back to the Current Pane. While it's open it keeps the keyboard, so nothing you type reaches a program by accident: Escape closes the Overview without interrupting Claude Code. Up, Down, Page Up and Page Down scroll it.

## What it lists

Each Open Session, by its name in alphabetical order, ignoring case and comparing numbers by value, so `web2` comes before `web10`. Sessions without a name come after, in number order, under the label the Command Palette and the Activity Sidebar give them, such as `Session 1 (~/some/dir)`. Closed Sessions are left out.

Under each Session, its Tabs, under the titles the Tab bar gives them, in Tab bar order, then its Hidden Tabs in italic.

A loader turns next to each Tab where Claude Code is Thinking, in any of its Panes, and clears once it finishes or waits for you. No other program shows a loader.

The Overview only lists: nothing in it can be chosen. It doesn't show [Activity](activity.md) or reorder by it. It follows every change while it's open, a renamed Session moving to its new place, and follows the [Theme](appearance.md) as the Activity Sidebar does.
