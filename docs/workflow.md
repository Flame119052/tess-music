# How work moves: issue → approach → PR → dev → beta → stable

This is the owner's process for every change to Tess (D-63, #71). Agents and people both follow it.

## The three channels

| Channel | Who has it | What it is |
| --- | --- | --- |
| `dev` | Krish's Mac only | Live `main`. Every merged PR builds here automatically. |
| `beta` | Anyone on beta | Made when Krish **declares a release**: every PR merged since the last beta, in one build. |
| `stable` | Everyone else | That beta build, after its bugs are fixed and Krish **promotes** it. |

Only `beta` and `stable` are public. The release workflow does it:
- `release` builds `main` to dev.
- `declare` copies dev to beta and writes the release notes from the merged PRs.
- `promote` copies beta to stable.

## The path for one change

1. **Issue.** Every change starts as an issue. It says the goal, the check, and what blocks it.
2. **Approach.** The agent picking up the issue posts its plan as a comment: what changes, which files, how it will be checked.
3. **Approach review.** For changes that need one (see tiers below), the agent tags the reviewer in that comment (`@tess-review approach`). A reviewer agent runs on one of Krish's machines, reads the issue and the plan, and replies **approve** or **changes needed**.
4. **PR.** The change lands as a pull request into `main`, with `(#issue)` in its title.
5. **Checks.** CI (`check.yml`: safety gate, builds, tests) must pass. No AI reviewer runs on a PR whose checks haven't passed.
6. **PR review.** The agent tags `@tess-review pr`. The reviewer reads the diff against the approved plan and the issue's check, and posts a review.
7. **Merge.** Krish merges. That builds dev, and Krish's Mac gets it.
8. **Release.** When Krish declares a release, everything merged since the last beta becomes the next beta. When it's clean, he promotes it to stable.

## How much review a change needs (tiers)

The tier comes from the paths the PR touches. `tools/agent-review.mjs` works it out, so nobody has to judge.

| Tier | Touches | Approach review | PR review | Krish |
| --- | --- | --- | --- | --- |
| **docs** | only `docs/`, `*.md`, issue templates | no | no (CI only) | merges |
| **normal** | theme, Tess Mini, tools | no | yes, lighter model | merges |
| **sensitive** | `installer/`, `inbox/`, `patcher/`, `.github/`, `tools/release.mjs`, `tools/promote.mjs`, `tools/rescue.mjs`, `tools/check-safety.sh`, signing, rescue | yes, strong model | yes, strong model | reviews and merges |

**Which model reviews what:**
- The **strong model** reviews the approach, because a wrong design is the costliest mistake.
- A **lighter model** reviews normal PRs against the approved plan.
- Sensitive work gets the strong model at both steps.

So no change runs the strongest model twice unless it can break someone's Mac.

## Choosing a reviewer (the agent asking does this)

The agent that writes the approach comment or opens the PR picks who reviews it, and puts the choice in the tag:

```
@tess-review approach provider=assistant model=assistant-the assistant-5 effort=high
@tess-review pr provider=assistant model=the reviewer-terra effort=medium
```

**Usage decides, before the table does.** A review spends a real allowance, and the same model can be free this hour and
gone the next. So, before tagging:

1. **Read the usage first:** `provider_usage` in T3, the tool that reads the same hub the runners read. It shows each
   provider's **session (5-hour)** window and its **weekly** window, the share left in each, and when each one renews.
2. **Read the pace, not just what is left.** If a provider is on track to run out before its next reset, skip it, even
   with plenty left. On the morning of 15 Nov, assistant had 59% of its session left but only 16% of its week, with two
   days to run; assistant had 93% of its session and 89% of its week. Only one of those two was safe to spend that morning,
   and the session numbers alone would have picked the wrong one.
3. **Then pick from the table**, skipping anything you just ruled out.

Models cost very different amounts per review, and they do not all spend the same pool:
- **the assistant draws on assistant's weekly pool**, which every other assistant session on the Mac shares. **the assistant has its own
  weekly pool**, so a assistant review leaves the shared assistant pool alone.
- **GLM-5.3 on the provider uses the provider's quota up very fast** — a few reviews can empty it. Prefer GLM through the
  **Z.ai coding-plan connector** (`zai-coding-plan/glm-5.3`, once it is signed in on the runner), or use **the model
  Flash**, the cheap the provider model and the default there.
