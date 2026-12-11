import type { BackgroundEffect } from './config'
import type { Build } from './ports'

// The Build of this running copy of Blind, and the version of macOS it runs on, e.g. `27.2`.
export interface Running {
  build: Build;
  os: string;
}

// The version and commit of Blind, and the version of macOS, "Don't show again" was chosen on.
export interface BlurDismissal {
  version: string;
  commit: string;
  os: string;
}

export interface BlurWarningCheck {
  backgroundEffect: BackgroundEffect;
  // Whether the pop-up has already shown since the app started.
  warnedThisLaunch: boolean;
  // What "Don't show again" was chosen on, if it ever was.
  dismissedFor: BlurDismissal | undefined;
  running: Running;
}

// What "Don't show again" records, chosen while `running`.
export function blurDismissal ({ build, os }: Running): BlurDismissal {
  return { version: build.version, commit: build.commit, os }
}

// Whether the pop-up saying blur doesn't work shows: once per launch, only while blur is wanted, and not while
// "Don't show again" holds, which it does until Blind's version or commit, or macOS's version, changes.
export function shouldWarnBlurUnavailable ({ backgroundEffect, warnedThisLaunch, dismissedFor, running }: BlurWarningCheck) {
  const current = blurDismissal(running)
  const dismissed =
    dismissedFor?.version === current.version && dismissedFor.commit === current.commit && dismissedFor.os === current.os
  return backgroundEffect === 'blur' && !warnedThisLaunch && !dismissed
}

// Why blur doesn't work: macOS no longer has the private function, or the addon calling it couldn't load.
export type BlurFailure = { type: 'functionMissing' } | { type: 'addonFailed'; message: string }

// The addon's error is cut to its first line, leaving out Node's require stack, with `homeDirectory` written as `~`.
function describeFailure (failure: BlurFailure, homeDirectory: string) {
  if (failure.type === 'functionMissing') return 'macOS has no CGSSetWindowBackgroundBlurRadius'
  const firstLine = failure.message.split('\n')[0].replaceAll(homeDirectory, '~')
  return `its native addon failed to load: ${firstLine}`
}

// A new issue on Blind's repository, filled in with what went wrong, on which Build, marking a dev run's commit, and on
// which version of macOS. The issue is public, so it shows nothing of the user's home folder.
export function blurIssueUrl ({ build, os }: Running, failure: BlurFailure, homeDirectory: string) {
  const title = `Blur no longer works on macOS ${os}`
  const commit = `${build.commit}${build.dev ? ' (dev)' : ''}`
  const body = `Blind couldn't blur its windows: ${describeFailure(failure, homeDirectory)}.\n\n- Blind: ${build.version}\n- Commit: ${commit}\n- macOS: ${os}\n`
  return `https://github.com/diogoleitao/blind/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`
}
