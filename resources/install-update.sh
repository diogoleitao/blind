#!/bin/bash
# Installs an Update: the latest commit on Blind's GitHub repository, built from a throwaway clone and installed into
# /Applications with `npm run install-app`, then asks the running Blind to restart into it, which the user confirms. The
# update Tab runs it with the running Build's version and commit, and its Shell exits once it succeeds. On a failure it
# leaves /Applications/Blind.app as it was and offers to report the failure as a new issue, filled in, which the user
# reads and submits in the browser. Either way the clone is removed.
#
# Usage: install-update.sh <running version> <running commit>
#
# Written for the bash macOS ships, 3.2. The whole script is read before it runs, as `main` is called on its last line,
# since installing replaces the app this file is in.

set -u
set -o pipefail

# Blind's GitHub repository, which the Update is cloned from and a failure is reported on.
repository=https://github.com/diogoleitao/blind

# How many of the output's last lines the report keeps, at most.
reported_lines=60

# The longest URL the issue is opened with, short enough for browsers and GitHub to take whole.
longest_url=8000

# Runs the command, showing its output and keeping it in the log, and answers with the command's exit status.
step () {
  "$@" 2>&1 | tee -a "$log"
}

# Sets `encoded` to the text percent-encoded for a URL, byte by byte, leaving only unreserved characters as they are.
# Bash 3.2 reads a byte above 0x7f as a negative number, hence the mask.
encode () {
  local LC_ALL=C
  local text=$1 i character code
  encoded=''
  for ((i = 0; i < ${#text}; i++)); do
    character=${text:i:1}
    case $character in
      [a-zA-Z0-9.~_-]) encoded+=$character ;;
      *)
        printf -v code '%d' "'$character"
        printf -v character '%%%02X' $((code & 255))
        encoded+=$character
        ;;
    esac
  done
}

# The version a command reports, or `not found` without the command.
version_of () {
  if command -v "$1" > /dev/null 2>&1; then "$@" 2>&1 | head -n 1; else echo 'not found'; fi
}

# Prints a new issue's URL on Blind's repository, filled in with what failed, the commit being built, the running Build,
# the versions of macOS, node and npm, and as many of the output's newest lines as fit in the longest URL. The issue is
# public, so it shows the home folder as `~`.
#
# Usage: issue_url <what failed> <commit being built> <running version> <running commit> <output>
issue_url () {
  local failed_while=$1 building=$2 running_version=$3 running_commit=$4 output=$5
  local tilde='~'
  output=${output//"$HOME"/$tilde}
  encode "Installing an Update failed on $running_version"
  local url="$repository/issues/new?title=$encoded&body="
  encode "Installing an Update failed while $failed_while.

- Building: $building
- Running: $running_version
- Running commit: $running_commit
- macOS: $(version_of sw_vers -productVersion)
- node: $(version_of node --version)
- npm: $(version_of npm --version)

"
  url+=$encoded
  local lines=() encoded_lines=() line
  while IFS= read -r line; do lines+=("$line"); done <<< "$output"
  local total=0 kept
  for line in "${lines[@]}"; do
    encode "$line"$'\n'
    encoded_lines+=("$encoded")
    total=$((total + ${#encoded}))
  done
  # Leaves out the oldest lines until the rest fit.
  local first=0 heading fence
  encode '```'$'\n'
  fence=$encoded
  while :; do
    kept=$((${#lines[@]} - first))
    encode "The last $kept lines of its output:"$'\n\n'
    heading=$encoded
    if [ $((${#url} + ${#heading} + 2 * ${#fence} + total)) -le "$longest_url" ] || [ "$kept" -eq 0 ]; then break; fi
    total=$((total - ${#encoded_lines[first]}))
    first=$((first + 1))
  done
  url+=$heading$fence
  for ((line = first; line < ${#lines[@]}; line++)); do url+=${encoded_lines[line]}; done
  printf '%s\n' "$url$fence"
}

# Clones, builds and installs the Update in a new folder under $TMPDIR, removing it once done, then asks Blind to
# restart, or, on a failure, asks whether to report it. Answers 0 only once Blind was asked to restart, so the update
# Tab's Shell exits then, and stays otherwise to show why.
main () {
  local running_version=$1 running_commit=$2
  local temporary=${TMPDIR:-/tmp}
  local directory
  if ! directory=$(mktemp -d "${temporary%/}/blind-update.XXXXXX"); then
    echo "Couldn't make a folder under $temporary to build the Update in." >&2
    return 1
  fi
  local clone="$directory/blind"
  log="$directory/output.log"
  local failed_while='' building='main, not cloned'

  echo "Installing the latest commit on main from $repository"
  if ! step git clone --depth 1 "$repository" "$clone"; then
    failed_while='cloning Blind'
  else
    building=$(git -C "$clone" rev-parse HEAD)
    cd "$clone" || return 1
    if ! step npm ci; then
      failed_while='installing its dependencies'
    elif ! step npm run install-app; then
      failed_while='building and installing it'
    fi
    cd / || return 1
  fi

  if [ -z "$failed_while" ]; then
    rm -rf "$directory"
    if open -a /Applications/Blind.app blind://restart; then
      echo "Installed ${building:0:7}. Blind restarts once you confirm quitting."
      return 0
    fi
    echo "Installed ${building:0:7}, but Blind couldn't be asked to restart; quit it and open it again to use it." >&2
    return 1
  fi

  local output
  output=$(tail -n "$reported_lines" "$log")
  rm -rf "$directory"
  echo
  echo "Installing the Update failed while $failed_while. /Applications/Blind.app is as it was."
  printf 'Report this failure? [y/N] '
  local answer=''
  read -r answer
  case $answer in
    [yY]*) open "$(issue_url "$failed_while" "$building" "$running_version" "$running_commit" "$output")" ;;
  esac
  return 1
}

main "$@"