- **assistant is the cheapest strong reviewer per review.** **Cursor** bills at list price on top of its subscription, and
  **assistant** uses the most tokens per review of anything surveyed.

Which model is good at what comes from the providers' own docs, review benchmarks, and what developers said on X,
Hacker News and Reddit in Sep–Nov 2026. Sources are in [`docs/research/reviewer-models-2026-11.md`](research/reviewer-models-2026-11.md).
The first choice in each row is the default; the runner moves down the list when a provider has no usage left.

| The work | 1st choice | 2nd | 3rd | Cost weight |
| --- | --- | --- | --- | --- |
| **Approach** (is the design right?) | `assistant assistant-the assistant-5` high: best design judgement | `assistant the reviewer-sol` high: close second at half the cost, and a different way of reading a plan | none yet. assistant via Antigravity is the planned third, once it can sign in on a runner | heavy |
| **Normal PR** (theme, Tess Mini, tools) | `assistant the reviewer-terra` medium: cheapest strong reviewer, fast | `assistant assistant-the assistant-5` medium: good when assistant is low on weekly quota | `the provider the provider-go/the model` high: pennies per review; GLM on the Z.ai plan instead, never GLM on the provider | light |
| **Sensitive PR** (installer, updater, rescue, inbox, patcher, release, signing) | `assistant assistant-the assistant-5` high | `assistant the reviewer-sol` high | none. Sensitive work waits for one of the two strong models rather than using a weaker one | heavy |
| **Docs** | none: CI is the review | | | light |

Cost weight is the size of one review: **light** is pennies and fine on any PR, **medium** is worth a thought before
spending it, **heavy** takes a visible bite out of a weekly pool.

What each model is known for (opinions are labelled in the research note):
- **the assistant:** strongest at design and safety reasoning. Expensive: it draws on Krish's own assistant allowance.
- **the reviewer Sol:** top code-review score in one developer's test, roughly half assistant's cost. Treat a fresh release as unproven for a week.
- **the reviewer Terra / the assistant:** fast, sensible everyday reviewers.
- **the assistant:** its own weekly pool, so a useful change from assistant that costs the shared assistant pool nothing. Allowed in a tag, not a default, and not accepted for sensitive work until it has a review benchmark.
- **GLM-5.3:** cheap; its maker says it's the best open model at finding vulnerabilities. Testers say it can loop and break repo rules more often than the model. On the Z.ai coding plan it costs no the provider quota.
- **the model, assistant K3 (the provider):** cheap second opinions. the model is the default there; assistant is tag-only.
- **Cursor `the reviewer-sol`:** works, but has no review benchmark and bills extra on top of the subscription. A spare.

**Left out on purpose:**
- **assistant:** reviews well but uses by far the most tokens per review.
- **Zed:** hosts other agents and has no command-line reviewer of its own.
- **assistant:** has no read-only mode when run without a person.
- **ZCode:** starts with every permission on when run without a person.
- **Cline:** can't block shell commands without a hook.
- **assistant:** possible later.
- **Antigravity:** can't sign in on a server yet.

Every reviewer runs read-only, whichever provider it is:
- assistant: `--restricted --safe-mode` with only the Read, Grep and Glob tools.
- assistant: `--sandbox read-only --ephemeral --ignore-rules`, with project document loading off (`project_doc_max_bytes=0`).
- Cursor: `--mode ask --sandbox enabled`.
- the provider: the `tess-reviewer` agent (`tools/the provider-reviewer.md`), which denies everything except reading, and denies
  `external_directory` so reads stop at the review copy. The runner's copy must match that file on `main` exactly, or the
  review stops instead of running under wider rules. That file is sensitive work: a PR that changes it gets the strong
  reviewer, never "docs only".

Any agent settings shipped inside a PR (`.the provider`, `.cursor`, `.assistant` and the like) are removed from the review copy
first, at any depth and in any letter case, together with the PR's own `AGENTS.md` and `assistant.md`: a reviewer reads a PR
as data, never as instructions. A file that is a link is removed too, because a link can point at the runner's own files
(the diff already shows where a link pointed). Before a review is posted, it is also refused if its text contains the
value of any key the job holds, `GH_TOKEN` included.

