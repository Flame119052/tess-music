#!/usr/bin/env bash
# The installer and updater sandboxes supply their own themes. Only shorten a
# pull request when the full diff is known. Compare both sides of renames.
[[ -n "$PR_BASE" ]] && git diff --quiet --no-renames "$PR_BASE" HEAD -- . \
  ':(exclude,glob)docs/**/*.md' ':(exclude)DESIGN.md' ':(exclude)AGENTS.md' \
  ':(exclude,glob)theme/Tess/src/*.js' ':(exclude,glob)theme/Tess/src/*.css' \
  ':(exclude)theme/Tess/theme.js' ':(exclude)theme/Tess/user.css' \
  ':(exclude)theme/Tess/login.css' ':(exclude)theme/notes.json' \
  ':(exclude)tools/test-page.mjs' ':(exclude)tools/page/spotify.js' ':(exclude)tools/page/browser.mjs'