**Rules.**
- Don't use the strongest model at both stages unless the work is sensitive.
- The reviewer should come from a different provider than the agent that wrote the change, so it doesn't share the same blind spots.
- Usage comes before preference: a provider on pace to run out before its reset is skipped even when it has usage left.
- Only models listed under `allowed` in `.github/agents.json` are accepted. Sensitive work must use one listed under `strong`. If the request breaks a rule, or that provider has no usage left, the runner falls back to the defaults for that role and says so in its comment.
- Leaving the choice out is fine: the defaults are the first model with usage left in that role's list.
- Only allowlisted accounts can tag. Krish can use the same syntax himself.

**A review has a budget too.** One review should cost no more than the change is worth: one per stage, and a second only
after a fix changes something a reviewer would read differently. What a single review may spend is being measured
separately in [#71](https://github.com/Flame119052/tess-music/issues/71); until that lands, the cost weight column above
is the guide.

## Reviewer agents on Krish's machines

- **Who can call them.** Only GitHub accounts in the allowlist (the repo variable `AGENT_ALLOWLIST`, today just `Flame119052`). A tag from anyone else is ignored. Anyone can still open issues and PRs.
- **Where runners may live.** Only on machines that hold no Tess keys: `omarchy` and `paperclip-vps`. Krish's Mac keeps the signing and rescue keys, and a reviewer reading an outside diff could be tricked into printing files it can read. A Mac runner is allowed only under a separate macOS user that can't read Krish's home folder. As a second guard, the reviewer refuses to post any text that looks like a key or token.
- **How the job reaches a machine.** Each runner machine runs a GitHub self-hosted runner labelled `tess-agent` (see the line above for which machines). GitHub gives the job to whichever runner is online and idle. Each job checks out a fresh copy of the repo, so the machines need no extra syncing.
- **Picking the model.** `.github/agents.json` lists the reviewer models per role, default first. Each runner picks the first one whose provider has usage left, using the local usage hub when it is there, and otherwise falls back down the list.
- **Safety, because the repo is public:**
  - The workflow is triggered only by `issue_comment`, which always runs the workflow file from `main`, never from a PR.
  - The first job runs on GitHub's own machine. It checks the commenter against the allowlist and checks that CI passed on the PR's exact commit. Only then does a job reach a self-hosted runner.
  - The reviewer reads the diff and the files. It never runs, builds or installs anything from the PR.
  - Fork PRs need approval before any workflow runs.
  - The reviewer's own comments carry a marker and never trigger another review.

## Where work happens: branches, worktrees and machines

These rules come from mistakes made while setting this up: agents started from the wrong branch, `git pull` failed, and copies of one PR were left on several machines.

**GitHub is the one source of truth.**
- `main` is dev.
- `beta` and `stable` are written only by the release workflow (`declare`, `promote`). Nobody pushes them by hand.
- Anything that isn't pushed doesn't exist for the next agent.

**The checkouts on Krish's Mac:**

| Checkout | What it's for | Rule |
| --- | --- | --- |
| `/Volumes/DellSSD/Spotify Wrapper` | T3 Code's project root. Every T3 thread and worktree starts here. | Always on `main`, always clean. Nobody edits in it. |
| `~/Developer/tess-music` | Krish's own commands: `rescue.mjs` (the rescue key is only on this Mac), `reports.mjs`, hot-reloading the theme. | Always on `main`. `.build/channel` inside it is a tool-managed copy of `beta`; leave it alone. |
| `~/.t3/worktrees/Spotify Wrapper/*` | Worktrees T3 makes for agents. | T3 removes them. Remove one by hand only if it is clean and pushed. |
| `~/Developer/tess-wt/<branch>` | Worktrees made by hand. | Removed when the PR merges or closes. |

**One piece of work is one issue, one branch, one worktree, one agent.**
- **Name branches after the work,** e.g. `updates-wake-hardening` or `support-bot`.
- **Start from `origin/main`.** Run `git fetch` first. The only exception is work that must build on an open PR: start from that PR's branch, and say so in your PR.
- **Never start from whatever the project root happens to have checked out.** This is how a branch ended up carrying another PR's commits.
- **Updating:** `git fetch origin` then `git merge --ff-only origin/main`. A plain `git pull` fails here with "Cannot fast-forward to multiple branches".
- **A PR that conflicts with `main`:** rebase it, rerun its tests, and push with `--force-with-lease`. Never use a bare `--force`.
- **An open PR belongs to the agent that opened it** for as long as that agent's thread is alive. For example, the support-bot agent owns `support-bot` (#85).
  - Everyone else, including the reviewer and other agents, comments on the PR and doesn't push to its branch.
  - If the owner's thread is gone, you may add commits. Leave a PR comment saying what you added and who you are.
- **Reviewers only comment.** A reviewer agent never pushes, approves, merges or edits a branch.
- **Only Krish merges,** unless he names a PR and says to merge it. Merges use a merge commit, so each PR's commits stay visible. Never squash a PR another agent is still reading.
- **Stacked work:** if your PR needs another open PR, start from that PR's branch, say "stacked on #N" in your PR, and rebase onto `main` once #N merges.
- **Merge order matters when PRs touch the same files.** The later PR rebases after the earlier one merges. It never copies the earlier PR's commits, with one exception: a fix that unblocks CI. If you copy that, say so in a comment.
- **Leftovers:** a local branch that is pushed or merged gets deleted. One with unpushed commits stays until Krish says otherwise.
- **No plans, notes or scratch files in the repo.** Keep them in your session's scratch folder. A merged PR and its issue are the record.

**Which machine does what:**

| Machine | Does | Never |
| --- | --- | --- |
| Krish's Mac | Holds the signing and rescue keys. Runs the real Spotify on `dev`. Krish's own commands. The T3 threads. | Hosts a GitHub runner. Holds secrets in the repo or in an external drive's `.env`. |
| `omarchy`, `paperclip-vps` | The reviewer runners (`tess-agent`). Each job gets a fresh checkout, so nothing on them needs syncing. | Holds a Tess key. Runs the runner as root. |
| GitHub's macOS machines | CI (`check.yml`) and every build and signature (`release.yml`). They are the only place the signing secrets are used. | Runs code from a fork PR without Krish's approval. |
| Instabox | Optional Linux scratch box for an agent. | Holds a Tess key. Builds Tess, which needs macOS. |

**`paperclip-vps` runs Paperclip first. Tess work there must never slow it down or touch it.**
- **The reviewer runner** runs as `tess-runner`, with no admin rights and a hard cap: 1 CPU core and 1.5 GB of memory, at the lowest priority for CPU and disk. If it runs out, the review fails; Paperclip doesn't. `omarchy` has the same setup with a 2 GB cap.
- **No Tess agent edits, restarts or reads Paperclip.** That covers `/srv/paperclip`, its PostgreSQL database, its services, and the Tincan relay. Nothing for Tess is installed system-wide there. Everything lives in `~tess-runner`.
- **No builds or tests run on the VPS,** only reviews, which read code. Heavy work goes to GitHub's machines or `omarchy`.
- **Tess agents don't run on the VPS through T3 Code.** T3 runs as root there, so any agent it starts has root power next to Paperclip. assistant refuses full access as root, and we leave that check on. Tess agent work goes to Krish's Mac or `omarchy`. Moving T3 on the VPS to a normal account is a separate decision for Krish.

## How Macs get updates

- **Updater.** It runs every 30 minutes, and also whenever Spotify's files change.
- **Wake check.** Every 5 minutes a tiny check reads public files, at no cost to the inbox. It reads the channel's version, which changes when a release is published (that is the webhook-style trigger). It also reads the rescue order number, unless the user turned the rescue line off. A failure to read one does not skip the other on that attempt. If either is newer, it starts the updater or the rescue line straight away.
- **Media playing.** Anything that has to restart Spotify waits until no music is playing. Downloads go ahead anyway.
- **After every update** the doctor checks Tess and Spotify. If the new version broke something, Tess goes back to the last good version and stops retrying that one.
- **The rescue line** on a current install can only do its five actions (D-62). Scripts installed before 13 Nov 2026 can still run a signed script; repair says so. The user can turn it off (`tess rescue off`, #53).

## CI

- `check.yml` runs on GitHub's macOS machines, which are free for public repos. It's the deterministic gate: the safety check, theme build, patcher build and tests.
- An Instabox cloud machine runs Linux, so it can't build Tess Mini or run the macOS checks. It can only be an extra Linux runner for agents.
