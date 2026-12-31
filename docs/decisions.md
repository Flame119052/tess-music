# Decision log

Every decision that shapes Tess: what was decided, who decided, why, and what it costs. Newest at the bottom of each
section. "Owner" = Krish's call; "Agent" = made by the AI agent working on his behalf (he can overrule any of these).
Add an entry whenever a decision is taken; never rewrite an old one; if it's reversed, add a new entry that says so.

Format: **D-NN · date · who** — decision. *Why.* Trade-off / revisit when.

## Product

- **D-01 · Nov 2026 · Owner** — Restyle the real Spotify desktop app rather than build a new client.
  *Everything Spotify has (library, downloads, lossless, lyrics, Canvas, Jam, DJ) keeps working; no API limits.*
  Trade-off: depends on Spotify's internals, which change with each Spotify update.
- **D-02 · Nov 2026 · Owner** — The design target is Apple Music's feel, including Liquid Glass.
  *That is the experience he wants on his Mac.* Outside design guides yield to this brief (see DESIGN.md).
- **D-03 · 13 Nov 2026 · Owner** — Windows version paused until the Mac work and performance are done; when it comes,
  it lives in this repo with one install address for both systems (#34).
- **D-04 · 13 Nov 2026 · Agent (delegated)** — Dial picking (#13): a play counts wherever it starts; "shown" means the
  selected item and its two neighbours; a play elsewhere makes the next Home visit pick a fresh ring.
  *Each fixes a documented weakness behind "what's playing isn't shown, picks feel off".* Owner asked for every open
  item to be finished; any of the three can be reversed.
- **D-285 · 29 Dec 2026 · Agent** — The song and artist names in Tess's bar and full screen open their pages, and
  right-click on the bar's song asks Spotify's hidden bar for its own song menu, with Tess's small menu if none
  opens. *Spotify has both and Tess had dropped them.* Only the words already shown are links; further artists of a
  song are not added. (#391)

## Architecture

- **D-161 · 25 Dec 2026 · Agent** — The Spotify loader races the update mirror against its existing file
  downloads after checking the GitHub channel manifest (#248). The mirror has a 750 ms timeout.
  *Why.* A slow or missing mirror adds no network wait to a working GitHub or CDN download. A verified
  theme already in the cache needs no new file downloads.

- **D-10 · Nov 2026 · Owner** — One repository (`Flame119052/tess-music`) for theme, patcher, installer, Tess Mini,
  companion and tools; `Flame119052/tess-releases` stays as a read-only mirror. *0.1.x installs read the mirror;
  archiving it would strand them.* Never archive it.
- **D-11 · Nov 2026 · Agent** — Fork Spicetify CLI 2.46.4 as `tess-patcher` (config in `~/.config/tess-patcher`).
  *Never collides with a user's own Spicetify; Tess controls its own releases.* Trade-off: must be rebased when a
  Spotify update breaks it. Licence stays LGPL-2.1.
- **D-12 · Nov 2026 · Agent** — Every update is signed (Ed25519) and checked on the Mac before use; the loader keeps
  the last good theme and falls back if a new one fails to start. *A bad or tampered release can't take Spotify down.*
- **D-13 · 12–13 Nov 2026 · Owner** — Every part (theme, loader, patcher, Tess Mini, the updater itself) updates for
  life with no commands; anyone on any version who runs the install line once is upgraded in place with no
  duplicate helpers. *He never wants users to run a command again.*
- **D-14 · 13 Nov 2026 · Owner** — Health reports go to a private inbox (Cloudflare Worker) rather than public GitHub
  issues or local-only logs. *He wants to see problems without users having to report them; nobody may hijack it.*
  Agent design choices inside it: no read endpoint at all, anonymous install id, redaction, `tess reports off`.
- **D-15 · 13 Nov 2026 · Owner** — The inbox lives at `tess-music-player.janus.ing`, not the workers.dev address.
  *The workers.dev address contained part of his email; the Paperclip workers share that subdomain so it couldn't be
  renamed.* Cloudflare Access bypass for that one host only.
- **D-16 · 13 Nov 2026 · Owner** — Nothing on Cloudflare may cost money. Agent: hard caps (per-IP limiter, 30/h/IP,
  60/day/install, 2,000/day total, 24 KB, 30 days) so a flood is refused, never billed. Open: confirm the Workers plan
  is Free.
- **D-17 · 13 Nov 2026 · Owner** — A remote fix path that works even when updates are broken. Agent design: a separate
  rescue agent that updates never replace, a second key kept offline (not in GitHub/CI), serial + expiry + per-Mac
  targeting. *A stolen GitHub account or CI secret can't issue a rescue.* Trade-off: the rescue key is a master key
  to every Tess Mac; disclosure and an off switch are tracked in #53; key backup in #55.
- **D-18 · 13 Nov 2026 · Agent** — Installer scripts use only what every Mac has (`sh`, `zsh`, `curl`, `awk`, `ditto`).
  *`python3` on a Mac without developer tools only opens an install prompt; it silently broke a user's failure report.*
- **D-19 · 13 Nov 2026 · Agent** — Spotify's interface folder is never deleted and refilled; it's only replaced by
  swapping in a complete, checked copy, with a CI gate (`tools/check-safety.sh`) that blocks any release breaking this.
  *Delete-then-copy blanked a user's Spotify when macOS blocked the copy.* (#36)
- **D-20 · 13 Nov 2026 · Agent** — Sign every binary with one self-signed "Tess Music" identity (no Apple Developer
  ID). *macOS ties App Management and background-item approvals to the signing identity; ad-hoc signatures made users
  approve again after every update. $0.* Trade-off: Gatekeeper doesn't trust it (irrelevant for curl-installed files);
  an Apple Developer ID would also allow notarization later. (#28)
- **D-21 · 13 Nov 2026 · Agent** — When macOS blocks the patcher: check first (`can-write`), leave Spotify untouched,
  ask once with "Open Settings", never retry on a timer; re-apply only on a new Spotify version, a new patcher, or the
  user asking. *The old helper retried every few minutes and half-patched Spotify.* (#28)
- **D-22 · 13 Nov 2026 · Owner** — For DMG-installed Spotify copies: detect `com.apple.quarantine` upfront in
  `installer/tess-install.sh` before changing anything and tell the user to reinstall with Spotify's official
  installer (`Install Spotify.app`), rather than silently stripping quarantine flags or ad-hoc re-signing `Spotify.app`.
  (#51)
- **D-23 · 13 Nov 2026 · Owner** — Store raw signing keys on the internal APFS volume (`~/.config/tess-signing/`,
  `chmod 600`) rather than inside a `noowners` external drive `.env`; back them up via an AES-256 encrypted `.dmg`
  across separate network, external, and cloud storage with the passphrase in Apple Passwords / iCloud Keychain; leave
  the owner's FIDO-only YubiKey untouched; document public env/secret rules in `.env.example` + `docs/secrets-and-env.md`
  and keep machine-specific paths in gitignored `.local/`. (#55)

- **D-58 · 13 Nov 2026 · Owner** — Rescue orders start within a minute: a separate `music.tess.wake` agent asks
  `GET /v1/wake` every 60 s and starts the signed rescue line when the serial is newer than the last order run. The
  serial lives in D1 (strongly consistent) with KV as a fallback; the 6-hour `music.tess.rescue` check stays as the
  fallback, so a broken wake helper or inbox cannot stop rescue. The request carries no install id, and the helper can
  only start the rescue agent; the order still needs the offline key's signature. *The owner asked for a check-in to
  run when it is sent, not up to six hours later. True push would need a new service and an always-on connection on
  every Mac; one small request a minute is the simpler trade-off.* Revisit at a much larger user base (the Worker free
  tier allows ~100k requests/day).
- **D-59 · 13 Nov 2026 · Agent (owner asked to fix review findings)** — The wake check runs every five minutes, not every
  minute (reverses the 60 s in D-58). *Once a minute is 1,440 inbox requests a Mac a day; the free plan's 100,000 a day
  would run out at ~69 Macs and then block health reports too. Five minutes leaves room for ~340 Macs.* An order now
  starts within about five minutes. `tools/rescue.mjs` takes the next serial from GitHub's live API and the inbox's
  wake number, not the ~5-minute-cached raw address, so two orders sent close together never share a serial. (#68)
- **D-60 · 13 Nov 2026 · Owner** — Ship only the wake helper to users: a stable release that changes just the updater
  (0.2.14 + the wake additions, nothing removed) and adds the `wake` part; the theme, patcher, doctor and Tess Mini
  stay exactly as on stable. The rest of dev (0.2.23–0.2.28) is not promoted. (#68)
- **D-61 · 13 Nov 2026 · Owner** — Reverses D-60, which was a misreading and never shipped. The wake helper is for **one
  Mac only** (the user it was asked for), never for every Tess user: no stable or beta release carries the `wake` part,
  and it reaches that Mac only through its targeted rescue order. *The owner does not want quick remote control on
  every user's Mac.* Before any promote of dev, the `wake` part must come out of the parts list (or become per-Mac
  opt-in), or promoting would hand it to everyone. (#68)
- **D-62 · 13 Nov 2026 · Owner** — The rescue line is limited to Tess and Spotify, so it can be trusted on everyone's Mac: an
  order names one of five fixed actions (`check`, `update`, `repair`, `restore-spotify`, `uninstall`) built into
  `rescue.sh`, and can't carry a script or command. The wake helper and every script-running tool are out of `main`
  and out of every release (D-61 made permanent). Rescue lines installed earlier (the owner's Mac and one other)
  keep the old script format; that's the owner's decision for those two Macs only, tracked privately. *"No user
  should get scripts giving me control over their Mac."* Trade-off: a problem none of the five actions can fix now
  needs a normal signed release instead of a one-off script. (#69)
- **D-63 · 13 Nov 2026 · Owner** — Work moves issue → approach comment → PR → `dev` → `beta` → `stable`
  (docs/workflow.md). Dev is live `main`, for the owner's Mac only. Krish *declaring a release* makes beta from every PR
  merged since the last beta. Promoting copies beta to stable.
  - Reviewer agents run on self-hosted runners labelled `tess-agent`: the Instabox box `tess-reviewer` first, and any
    `tess-backup` runner (the owner's VPS or omarchy, whichever is idle) when the box does not answer (D-65). They are
    started only by allowlisted GitHub accounts tagging `@tess-review`, and only after CI passes. *(This bullet is
    superseded by D-66: reviews are standard GitHub-hosted jobs now.)*
  - The review a change gets depends on which paths it touches. Docs changes get CI only. Normal changes get a lighter
    PR review. Sensitive changes get the strong model on both the approach and the PR.
  - The 5-minute wake check returns for everyone, because a rescue order can now only press D-62's five buttons. It
    reads public raw files (no inbox cost) and starts the updater when a release is published, or the rescue line when
    an order is. The updater itself runs every 30 minutes, restarts Spotify only when no music is playing, runs the
    doctor after each update, and rolls back on failure.
  - Supersedes D-32 (PRs are now the norm) and the "wake out of every release" part of D-61/D-62. (#71)
- **D-65 · 14 Nov 2026 · Owner** — A dedicated Instabox box (`tess-reviewer`) is the default reviewer machine, with the
  VPS (`paperclip-vps`) and `omarchy` as equal fallbacks, whichever the `tess-backup` label finds idle; neither comes
  first. A review wakes the box through its public `/ready` page and takes it only when its runner answers that it is
  active and idle; otherwise the job goes to a backup by label.
  *A review needs no macOS and no keys, so a box that exists only for reviews leaves the owner's Mac and Paperclip
  untouched, and costs nothing while it is paused.* Trade-off: it is a third-party host. It holds the reviewer's assistant
  login token, its GitHub runner credentials, and, during a job, that job's `GITHUB_TOKEN` (issues/PR comment write).
  It is made with `--no-vault` and holds no Tess signing or rescue keys. Its runner runs as an unprivileged user, and it
  reads outside code read-only. Trade-off: `/ready` is public, so anyone can keep waking the box instead of letting it
  pause, which spends free-plan time, and anyone can see when a review is running. Neither stops a review: the box is
  only asked, and the job falls back to a backup. Amends D-63's "reviewer agents run on the owner's machines".
  (#71)
- **D-66 · 15 Nov 2026 · Owner** — Reviews run on **GitHub's own hosted machines**, not on self-hosted runners. Every
  `@tess-review` is a standard GitHub Actions job on `ubuntu-latest`: a fresh virtual machine for that review, deleted
  when the job ends, free and unlimited for this public repository. There is no self-hosted runner, no T3, no Tailscale
  and no Instabox box to wake (D-65 is superseded). The job installs only the chosen reviewer's CLI, at a pinned
  version, and holds only that provider's key, from repository secrets the owner adds; fork PRs never reach it.
  bubblewrap stays: the job lifts Ubuntu 24.04's AppArmor limit on unprivileged user namespaces for that one
  disposable machine, and a job that cannot start the sandbox stops instead of running a reviewer bare.
  *Why:* the review reads outside code, so the safest place for it is a machine that exists only for that review. It
  holds no Tess key, cannot reach Paperclip or the owner's Mac, leaves no runner to patch or keep online, and costs
  nothing on a paused third-party box. Trade-off: the provider keys move from a machine's `.env` to repository
  secrets, and one of them is a key that bills an API rather than the ChatGPT plan (assistant's docs forbid the
  ChatGPT-account path on a public repository). This also retires the runner network filter, and makes #94 and #95
  moot. (#71)
- **D-67 · 15 Nov 2026 · Agent** — A review only reads a branch of this repository, and every verdict names the commit it
  read. The gate asks which repository the PR head lives in and refuses a fork head even when an allowlisted maintainer
  tagged it and CI is green, failing closed on a deleted or unknown head repository; the review repeats that check before
  it fetches anything. The head is then checked one last time immediately before posting, so a push during a long review
  costs a re-tag instead of attaching an approval to code nobody read, and the comment carries `Reviewed: <sha>`. The
  gate's rules moved from inline YAML into `tools/agent-gate.sh`, because a rule worth having is a rule worth a test.
  *Why:* the review job holds a provider key, and the fork author writes both the diff and the snapshot the reviewer
  reads. (#98)
- **D-68 · 15 Nov 2026 · Agent** — The reviewer's key is contained by what the model can *do*, and by what can leave the
  job, not by a network allowlist. Each CLI is given read-only tools only (assistant Read/Grep/Glob, assistant's read-only
  sandbox, the provider's deny-everything-but-read agent), so no tool exists that could send the key to an endpoint of a
  diff's choosing; the job holds one provider's key and no other. What *can* leave is text: a review whose body contains
  a held key is never posted, and the check now matches the key split over lines, base64'd, hex'd and percent-encoded,
  not just as written. A failed reviewer's raw output no longer reaches the log at all — one redacted, length-capped line
  of its stderr does, and its stdout (the review text, which a diff can dictate) never does.
  *Why not an authenticated proxy inside the job:* it only works if each CLI can be pointed at a local base URL, and the
  endpoint list per provider cannot be checked from here; a wrong guess would silently stop every review of that provider,
  and a blocking egress allowlist has the same failure. That stays the recommended next step if a reviewer is ever given a
  tool that can fetch a URL. *Amended by D-69 for assistant and assistant, whose endpoint is a single public host, so there is
  nothing to guess.* (#98)
- **D-69 · 15 Nov 2026 · Agent** — For **assistant and assistant, the key never enters the sandbox**. `tools/review-proxy.mjs`
  runs as its own process, holds the real key, and listens on loopback; the CLI is pointed at it with a **per-review
  token**: assistant through the documented gateway variables (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`), assistant through
  `-c` provider overrides (`base_url`, `env_key`, `wire_api`). The proxy adds the provider's own `Authorization` header to
  the request it forwards, and refuses any call that does not carry this job's token, so finding the port buys nothing.
  Neither sandbox holds `CLAUDE_CODE_OAUTH_TOKEN` or `CODEX_API_KEY` under any name, which matters because assistant's
  read-only sandbox still lets a shell run and a shell can print `env` — the one place in a review where a credential was
  reachable by the very diff being read. If the proxy cannot start, the review stops: it never falls back to the key in
  the sandbox. *Not covered:* the provider keeps its own key, because a review spends one connector's allowance at that
  connector's endpoint and a wrong base URL would stop every the provider review; its agent file denies every read outside
  the copy (absolute paths included, so `/proc` is out), so no tool it is given can read the key. The token the proxied
  sandboxes hold can still be printed, but it dies with the job, opens nothing, and the posted-text guard still refuses
  any comment containing a held key. An egress allowlist is still not part of this: the machine holds no other secret,
  and one wrong rule would stop every review. Verified with a fake upstream (`tools/test-agent-review.mjs`): the allowed
  call is forwarded with the key added, and a call with no token, another token, or a path outside the provider never
  reaches the upstream. No live provider call has been made from here, so the first review of each proxied provider is
  the live check. (#98)
  *Amended 15 Nov 2026, after review:* the proxy was forwarding **whatever method and route it was given**, so the token
  was a way to use everything the key can reach — a reproduced `DELETE /v1/files/file-123` arrived upstream with the real
  key. It now forwards **one exact request per provider and refuses the rest with a 403**, before anything is forwarded:
  `POST /v1/messages` (query limited to `beta`) for assistant.325, and `POST /v1/responses` for assistant.0.
  Those are not guesses: both pinned CLIs were run against a local upstream that logged every method and path, assistant in
  the review's own print mode (`--restricted --safe-mode --tools Read,Grep,Glob`, streamed and non-streamed, one tool
  turn) and assistant with the review's `-c` overrides. Nothing else was seen, so nothing else is allowed — including
  `count_tokens`, which the pinned assistant build has code for but never called here, and which is one line to add if a
  real review ever asks for it. The route match refuses other methods, other paths, `.`/`..` segments, `//`, a backslash,
  any percent-escape (so `%2f`, `%2e%2e` and `%5c` cannot hide), a fragment, a query key the CLI does not send, an
  absolute-form request line that names its own host, and `CONNECT`/`Upgrade`. The upstream host is the one the proxy was
  started with, never one from the request or its headers; every incoming `authorization`, `x-api-key` and
  `proxy-authorization` is dropped before the real key is added; and a body over 10 MB is refused rather than buffered.
  Both pinned CLIs were then run end to end through the real proxy: each completed a turn, and the only thing the
  upstream saw was its one inference route. (#98)
- **D-70 · 15 Nov 2026 · Agent** — When `node tools/agent-review.mjs pick` finds no reviewer with room, post a marker
  comment (`<!-- tess-review-bot -->`) listing each skipped candidate, its reason, the earliest blocking window reset in
  UTC plus a relative time, and asking to tag again after that time; then keep the `review` job failing (`exit 1`).
  *Why:* GitHub Actions workflow jobs have no `neutral` conclusion (that only exists in the Checks API), and `skipped`
  is only possible if `pick` lives in an earlier job (which would either give `gate` write permissions or spin up a
  third VM and still leave the workflow run green when no review occurred). Staying failed inside `review` after posting
  the PR comment leaves PR CI (`check.yml`) unaffected, keeps `gate` read-only, and honestly shows in Actions that the
  review did not complete. *Narrowed by D-72: the job no longer looks for a reviewer with room, so this comment is what
  a tag gets when the model it named has no room.*
- **D-71 · 15 Nov 2026 · Owner** — Every reviewer runs on one of Krish's subscription plans and never on a pay-per-use API
  key. The allowed list is assistant's plan, the ChatGPT plan (assistant), the the provider plan and the Z.ai coding plan; a model
  reached only by an API key is not on it, a tag naming one is refused, and `CODEX_API_KEY`/`CURSOR_API_KEY` are gone.
  *Why:* a review should spend quota Krish has already paid for, not bill per token, and a key is a worse thing to keep
  on a runner than a plan login. Trade-off: the plans are finite, so usage decides when a review can happen.
- **D-72 · 15 Nov 2026 · Owner** — The agent that tags the review chooses the reviewer, and the job only checks and runs
  that choice. It weighs usage left in the 5-hour and weekly windows, pace, time to reset, `caps.per_review_pct`, the
  `reserve` block, the `strong` list for a sensitive tier, and a different provider from the PR's `Made by:` line, then
  names the model in the tag with a line saying why. The job refuses a choice that breaks a hard rule — not on the
  plans-only list, not `strong` for a sensitive tier, the author's own provider, a used-up window, a reserve, a missing
  or expiring assistant login — with a marker comment naming the reason and, for usage, the reset time, and then stops.
  **No silent fallback**, and a tag with no model is refused too.
  *Why:* the agent knows what the change is worth and has the usage in front of it; a job that re-ranks models quietly
  produced reviews nobody chose, and the earlier "try the next one" design hid a refused model inside a verdict.
  Trade-off: a refusal costs a re-tag, which is cheaper than a review by the wrong model.
- **D-73 · 15 Nov 2026 · Agent** — assistant reviews on the ChatGPT plan, not the assistant API: the CI login lives in
  `CODEX_AUTH_JSON` (a dedicated `assistant login` in its own `CODEX_HOME`, `tools/assistant-ci-login.mjs`), and the proxy
  forwards it to `POST https://chatgpt.com/backend-api/assistant/responses`, adding `authorization` and `chatgpt-account-id`
  with `originator: codex_cli_rs`. Verified by pointing a real `assistant exec` at a local proxy that logged the request and
  forwarded it: the plan backend answered it as a plan request, not a 401 or 404. The token never enters the sandbox, and
  the proxy's config (holding it) is written to `RUNNER_TEMP` at 0600. Because a refresh rotates the refresh token and a
  disposable runner cannot persist the rotated file (the vendor's own guidance is to persist it between runs), a review
  refuses to start inside the last 12 hours of the token and the secret is renewed by hand. *Why:* the plan is the only
  assistant access that is not billed per token, and the vendor's "do not use this on public repositories" caution is about a
  login reaching fork-authored code, which this gate already refuses. Trade-off: an honest recurring human step, about
  every nine days, instead of a key that never expires.
- **D-74 · 15 Nov 2026 · Agent** — Antigravity (`agy`, 1.5.3) is not a reviewer. It runs on Krish's Mac and lists its
  models, but it keeps its account token in the OS keyring (`keyringAuth`, "secret not found in keyring") and has no login
  subcommand or headless credential file for that account, so a GitHub Linux VM cannot sign in on the plan. *Why:* a
  reviewer that cannot authenticate on the runner is worse than one that is honestly absent, and storing a keyring dump
  as a secret would be a worse credential than the plan login it replaces. Revisit if it grows a credential-file login.
- **D-75 · 15 Nov 2026 · Agent** — Authorship is attested by the tag, not read from the pull request. The tag carries
  `author=<provider>` (`assistant`, `assistant`, `the provider`, `antigravity`, or `none` for a person), written by the one allowlisted
  account allowed to tag; a review is refused when that field is missing, unknown, the reviewer's own provider, or
  contradicted by the PR's `Made by` line. The parser reads both shapes the repo really writes — `Made by: …` on one line
  and the template's `## Made by` heading — and prose can only ever add a refusal. *Why:* the earlier rule read the
  `Made by` line out of the PR body, which its own author can edit, delete, or point at a different provider; it also
  missed this repository's own `## Made by` format, so an the provider review of a the model change was allowed. *Trade-off:*
  a tag now carries one more field, and the tagging agent has to state something the job cannot verify by itself.
  *Guard, not permission:* no wording anywhere can make a review run that a rule would refuse.
- **D-76 · 14 Nov 2026 · Agent (owner set the requirements)** — Support is **one Hermes bot on Krish's server**, which
  people message. It replaces both earlier directions in #70 — Instinct/tincan/assistant Bot, then a Telegram bot, then a
  Hermes profile installed on each person's own Mac. Nothing of the first two was built; the third is what this reverses.
  (#70)
  - **Why a server, not the person's Mac.** Two of Krish's requirements can't both hold with a local bot: every report
    has to be *filed with its P0–P3 and area labels*, which needs a token with triage rights, and a token inside an
    install line can be pulled out of it; and *he* has to control the allowlist, which needs one list. He named the
    answer: *"otherwise run the bot on a server and have the person paste only `tess report` output."*
  - **It is still a Hermes bot** — a profile (`tess-support`) with its own persona, skill and model, started by
    `support/setup.sh`. Hermes has no public chat link, so the one way a stranger reaches a Hermes bot is a messaging
    gateway; that is Telegram here, and it is the only platform-specific part.
  - **Access is Hermes' gate, not the model's judgement.** `TELEGRAM_ALLOWED_USERS` is checked in the gateway before
    the model is called, and a gateway with no list denies everyone. Anyone else gets one polite refusal and 24 hours of
    silence — `unauthorized_dm_behavior: decline`, never a pairing code. Krish adds and removes people with `/allow`,
    `/deny` and `/who`; `scripts/allowlist.mjs` refuses a wildcard, a phone number, a request not from his id, and
    removing himself, rewrites the list and the `.env` at 600 atomically, logs every change, and restarts the gateway.
    The three admin actions are **their own skills invoked as slash commands** (`/tess-allow`, `/tess-deny`,
    `/tess-who`), and they are deliberately absent from `user_allowed_commands`, so Hermes' gateway refuses them for
    every id except those in `allow_admin_from` — before the model is called. That is the real gate; the script's
    `--as` check is a second lock, because the model writes that argument.
  - **Every report reaches him**: it lands in the inbox he already reads, and a one-line message goes to him on every
    triage. Nothing is filed from a person's browser and the bot holds no GitHub token (D-77).
  - **Nothing of Tess's runs on anyone's Mac** and no Node is needed there. The only command is `tess report`, which the
    person starts (D-62 unchanged), and the bot has no route to their machine.
  - **Never on the Paperclip machine.** `setup.sh` refuses when it finds `/srv/paperclip`, so Paperclip's files,
    database and services are never shared with it.
  - **The terminal is real, and that is stated, not hidden.** `config.yaml` removes the desktop, computer-use and
    browser toolsets and denies dangerous commands in unattended contexts, but a shell on that machine is a shell. The
    blast radius is one issues-only token on one public repo, and every access change is logged and echoed to Krish.
  - Trade-off: it needs a machine, a Telegram bot and a GitHub token, and it is the one part of Tess that lives
    outside a release. Revisit if Hermes grows a way for an outsider to reach a bot without a messaging gateway.

- **D-77 · 14 Nov 2026 · Owner** — Support reports go to the **inbox**, not to GitHub, and the model is **the provider's
  free tier**. The bot posts one JSON payload to a new `POST /v1/support` on the Worker at `tess-music-player.janus.ing`;
  the owner's side reads it with `tools/reports.mjs support list|show|filed` and files the issue with the P0–P3 and area
  labels from `docs/triage.md`. (#70)
  - **Why:** the person's side must never need a GitHub account, a token or a browser, the labels have to be applied by
    something with triage rights, and the owner already has one private place that stores reports anonymously. This is
    that place.
  - **Authenticated, unlike a health report.** Reporting is public by design (an installer can't hold a secret); a
    support report carries someone's own words, so it needs a token. Only a SHA-256 of each token is stored, every token
    has a label, and revoking is one command. An unknown, revoked or absent token is refused.
  - **No read endpoint**, unchanged: `GET` on the path is a 404, and reading needs the owner's Cloudflare login.
  - **The labels are validated twice** — in `triage.mjs` on the server and again in the Worker — because they become
    GitHub labels, and a made-up one would fail the filing instead of the report.
  - **The bot gets no GitHub token at all**, so a bot talked into something by a stranger can write to one inbox and
    nothing else. Filing happens with the owner's login, on the owner's machine.
  - Trade-off: two things on the owner's side before it works — applying `inbox/schema.sql` and deploying the Worker —
    and filing is a step he (or his agent) takes rather than something that happens on its own. Revisit if the inbox
    ever grows a read API; today that would undo D-14's rule.

- **D-78 · 14 Nov 2026 · Owner** — The support bot keeps a hard resource budget and cleans up after itself, and it is
  made of seven small skills rather than one long playbook. (#70)
  - **One session folder per visit**, capped at 60 MB, holding the screenshots, the recording, the doctor output and the
    chat scratch. Anything older than 24 hours is swept on the same run, and the whole scratch space stays under 500 MB.
  - **Recordings are capped at 50 MB and 2 minutes.** Over the cap they are re-encoded down when `ffmpeg` exists and
    refused when it does not — never stored "to sort out later".
  - **The folder is deleted the moment the inbox accepts the report.** Only a one-line receipt survives: report id,
    time, file count, size — no file names, no paths. *A person's screen is a liability to keep, and "it vanished" is not
    an answer to what happened to their file.*
  - **On the inbox side**, a recording goes to R2, never to the database, and is deleted when the report is filed or at
    14 days — by the scheduled job and by an R2 lifecycle rule, so an unapplied rule can't leave it lying there. There is
    no way to read one back.
  - **The process is capped where systemd can cap it**: `support/tess-support.service` gives it its own unprivileged
    user with `MemoryMax=1G` and `CPUQuota=50%`, and `setup.sh` starts it through that unit when it runs as root on a
    systemd machine. Where that isn't possible it starts the gateway plainly and says the process is uncapped rather
    than claiming otherwise. No background processes either way. It still refuses to run on paperclip-vps.
  - **Seven skills, one job each**: `tess-support` (front door), `tess-evidence`, `tess-repro`, `tess-duplicate`,
    `tess-gather`, `tess-triage`, `tess-handoff` — each with its own trigger, so the model loads one thing at a time
    instead of one long playbook and hoping it remembers the middle.
  - Trade-off: caps mean a genuinely large recording is refused rather than examined, so the bot asks for a shorter one.
    Revisit if R2 or Telegram raise their limits enough for that to stop mattering.

- **D-79 · 15 Nov 2026 · Agent (review of #85)** — Who may talk to the support bot is changed on the server, over SSH,
  and the bot's own process cannot change it; the caps are installed by the machine's admin, never through the bot's
  account. Replaces the in-chat `/tess-allow` idea in D-76 and corrects the "starts it through that unit when it runs as
  root" wording in D-78. (#70)
  - **Why:** an allowlisted person can steer the model, and the model has a terminal. A chat command for the allowlist
    was therefore a gate made of the thing being attacked — the same objection applies to any argument the model types.
    The gate is now shell access to the machine, plus the kernel: the unit marks the profile's `.env` and `allow.txt`
    read-only to the bot, so even a fully steered shell cannot add a friend.
  - **No passwordless sudo, ever.** `setup.sh` prints two lines for the admin instead of running `sudo -n`, because
    granting a bot account passwordless sudo to get `MemoryMax` would hand it root — which is the opposite of the point.
    Without those two lines the bot runs uncapped and the docs say so.
  - **Removal takes effect without root.** `allowlist.mjs --restart` reads the unit's `MainPID` and signals it;
    `Restart=always` brings the gateway back with the new list. `systemctl restart` as the bot user would hit polkit and
    would also kill the process group doing the asking.
  - **What is left, said plainly:** with a terminal, the bot's own Telegram token is in its environment and a fully
    compromised bot could post as the bot until it is revoked. Nothing else of Krish's is on that machine — no GitHub
    token, and the inbox token is revocable in one command. The `web` toolset is gone so there is no general fetch tool
    to send it with; `curl` remains, because the bot uses it. A bot with no shell could not gather anything, so this is
    the floor rather than a gap.
  - **Skill paths**: every skill now derives the profile from its own location or from `TESS_PROFILE_DIR`, never from an
    assumed `$HERMES_HOME`.

- **D-80 · 16 Nov 2026 · Agent (second review of #85)** — The bot reaches the inbox through one script, not through
  `curl` with its token in the command. A message that points `TESS_INBOX` somewhere else has nothing to point at:
  `scripts/inbox.mjs` reads the address and the token from the bot's own environment, posts only to the Tess inbox
  (https, that one host), reads a payload only from the visit's session folder, and refuses a payload that carries a
  token shape. The two skills that used `curl` (`tess-handoff`, `tess-duplicate`) now call it, and a test runs a real
  POST against a loopback server to prove the token travels in a header and never in output. (#85)
  - **Same review, the rest of the floor:** a symlink in the uploads folder is resolved before it is copied, so it can
    no longer launder the profile's `.env` into a session; the Worker strips bidi and zero-width characters and
    redacts emails, home folders, `~` paths and Mac names before anything is stored, and judges a title after that
    cleaning; a health report with no salt (or one under 16 characters) is refused rather than hashing an IP weakly;
    the per-token counter is one statement that only increments under the cap, so two overlapping posts store one; and
    the 50 MB recording cap counts the bytes that arrive instead of the `Content-Length` claim. Trade-off: a bot with a
    shell can still read its own token — that is why the token is scoped to one revocable, hashed-at-rest permission,
    the destination is fixed in code, and every path out of the machine scrubs. (#85)

- **D-81 · 16 Nov 2026 · Agent (third review of #85)** — The personal-detail rules are one function, not two copies.
  `support/bot/skills/tess-support/scripts/privacy.mjs` holds every rule the bot's triage step and the inbox both
  apply, and both import it; the Worker bundles the same file. Two copies had drifted, and the side a rule is missing
  from is the side a stranger uses. The rules themselves grew the cases the review found: a home folder is caught
  quoted, after an `=`, in lowercase, under `/var/folders`, and in the `~bob` form; every format character is removed
  — all of Cf, not a hand-picked list — plus the invisible marks that are not Cf (the combining grapheme joiner, the
  variation selectors, the fillers), *before* any pattern runs, so a token split by one is one token again; and the
  secret shapes now include GitHub, AWS, Slack, `sk-`/`pk-`, a JWT, an uppercase `tess_` and a private-key block, with
  the phone number the bot already knew about. The hand-off script (`scripts/inbox.mjs`) resolves a path and refuses
  the file when the real path is outside the visit's folder or when it has a second name, then reads from the handle it
  checked, so a recording or a payload cannot be swapped or aimed at the bot's own `.env`; `session.mjs` refuses a hard
  link for the same reason `realpath` alone could not see it. Tests: `tools/test-support.mjs` (quoted paths, split
  tokens, links), `tools/test-inbox-support.mjs` (the stored row equals the shared clean), `tools/test-session.mjs` (hard link).
  Trade-off: the bot's cleaning is now lossy in more places — `~bob` and a pasted phone number are replaced — which is
  the right direction for a public issue. (#85)

- **D-233 · 15 Nov 2026 · Owner** — One review tag names the model, the **machine** and an optional focus:
  `@tess-review pr provider=… model=… effort=… author=… machine=github|mac|omarchy prompt="…"`. `machine=` omitted means
  today's GitHub-hosted review, so no existing tag changes meaning; `prompt=` becomes the reviewer's focus, capped at 400
  characters and framed as extra attention, never permission. A tag for `mac` or `omarchy` is checked by the workflow,
  answered with `Review queued for <machine>`, and run by a watcher **on that machine**, which polls GitHub and opens the
  review with that machine's own `t3 thread start`. `machine=vps` is refused with its reason. *Why:* GitHub-hosted jobs
  cannot reach Krish's machines and the self-hosted runners are gone (D-66), so a pull model is the only way to get a
  review into T3 where he can watch or steer it — with no inbound access and no T3 credential on GitHub. *Trade-off:* an
  extra step before a review appears, and a tag for a machine cannot carry `effort=`. Reuses the two-slot cap, the fixed
  refusal codes and the CRLF-safe parser from #90, whose dispatcher needed a runner and a stored T3 sign-in; that PR is
  closed in favour of this. (#71)

- **D-234 · 15 Nov 2026 · Owner** — A machine review is **sent only to a thread T3 reports at `approval-required`**, and
  the thread never posts it. The watcher opens the thread with a fixed first line that holds nothing from the pull
  request, reads the thread's runtime mode back from the local T3 server, and only then sends the diff, the issue and the
  focus; a wider mode is refused with a comment naming the setting. The thread answers with the review as its last
  message, and the watcher — plain code, no model — checks the marker, the commit and the verdict line and posts it after
  confirming the head has not moved. A tag is fetched again by id before it runs, so a deleted or edited tag cannot
  launch from the copy in the state file; a launch is recorded before and after `t3 thread start` and keyed to the comment
  id in the thread title, so a tick that dies half-way adopts its thread. A slot is held while its thread exists and
  reclaimed only when the thread is gone or a tick died before starting one, never on a timer. *Why:* a T3 thread runs
  with Krish's own permissions, and #105's review found that a prompt saying "stay read-only" is not a boundary, that a
  queued tag could run after deletion, that a live review's slot expired under a two-hour timer, that a crash could
  start a second thread, and that `effort=` was silently dropped. *Trade-off:* a review takes two messages (the gate,
  then the review) and its comment appears one tick after the thread settles; the read-only promise is still bounded by
  T3's own mapping (assistant: OS read-only, no network; assistant: per-tool approval), and files outside the worktree stay
  readable by the owner's own account, so the Mac stays opt-in per tag and GitHub stays the default. (#71, #105)

- **D-235 · 15 Nov 2026 · Owner** — A machine review runs in the **same stripped copy** the GitHub job reads, and reads
  `idle` as the end of a turn. `t3 thread start` can only give a thread a project root or a new worktree, so the watcher
  builds a commit in its own clone whose tree is the reviewed head with every agent setting, instruction file (any depth,
  any letter case) and link removed, and starts the thread on a worktree of that ref; the commit has no parent, so the
  change's own history cannot hand `AGENTS.md` back through `git show`. The copy is deleted with the review — worktree and
  ref both. A turn is finished when T3 reports the run over (`idle`, `completed`, or one of the ended statuses) and the
  newest run is the one `t3 thread send` started; the sidebar's `settled` is days of quiet and is never consulted, which
  is what had left finished reviews unposted and both slots held. The mode is read before each send *and* before the
  answer is accepted, and a thread found wider gets nothing further and loses its copy. Both paths now share the prompt's
  context (`buildPrContext`: compacted diff, SENSITIVE notices, changed files read from the copy the thread has) and the
  comment's footer (`formatReviewComment`), and the watcher applies the same key refusal (`looksSecret`, held secrets)
  before posting. *Why:* #105's second review showed the boundary was a read-back rather than a folder — the thread
  started on the pull request's own tree, and its answer was posted unchecked — and that a machine review was missing
  #104's bounds entirely. *Trade-off:* `t3 thread start` takes no token limit, so the comment says `Cap: none on this
  path` and the bound is the same `timeout_s` the GitHub job uses. (#71, #105)

- **D-236 · 15 Nov 2026 · Owner** — The reviewer's copy gets an **object store of its own**. D-235 built the stripped
  commit in the watcher's clone, and a worktree of it shares that clone's object store, so `git show <sha>:AGENTS.md`
  answered from inside the thread's folder — the removed instructions were one command away. Now a pull request's head
  is fetched into a scratch bare repository under the state directory, the filtered tree is archived out of it and
  written into the project as one branch with one commit, and the scratch repository is deleted before a thread exists.
  The reviewed commit is then in no object store the reviewer's git can reach, and `git cat-file -e <sha>` fails in the
  worktree as well as in the project. The copy is deleted with the review — worktree, branch, and a `gc --prune=now`
  behind them — so nothing of one review is readable from the next. A thread's copy is also waited for: `t3 thread
  start` returns while the worktree is still being written, and the changed files are read from it, so the review is
  held until the index matches `HEAD`'s tree and refused with a comment after `copyWaitMs`. *Why:* the re-check at
  `6fec684` printed `AGENTS.md` from the worktree through the shared store, and found the changed-files section missing
  whenever the checkout had not finished. *Trade-off:* the project's object store still holds the repo's own `main` (it
  is the checkout the watcher keeps current), so the copy can see the public history — never the reviewed commit. A
  temporary T3 project per review was rejected: a new project gets the environment's default runtime mode, not the
  `approval-required` the gate needs, and `t3 project add` cannot set one. (#71, #105)
- **D-237 · 15 Nov 2026 · Agent** — One privacy filter for every report path is a function copied byte for byte, not a new
  installed file: `installer/redact.sh` holds `tess_redact`, the installer's failure report, the doctor's report and the
  rescue report each carry that same function, and `tools/check-safety.sh` fails if any copy drifts. It removes the home
  folder of every account on the Mac, this account's short name where no letter touches it, this Mac's computer and local
  host names, and email addresses.
  *Why:* every installed script is standalone and may run when the others are broken, so a shared file would either be a
  new signed part the rescue line cannot rely on or a thing that silently goes missing. The gate removes the real
  problem: the installer leaked the account name while the doctor removed it (SEC-10), because the two were written
  separately. *Revisit* if the filter ever needs to change between report paths, which it must not.
- **D-238 · 15 Nov 2026 · Agent** — Tess takes ownership of a Spotify bundle only after macOS confirms it is Spotify's own
  app: `CFBundleIdentifier` is `com.spotify.client`, `codesign --verify --strict` passes, `spctl` accepts it, and
  `codesign --verify --strict --ignore-resources -R=…` tests a code requirement — `anchor apple generic and certificate
  leaf[subject.OU] = "2FNC3A47ZF"` — against the signature itself, never a line read out of `codesign -dvvv` output. The
  path is canonicalised first, and a canonical path holding a control character (a newline, a CR, a tab) is refused
  before any of those checks. Otherwise the install stops and says to reinstall Spotify from Spotify.
  *Why:* `sudo chown -R` on a path chosen from a running process's name, with no signature check, was a root-owned
  recursive write on an attacker-influencable folder (SEC-09). `codesign -dvvv` also prints `Executable=<path>`, so a
  bundle whose folder name carries a newline — reached through a clean-looking symlink that `pwd -P` resolves — put a
  forged `TeamIdentifier=` line into that output: a text search accepted a team that is not Spotify's, and `spctl`
  accepts any notarized app. A requirement is evaluated by codesign against the certificate, so no text in a path can
  stand in for it. Resources are skipped in the requirement call only because the seal is checked on the line before and
  Tess itself rewrites Spotify's interface files. *Trade-off:* a Spotify copied out of a DMG by hand now stops here
  rather than being silently taken over — which matches the app-management and DMG warnings elsewhere.
- **D-82 · 15 Nov 2026 · Agent** — A rescue order may carry `timeout <seconds>` (60-3600, 1800 by default), is stopped at
  its limit with the limit in the log, and reports only the lines it wrote through the shared filter. The action runs in
  a process group of its own, and the limit stops the whole group — TERM, a ten-second grace period, then KILL — so
  nothing the order started outlives it, and the stop is logged only after the group is gone.
  *Why:* a fixed 15-minute kill could interrupt a real repair silently, and the old upload sent the whole log tail with
  only the home folder removed (SEC-16). Killing the one pid that was started stopped the action's shell and left its
  children — the patcher, `ditto`, `curl` — running and reparented, while the log said the order had stopped and the
  rescue plist's `AbandonProcessGroup` meant launchd would not reap them either. `/bin/sh` turns job control on for the
  action because zsh refuses `set -m` in a script and the rescue script's own group must not be the one that is killed.
  *Trade-off:* an order that genuinely needs longer than an hour cannot ask for it; the next order can, and an order whose
  child ignores TERM takes the grace period before it is killed.
- **D-83 · 15 Nov 2026 · Agent** — The inbox refuses health reports when `SALT` is missing or shorter than 16 characters,
  measures the body in bytes, counts every limit with one statement, and stores no character a terminal would hide: C0
  and C1 controls, bidi overrides and marks, zero-width characters and the byte-order mark are removed on write, and
  again when `tools/reports.mjs` prints them.
  *Why:* an unset salt made the stored per-IP keys a plain hash of an IPv4 address (SEC-11), the character-counted body
  limit allowed a four-times-larger stored report (SEC-14), and check-then-act counters could be overshot by concurrent
  requests. Anyone can post a report, and a bidi override in one can reorder the line so a path reads as a different
  path in the owner's terminal. *Trade-off:* a deployment without the secret loses reports instead of storing weak data,
  which is the way a privacy control should fail.
- **D-84 · 15 Nov 2026 · Agent** — `tess-patcher can-write` moved into `src/cmd` as `CanWrite`, and probes with
  `os.CreateTemp` (exclusive, random name) instead of a predictable `.tess-can-write` opened with `O_TRUNC`.
  *Why:* a planted link at the known name was followed and truncated inside Spotify's bundle (SEC-20), and a Go test for
  it could not live in `package main` — that package's `init()` exits before any test runs, and does so on a real Mac's
  config. *Trade-off:* one more file in `src/cmd`, and the command is now reachable from a package that already has
  tests.
- **D-85 · 15 Nov 2026 · Agent** — Every script that can act on a Mac (`install.sh`, `tess-install.sh`, `updater.sh`,
  `doctor.sh`, `rescue.sh`, `uninstall.sh`, `wake.sh`, `tess-command.sh`) carries the same guard block at the top.
  Sourcing one does nothing and says why; handing its text to a shell (`sh -c "$(cat …)"`, zsh `eval`) exits the same
  way, because then the file is not what runs and its own checks cannot see it; outside `TESS_TEST=1`, a copy
  inside a git checkout or worktree (a `.git` folder or file above it) also exits unless `TESS_REAL_INSTALL` is exactly
  `1` (`0` and `false` mean off to a person and must not open it). *Why:* an agent testing one function ran
  `sh -c '. installer/tess-install.sh; …'`, which ran the real installer on the owner's Mac from the stable channel with
  no sandbox (#107). A checkout's copy must not be able to act at all outside a sandbox. *Not affected:* the installed
  copies (not checkout files), the published install line (`curl … | sh` names no file, so it is code from a pipe), the
  sandbox tests (`TESS_TEST=1`), and `installer/redact.sh`, which is a library and stays sourceable. The
  handed-to-a-shell refusal reads the shell's own state (`ZSH_EVAL_CONTEXT` on zsh, `$-` and `ps -o args=` on sh/bash),
  never the script's text, so the piped install line (whose shell has no `-c` and no file) is untouched. zsh marks an eval at any depth (`eval`, `cmdarg:eval`, `toplevel:eval`), so every eval there is refused. *Known limit:* `/bin/sh` and bash set no flag for `eval`, so `eval "$(cat installer/…)"` from an sh or bash script outside a checkout is indistinguishable from the piped install line and is not refused; AGENTS.md rule 2 forbids it, and the gate's own tests run the scripts only through the sandbox. Detection
  walks up for a `.git` entry instead of asking `git`, because a user's Mac may have no developer tools, and stops at
  the home folder so a dotfiles repository in `~` is not mistaken for a checkout. *Trade-off:* a deliberate real run
  from a checkout needs one environment variable, and the block is copied into every script (the gate compares the
  copies byte for byte, and `tools/test-script-guards.mjs` proves the behaviour) rather than living in one library,
  because each installed script has to stand alone.
- **D-86 · 15 Nov 2026 · Agent** — The folder swap runs inside the signed patcher, as `tess-patcher swap-apps <Apps>
  <staged>`, and the scripts call it instead of copying with `ditto` and renaming with `mv`. It does what `apply`
  already does — copy beside `Apps`, check `xpui.spa`/`xpui/index.html`, two renames, restore the original on any
  failure or after an interrupted run — but relative to a folder held open, not to a path: the check resolves
  `Contents/Resources` once and validates it (separator-bounded, still `Contents/Resources` after its symlinks are
  resolved, so `/var` may stand for `/private/var` but a symlinked `Resources` is refused, and the bundle's
  `CFBundleIdentifier` must be `com.spotify.client`), and it opens as it validates — the bundle from `/` with
  `O_NOFOLLOW`, `Contents` and then `Resources` relative to it, with `Info.plist` read through that same `Contents`
  descriptor and the folder's device and inode recorded before the plist is parsed. Every create, rename and delete of
  `Apps`, `.tess-new` and `.tess-old`, the copy itself and the recovery of an interrupted run are `…at` calls on that
  descriptor (`swapAppsAt`). The folder is compared with what the path names before the first write and again before
  each rename, and a folder that no longer matches stops the swap with the original left in place. It takes no config
  (so it never rewrites `config-xpui.ini`) and reports macOS's block as exit 3 as `can-write` does. The bundle's
  `CFBundleIdentifier` is read out of those bytes and never out of a path an outside tool opens again: a binary plist
  goes to `plutil` on stdin, where a second process cannot reach it.
  *Why:* macOS App Management denied `/usr/bin/ditto`, attributed to `/bin/zsh` because launchd starts the helper that
  way, so every background theme update failed while Spotify was left intact (16:36 on 15 Nov, #108). The signed
  patcher has its own approval, so the same copy is allowed there. A shell fallback was removed rather than kept: it
  is the path that cannot work in the background, and two swap implementations were already one place to drift. The
  path check started as a plain string ending, which let `…/NotContents/Resources/Apps` and a symlinked `Resources`
  rename another folder aside and then delete it (#110 review). A path that is checked and then used again is not the
  same folder either: with `Resources` moved aside and a symlink left in its place during the copy, the path version
  finished writing through the link, renamed that folder's `Apps` aside, deleted it, and exited 0 (measured). A
  descriptor cannot be redirected, so the swap keeps writing where it started and the re-check notices. Opening the
  descriptor after the check was still a check-then-use: with the plist read blocked and a *real* directory — not a
  symlink, so `O_NOFOLLOW` sees nothing — moved into the `Resources` name, the swap took that folder's inode as its
  own, replaced its `Apps`, deleted its `keep-me` and exited 0 while the folder that was validated was untouched
  (measured). So `Resources` is opened and recorded before the plist read, and the path is compared with it again when
  the read returns; a swap of `Resources` or of `Contents` in that window now aborts before the first write, which
  `TestSwapAppsAbortsWhenFolderReplacedDuringPlistRead` proves for both. The same review found
  `tools/check-safety.sh` blind to `rm -rf "$APPS/xpui"` and `ditto "$1" "${APPS}"`; it now fails any statement whose
  write verb names the folder, in any quoting and with any path after it, and allows only a copy whose source is the
  folder and whose later arguments do not name it — `ditto "$APPS" "$APPS/xpui"` writes the live interface in place
  and fails the gate. The same pass had two more holes, both found by the next review. The plist was written into a
  temporary file that `PlistBuddy` was pointed at, so a second process on the same account could replace that file with
  a Spotify plist while the check ran: a bundle whose own plist says `com.example.other` was swapped, its `keep-me`
  deleted and the command exited 0 (measured, 6 of 12 runs); `plutil` on stdin has no name to replace
  (`TestSwapAppsIgnoresReplacedTempPlist` rewrites any `tess-plist*` it can find during the check, for eight runs, and
  none is ever written). And the gate's word match started at `$APPS`, so a slash glued in front of the quotes
  (`/"$APPS"`, which the shell expands to the same folder) hid the destination — `ditto "$APPS/xpui" /"$APPS"` rewrote
  the live `xpui.spa` in a probe. Each argument is now stripped of a leading `/`, repeated slashes and `./` before it
  is matched, so the slashes cannot hide a write. Re-check 5 then found three holes left by reading one physical line
  and asking awk for the character before a verb. That character does not exist at column 0, and BSD awk answers with
  the verb's own first letter, so `installer/tess-install.sh:396` — a `ditto` at column 0 — was never looked at; a
  trailing backslash ended the check at the verb while the folder sat on the next line; and a redirect's path was
  trimmed after only one quote, so `printf x >/"$APPS/x"` kept its slash. The gate now joins backslash-continued lines
  into one logical line and remembers the line it started on, normalises that line once — quotes off, `${APPS}` to
  `$APPS`, `//` to `/`, a leading `/` or `./` dropped in front of a variable and after `>`, `>>`, `>|` or `>&` — and
  matches by token position, where the start of a line is an ordinary word boundary and position 1 needs no character
  before it. That reads the same on BSD and GNU awk. The 63 fixtures now include column 0, a joined copy, move, delete
  and redirect, and the column-0 read out at line 396, which stays allowed.
  *Trade-off:* the updater can no longer restore a theme if the patcher itself is missing; Spotify then stays exactly
  as it was, which is the required failure. The test bundles must now carry an `Info.plist` that names Spotify, so a
  sandbox has to be shaped like a real app bundle. The swap is macOS-shaped (`golang.org/x/sys/unix`), so the swap-apps
  command refuses on anything else rather than falling back to a path. `apply` and `backup` keep the path-based swap,
  where the folder comes from the user's own Spicetify config. `tools/test-swap-recovery.mjs` builds the real binary,
  kills it during the copy and between the renames, and proves the next run restores Spotify's folder.
- **D-87 · 18 Nov 2026 · Agent** — Extend `tools/check-safety.sh` (follow-up to D-86) to refuse five rare ways of
  writing into `$APPS`/`$A0`: verbs glued to `(`, `$(`, or backticks (splitting on `(`, `)`, and `` ` `` while placing
  a `$APPS` placeholder when a skipped nested word names the folder, so `ditto "$APPS" "$(dirname "$APPS")/Apps.bak"`
  and `rm -rf "$(dirname "$APPS")"` are caught while nested reads like `out=$(ditto "$APPS" "$TMP/a")` stay allowed,
  and quoted/unbalanced `(` cannot hide trailing words); `dd` with `of="$APPS/..."`; `find "$APPS"` with `-delete`,
  `-fprint`/`-fprint0`/`-fprintf`/`-fls` naming the folder, or `-exec`/`-execdir`/`-ok`/`-okdir` scanning every word up
  to `\;` or `+` for a write verb or shell (keeping escaped `\;`/`\(` intact so trailing `-delete` is not cut off);
  `tar` extracting into `-C "$APPS"`, `--dir*="$APPS"`, or `--cd="$APPS"` (parsing old-style letter groups in order,
  glued `-f`/`-C` values like getopt, and flagging unconsumed extract words) or creating/mutating an archive
  `-f "$APPS/..."` (while allowing `-c`/`-t` reads such as `tar -czf "$TMP/bak.tgz" -C "$APPS" .`); and zsh `>!` / `>|`
  or `$(…)`/backtick redirects naming the folder.
  *Why:* assistant's sixth re-check on #110 and the assistant re-checks on #114 showed each of these bypassed the tokeniser or
  verb checks on a fake folder, and POSIX/BSD+GNU awk keeps the gate runnable on both macOS and Linux CI. *Trade-off:*
  `tar` and `find` flag parsing lives in awk rather than a full shell parser, so unmodelled flag combinations,
  non-letter old-style `tar` flags, or nested `$(…)` inside redirects (which stop at the first `)`) can either be
  conservative or slip past; reads out of `$APPS` remain covered by must-pass fixtures. The gate deliberately does not
  check writes through a variable, through another working directory, or through `xargs`. (#111)
- **D-96 · 18 Nov 2026 · Agent** — The public install line fetches `install.sh` and `install.sig` as one pair from
  GitHub's contents API, and fetches that pair once more when the signature check fails. Both files of a try come
  from the same place. The raw address is used only when the API is unavailable, not when the API says the file is
  missing. A raw signature fetch that returns 404 is reported as no signature on that channel. Any other failure of
  that fetch, including a dropped connection or a 5xx, is reported as a download failure. The install-line gate
  refuses any fetch from `main`. The one allowed fetch is the pinned verifier download written to `$D/tess-verify`.
  A verifier path written over the installer, and a `ref` variable set to `main`, are refused. `tools/promote.mjs`
  refuses a beta whose `dist/` lacks `install.sh` or `install.sig`, including on a dry run, so a promote cannot
  publish a channel that refuses every new install. `tools/check-safety.sh` prints a notice when `origin/stable` has
  no `dist/install.sh` and does not fail the check. The workflow comment that said the safety check judges what
  users get was wrong, and now says the fetch is for that notice. `tools/check-spicetify-upstream.sh` downloads the
  Spicetify v2.46.4 archive, requires SHA-256 `d217bcf3b780136d66dee9b3548b3689f6004263a958c57d96ad73d7f6fcdd5b`,
  and diffs the vendored files. A person runs it. The release does not. CI runs the offline fixtures. The live
  download runs only when `TESS_UPSTREAM_LIVE=1`. A promotion key that signs the channel name, and a `rev` floor the
  page cannot rewrite, stay the owner's decision. This change does not add a key or a new store. (#92)
  *Why:* raw.githubusercontent caches each file on its own, so just after a promote a new installer can arrive with
  the previous signature and a good install fails closed. The vendored Spicetify checksum only proves the committed
  files still match each other. Stable is still 0.2.22, from before Release B, and promoting is paused. A check that
  failed whenever stable lacked `dist/install.sh` would turn every pull request red. New installs are refused until
  the first promote. *Trade-off:* an unauthenticated contents read counts against GitHub's 60 reads an hour, so a
  rate limit falls back to the raw pair and one retry. CI no longer proves the vendored tree against the live
  archive on every push. A person does that with `TESS_UPSTREAM_LIVE=1`.
- **D-95 · 18 Nov 2026 · Owner** — Support runs as **one shared Hermes bot (`tess-support`) on Krish's VPS**, under its
  own unprivileged system user and resource-capped systemd unit, using **the provider (`the provider-go/the model`)**
  with a **hard daily cap**. Reverses the "free tier" in D-77 and the "refuse the Paperclip host outright" rule in
  D-76/D-78 (replacing it with user, systemd, and path-collision isolation). (#85)
  - **Why per-person Hermes on each Mac was rejected:** Hermes requires bash, git, Node, and macOS Developer Tools —
    far too heavy for a casual user, and it cannot run inside the `.dmg`/Mac setup without leaving Intel/non-dev Macs
    behind. Moving to one bot on the VPS keeps user Macs completely untouched except `tess report`.
  - **Why the provider + daily cap:** the provider's free tier returned `403` from Hermes. Moving to Krish's personal
    the provider plan works reliably, and a Hermes `pre_llm_call` plugin (`support/bot/plugins/daily-cap/`) enforces a
    hard daily ceiling (default `40` shared replies/day across users, `20`/day per person, plus optional
    `TESS_DAILY_TOKEN_CAP`, resetting at `00:00 UTC`, failing closed on lock/corrupt state) before any model inference
    runs. Kept strictly to **Krish and one trusted tester** to stay inside personal plan terms.
  - **Why the shared VPS is safe alongside Paperclip:** Paperclip always comes first. `setup.sh` creates the dedicated
    `tess-support` account with its own `/home/tess-support` (`nologin`), refuses to install inside or alongside Paperclip
    or PostgreSQL paths/users, writes secrets (`OPENCODE_GO_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TESS_SUPPORT_TOKEN`) to
    `.env` at mode `600` via shell builtins with zero secrets on any command line, and installs `tess-support.service`
    with `MemoryMax=512M`, `CPUQuota=50%`, `TasksMax=64`, `Nice=19`, `IOSchedulingClass=idle`, `NoNewPrivileges=yes`,
    `PrivateTmp=yes`, `ProtectSystem=strict`, `ProtectHome=read-only`, `ReadOnlyPaths` over `.env` and `allow.txt`, and
    `InaccessiblePaths` blocking `/srv/paperclip`, `/home/paperclip`, `/var/lib/postgresql`, and `/run/postgresql`.
    It never touches Paperclip, PostgreSQL, or the Tincan relay. *Trade-off:* running on the same host means `setup.sh`
    runs once with `sudo -E` to create the user and unit, and the provider API quota is shared with other personal Go
    usage, mitigated by the daily cap.
- **D-246 · 28 Dec 2026 · Owner & Agent** — When macOS blocks Tess, ask at once, a day later, three days after that,
  then stop (replaces the "ask once" of D-21 and the three-day re-offer of D-121). Theme updates ask too, and music
  playing no longer hides the question. A grant seen while music plays is remembered and finished at the next pause.
  Nothing else touches Spotify after the third prompt; `tess update` is the way back. Only the version 3 card is shown,
  because older ones promised a switch macOS may not list. `tess status` shows the latest release seen, the installed
  theme files and the running release separately, "unknown" without fresh proof. Considered and cut: rechecking on a
  timer, a status file between card and helper, and a banner inside Spotify. (#28)
- **D-286 · 29 Dec 2026 · Agent** — In ⌘K, Shift+Return or Shift-click queues the song and keeps search open, with
  a hint beside the others. The words "settings" and "update", and only those whole words, offer Tess's settings and
  the update check. *Songs with those words in their names must still search as before.* (#394)

## Releases and process

- **D-30 · 12 Nov 2026 · Owner** — Any change pushed to the repo ships automatically as a regular update.
  *Superseded by D-31 the next day.*
- **D-31 · 13 Nov 2026 · Owner** — "Dev first, you promote": every push goes to an internal `dev` channel only
  (the owner's Mac); users get a build only when the owner says "ship it" and it's promoted; the public install line
  runs only promoted installers. *A broken installer pushed straight to stable blanked a user's Spotify that morning.*
  (#43)
- **D-32 · Nov 2026 · Owner** — Work lands on `main`; pull requests only when the owner asks.
- **D-33 · Nov 2026 · Owner** — Test installers and updaters only against copies of Spotify; touch the real Spotify only
  with his OK and Spotify closed. *His Spotify was broken twice early on.*
- **D-34 · 13 Nov 2026 · Owner** — Every single thing he raises becomes a GitHub issue, closed with proof; GitHub is
  the shared memory across threads. *About a dozen fixes had been done without issues and were back-filled (#36–#52).*
- **D-35 · 13 Nov 2026 · Owner** — Work is split across threads; the repo carries AGENTS.md, assistant.md, DESIGN.md,
  architecture, status, this log and the roadmap so any thread can start cold. (#44)
- **D-36 · 13 Nov 2026 · Owner** — Cheap/free models do research and audits (the model via the provider in T3 Code);
  the session's main model does judgment, specs and review.
- **D-37 · 13 Nov 2026 · Owner** — MIT licence for Tess; `patcher/` stays LGPL-2.1; every source credited in
  CREDITS.md. No personal names in the licence or anywhere public. (#52)
- **D-38 · 13 Nov 2026 · Owner** — Outside skills (Emil Kowalski, Impeccable, Taste) are read and their rules applied,
  not installed, until he decides to install one. (#42)
- **D-39 · 13 Nov 2026 · Owner** — No more feature building in the session that ended with the security audit; file
  everything as issues, document, and audit instead.
- **D-40 · 13 Nov 2026 · Owner** — Move shipping to Pull Requests → `dev` (auto on passed/merged PR) → `beta` →
  `stable`, with exact approvers ("passed by whom") TBD. Tracked in #62 before updating the live workflow rules.
- **D-41 · 13 Nov 2026 · Owner** — Standardize GitHub issue structure like large repos: 4-axis labels (`P0`–`P3`,
  `area:*`, type, status), phase milestones, plain-English titles for everyone, `CONTRIBUTING.md`, `CODEOWNERS`, and
  plain-language updates/explanations.
- **D-64 · 13 Nov 2026 · Agent** — A beta records its source `main` commit in `release.json` and keeps its generated
  notes in `RELEASE_NOTES.md`; the first declaration without that metadata uses the commit immediately before the
  previous beta's publication time. Reviewer selection reads T3's local usage cache, skips a provider with any
  exhausted quota window, and retries the next configured provider only when the CLI reports a usage limit.
  *This makes later release-note ranges exact and keeps model fallback deterministic without a network usage query.*
  Trade-off: the first declaration's range is time-based because old beta branches did not record their source.
- **D-296 · 31 Dec 2026 · Agent · Test coverage and check layout (#356, #397)** — Keep the tests that caught
  regressions in playback, library updates, the Dial, installer recovery and verification. Exercise the current
  unknown-route behaviour once per service. Drop checks for retired routes and the manifest fixture that only
  tested itself. Measure each library operation by its median across five runs on the shared runner. Keep the
  10 ms budget and check frame delivery, scroll and row identity on every run.
  Run the checks on three Macs: one with Go, one for permissions, Mini and WebGL, one for the installer. A pull
  request that only touches the theme skips the installer and updater sandboxes. `main` always runs everything.
  Revisit the split if waiting for a Mac takes longer than it saves.

## Design and performance

- **D-50 · 13 Nov 2026 · Owner** — Optimise for real, never by making things worse: memory and speed improve together.
- **D-51 · 13 Nov 2026 · Agent** — "Under 200 MB at all times" is not reachable: Spotify alone, Tess off, measured
  ~1.2 GB. The target became Tess's own share and Spotify's needless work. (#35)
- **D-52 · 13 Nov 2026 · Agent** — Nothing moves for ever: records spin for 12 s after a song starts or play is pressed
  and on hover, then rest; the subtitle scrolls once per song; the progress line moves a pixel at a time.
  *On a visible Retina window any endless motion cost ~1/3 of a CPU core; at rest CPU went 71% → 29%.* The
  full-screen player is the one place continuous motion stays. (#35) Revisit if the owner wants records spinning
  continuously; the cost is known. *(Overruled by D-56.)*
- **D-53 · 13 Nov 2026 · Agent** — Replace broad `:has()` rules with `data-tess-*` marks set when Spotify draws; give
  Spotify's buttons `will-change: auto`; shelf arrows on hover. *Each was measured as a per-frame or per-change cost.*
  *(Visual trade-offs under review per D-56, #58.)*
- **D-54 · 13 Nov 2026 · Agent** — From Impeccable's craft floor: no eyebrow labels above headings (Home greeting,
  Dial reason/state moved under the title), one entrance per page. *The skill marks eyebrows as a ban.* Easy to
  reverse if the owner prefers the labels. (#42)
- **D-55 · 13 Nov 2026 · Agent** — The closed full-screen player sleeps (`display: none` after its exit animation) and
  its video plays only when open. *It was most of Tess's work while hidden.* *(Scoped by D-56: sleep/pause only when
  completely hidden, #57.)*
- **D-56 · 13 Nov 2026 · Owner** — Overrules D-52 and limits D-53/D-55: performance and efficiency must coexist with the
  rich, made-for-you Apple Music feel, never at the cost of quality (#58). Keep vinyls and foreground animations running
  whenever any part of Spotify is visible (even if overshadowed by another window); pause/sleep only when completely
  hidden (#57). Fix renamed Spotify selectors directly in our `patcher/` fork and watch upstream `spicetify/cli` (#59).
- **D-57 · 13 Nov 2026 · Owner** — Visual & UX priorities filed: fix artist Photo/Video switch & per-artist persistence
  (#60), separate Blends and Playlists in Library (#61), rework vinyl tonearm edge-to-label geometry & sync (#63),
  fix blank right side in no-lyrics full-screen transitions (#65), and collect customization/design controls (#64).

- **D-88 · 14 Nov 2026 · Agent** — PR #75 review fixes (#53): ship the Tess command as an optional signed `command` part so the
  updater reaches existing Macs. Older channels can omit installer, uninstall, wake and command parts. Rescue off
  disables the launchd job and removes its login plist; ordinary updates preserve the independent rescue verifier.
  Part rollback requires a healthy doctor baseline so unrelated existing failures cannot ban good parts. Wake
  remembers the last rescue serial it triggered, including rejected or expired orders.

- **D-89 · 14 Nov 2026 · Agent** — PR #75 sixth review (#53): the wake check reads the release and the rescue order separately, and skips the rescue read when the line is off. A repair names an older rescue script as able to run scripts. `tess status` says when that agent is still loaded after off, and the doctor unloads it and removes its login plist.
- **D-90 · 14 Nov 2026 · Agent** — PR #75 seventh review (#53): docs name the pre-13 Nov rescue scripts, which updates never replace and which can run a signed script. Existing Macs are not shown a new notice unless they repair or reinstall. #53's check is the install notice, the README, and SECURITY.md. That older format is the owner's Mac and one other (D-62); they see the plain wording the next time they repair. An unsolicited notice on every Mac is not part of this change. A sandbox calls launchctl only when a fake one is first on PATH, because the job label is the owner's real job. *(Overruled by D-93.)*
- **D-91 · 14 Nov 2026 · Agent** — PR #75 eighth review (#53): when the doctor part itself changes, the updater takes a new health baseline from that doctor instead of judging it by the previous one. `tess status` says the rescue line is not installed when its verifier is missing, and names an older script that can run any script. The doctor removes a leftover rescue login file even when that job is not loaded. An update does not add a rescue line on a Mac whose install notice said the line was not there.
- **D-92 · 14 Nov 2026 · Agent** — PR #75 second review (#53, #71): older channels retain the running installer and a built-in
  uninstaller when signed parts are absent, without claiming signed-part hashes. Rescue on creates its own plist
  and requires adoption success; wording permits an unexpired order sent while off because old rescue scripts
  cannot report adoption failure reliably. Reinstall and uninstall clear launchd's persistent rescue disable.
  Theme refresh runs with a copied config against staged Spotify files to preserve generated colors before swap.
- **D-93 · 14 Nov 2026 · Owner** — An existing Mac is told about the rescue line **once, after its next update**.
  The owner's words: "the rescue notice seems unnecessary as well but sure, just have it pop up".
  The Macs that get it are the ones where `rescue.sh` is present and `state/rescue-notice-shown` is not: the line is
  there, and the person was never told. The update shows the notice once as a macOS notification, the same `notify()`
  the updater already uses (`osascript display notification`). A test run skips that popup and leaves
  `state/rescue-notice-pending`. `tess status` prints the same notice if it has not been seen, and either showing
  records `rescue-notice-shown`. An older script, one without the `tess-rescue 2` marker, gets the wording the installer
  already uses for that script: a signed order can run any script. (#91)
- **15 Nov 2026 · PR #87 second review (#71)** — A review is chosen by usage first and preference second: the agent
  reads both the 5-hour and the weekly window from the usage hub and skips a provider that is on pace to run out before
  its reset, even with usage left (assistant sat at 59% session and 16% weekly on 15 Nov). Pools are not shared even inside a
  provider: assistant spends assistant's weekly pool and the assistant has its own, and GLM-5.3 on the provider empties that allowance
  far faster per review than the model, so the model is the the provider default and GLM is tagged deliberately
  through the Z.ai coding plan. The guide gains a cost weight per row and states that one review is the budget until a
  per-review cap lands (#71). The review copy also drops symlinks and matches agent-file names in any letter case, and a
  skipped reviewer is named in the posted comment instead of falling through silently.
- **15 Nov 2026 · PR #87 third review (#71)** — Every reviewer now runs inside an unprivileged **bubblewrap** sandbox:
  only the review copy, the CLI and its runtime, and that provider's own config folder are bound, read-only, with a
  throwaway `HOME`, the network for the API call, and only its own key in the environment. A machine without a working
  sandbox refuses that provider and says so, instead of running it bare. Automatic selection now implements the pace rule
  the docs promised (a provider on track to empty a window before it resets is skipped) and keeps three reviews in hand in
  the 5-hour window; a candidate filtered out before it starts is named in the comment like one that ran and refused.
  Everything likely to change about reviewers — the order per role, the allowed models, the cost weight, dated pool
  notes, and quota reserved for the owner with an `until` date — lives in `.github/agents.json`, with one short
  "How to update this" guide in `docs/workflow.md`. (#71)
- **15 Nov 2026 · PR #87 fourth review (#71)** — The reviewer's network boundary is the **runner service**, not the
  sandbox: bubblewrap keeps the host network namespace because the API call needs it, so `tools/runner/network.conf` is a
  systemd drop-in for `actions.runner.*` that refuses loopback, link-local, multicast, `10/8`, `172.16/12`, `192.168/16`,
  Tailscale's `100.64/10`, the cloud metadata address and `fc00::/7`, and allows a single local address, the
  `systemd-resolved` stub `127.0.0.53`. A review therefore reaches its provider's API and nothing else on the machine —
  on `paperclip-vps`, not Paperclip's PostgreSQL, its services or the Tincan relay — and the one file covers assistant and
  every other provider. A machine whose resolver is the router (plain Arch) either turns on `systemd-resolved` or names
  that one address in the drop-in. A provider's config and sign-in files are mounted **inside** the throwaway `HOME`, at
  the path its CLI looks in: the earlier mounts sat at the runner's real home, which `HOME` had already moved away from,
  so the provider could not find its agent file and assistant could not find its login. Applying the drop-in to a machine is a
  root action the owner approves; the repository only carries the file and the check. (#71) *Retired with the
  self-hosted runners by D-66: there is no runner service to attach it to.*
- **15 Nov 2026 · Review caps (#71)** — One review is now bounded before it starts, not just advised in docs. Each
  provider gets the hardest limit it actually accepts: assistant turns and a dollar ceiling (60 cents assistant, 30 assistant,
  explicitly a client-side estimate of API list prices rather than the plan's meter), assistant an effort plus compaction at
  180k tokens because it has no turn or budget cap at all, Cursor only a wall clock because it has no cap it can be told
  about — and only Cursor's own Composer, since assistant or GPT inside Cursor bills prepaid credit from the first
  request — and the provider 12 steps in its agent file. Every provider is killed at 600 s (480 s for terra and Cursor) and
  the next reviewer runs, with the timeout named in the comment. What a review used is now stated from the CLI's own
  report: assistant's `--output-format json` gives turns, dollars and tokens, assistant's `--json` gives tokens. The share of a
  5-hour window a review is assumed to take stopped being one number for everyone: it is `caps.per_review_pct` per model
  (sol 7, terra 3, GLM-5.3 4, GLM-5.3 Flash 0.2, the model 0.1), so a cheap reviewer can still run on a window that is
  nearly empty, while a model nobody has measured keeps the old cautious 10%. A review that stops because of one of those
  caps is skipped by name and the next reviewer runs, so a cap can never turn a review into a "changes needed" verdict
  about the change. assistant also needed `--skip-git-repo-check`, because the review copy is a `git archive` with no `.git`
  and every assistant review had been refused before any cap applied. (#71)
- **15 Nov 2026 · Usage snapshots (#93)** — A review picks its model from the freshest snapshot any of Krish's machines
  published in the last 30 minutes, not only from the runner's own hub. Each machine's `tess-usage` is read every few
  minutes by `tools/usage-publish` and written to one repository variable per machine (`USAGE_SNAPSHOT_MAC`, `_VPS`,
  `_OMARCHY`), which the review workflow passes to the job. The snapshot uses a strict allowlist schema rebuilt from
  scratch: a fixed provider/instance id, window kind, `%` left (0–100), ISO reset time, numeric pace fields, a
  timestamp and a machine name (`mac`, `vps`, `omarchy`) — no labels, plan names or free text. Providers a reviewer cannot
  be are dropped, and both publisher and reader validate the same schema so malformed or stale data falls back to
  today's behaviour, and the comment names the source and age (`Usage: vps, 5 min old`)
  so nobody has to guess. the provider is matched per connector (`the provider-go`, `zai-coding-plan`), because those are separate
  allowances. Scheduling is a LaunchAgent on the Mac and a user systemd timer on Linux, at the lowest priority the
  machine offers, with nothing system-wide; installing it on a machine is the owner's step, not a merge. (#93)
- **15 Nov 2026 · Review token cap & footer fix (#103)** — PR #76's assistant `the reviewer-sol` review spent 779,470 tokens
  (777,093 in, 2,377 out) because raw `gh pr diff 76` was 693 KB (~578 KB in vendored/sourcemap files under
  `patcher/prebuilt/`), no changed-file contents were supplied inline so the reviewer spent extra turns reading files,
  and `model_auto_compact_token_limit=180000` only compacts per-turn context rather than session total tokens. PR prompts
  now compact the diff (omitting vendored/generated/map/lockfile diffs, capping at 16 KB/file and 64 KB total), inline
  changed files/hunk excerpts (up to 16 KB/file and 64 KB total), and direct the reviewer to start there while keeping
  the snapshot read-only if external callers need checking. assistant reviews lower `model_auto_compact_token_limit` to
  `64000`, enable `features.rollout_budget` (`limit_tokens=200000`, `enforce_limit=true`,
  `reminder_at_remaining_tokens=[50000]`), and stream `--json` lines so any review exceeding `caps.assistant.max_tokens`
  (200,000) is killed immediately and refused with a comment. Expected per-review usage drops to ~25k–100k tokens
  (~1–4% of a 5-hour window typical, 7% ceiling on `sol`). Comment formatting now separates `Used:` and `Usage:` with a
  newline and strips any standalone `Verdict:` line regardless of trailing punctuation/markdown so exactly one verdict
  line is posted. (#103)
- **D-94 · 18 Nov 2026 · Agent** — The six reviewer follow-ups from #75 (#91), each with the reason it exists: `tess rescue
  on` while offline leaves an already-on line on, because adoption reads a live order and a person asking for "on" again
  is not asking to switch their working line off. `tess rescue off` stops an order that has already started: the running
  group and the time it started are written to `Tess/rescue/order.pid`, and `off` writes `off` to the order's stop file
  before it TERMs then KILLs the group, and only when the number still leads its own group, the start time still matches,
  and its command is one of Tess's (`AbandonProcessGroup` would otherwise leave it changing Spotify after the
  person said stop). The stop file is how the log and the report say `rescue off` stopped the order. The wake check reads the rescue branch only when the verifier is installed as well as on, so a Mac
  that never had the line makes one request every five minutes, not two. `tess status` says the job is **loaded** and
  separately whether an order is running now, because "running" was being read as the job rather than the order. The
  signed parts list writes the installer and uninstaller before the command, since a Mac gaining all three in one update
  must never hold a command that points at nothing. The installer's inherited copy of the command is compared with
  `tess-command.sh` byte for byte, because those older channels run the copy and not the signed part.
- **D-97 · 18 Nov 2026 · Agent** — Nothing is published to dev, beta or stable until `tools/test-upgrade.mjs` has installed
  the pinned 0.2.22 updater and doctor (the release assets, checked by SHA-256) on a fake Spotify, updated that install
  to this build, run the doctor, and done a fresh install. The test signs with a key it generates. The release key is
  not read. *Why:* a build that an old Mac cannot take should fail in CI, before dev, and again before beta and stable
  (#80). *Trade-off:* the old patcher binary is not the 0.2.22 archive (that binary only accepts the release key); the
  scripts an old Mac runs are the pinned ones, and the swap is the same checked folder switch the installer and the
  current updater call.
- **D-98 · 18 Nov 2026 · Agent** — The loader refuses a manifest part name that is not one file inside `dist/`.
  *Why:* `js` and `css` are concatenated into the fetch URL (SEC-24). A name such as `../secrets.js` could leave that
  folder and, on a legacy manifest, run other bytes that still had a valid signature. *Trade-off:* a release cannot
  point the loader at a nested path. The signed names today are `theme.js` and `user.css`.
- **D-99 · 18 Nov 2026 · Agent** — An install with no verifier from the install line stops before it fetches the patcher.
  *Why:* the public line pins a verifier and passes it in. The old fallback checked the parts list with the verifier
  packed inside that same download, which approves whatever it arrived with (SEC-02). *Trade-off:* running
  `tess-install.sh` by hand, without that verifier, no longer installs. The install line is the way in.
- **D-100 · 18 Nov 2026 · Agent** — `curl … | sh` of `main`'s `uninstall.sh` does not remove Tess. Removal runs the
  signed `uninstall.sh` already on the Mac, via `tess uninstall`.
  *Why:* the README line was still an unsigned script from `main` (SEC-03). A push to `main` was code execution for
  anyone who followed it. The signed part already existed. *Trade-off:* an old copied uninstall line stops and prints
  the installed command. A person who runs the file itself, including `TESS_REAL_INSTALL=1` on a checkout, still can.
- **D-101 · 18 Nov 2026 · Agent** — Tess Mini mints a token at launch. Only `https://xpui.app.spotify.com` can read it.
  Toggle, show, hide, lyric and line timings do nothing without that token, and Mini no longer sends
  `Access-Control-Allow-Origin: *` or a private-network opt-in to other callers (SEC-18).
  *Why:* any page could `fetch` localhost and show, hide, or write the lyric line. The theme already uses `no-cors`
  for those calls, so it sends the token on the query string after one CORS read. *Trade-off:* the token lives in the
  page for that Spotify session, not in localStorage, because Mini mints a new one every launch. A Mini and a theme
  from different versions do not talk until both have updated.
- **D-102 · 18 Nov 2026 · Agent** — The Tess support bot isolates `OPENCODE_GO_API_KEY` and enforces daily caps in a
  separate unprivileged local HTTP proxy (`support/cap-proxy/proxy.mjs`) running as user `tess-cap` under
  `tess-cap.service` (`StateDirectory=tess-cap`, `/home/tess-cap/.env` mode `600`, `127.0.0.1:4193` only), rather
  than inside the bot's own `tess-support` process (#85). Because `tess-support` keeps `terminal` enabled, anything
  writable or readable by `tess-support` (including `StateDirectory=tess-support` or an `.env` key) could be reached by
  constructing paths or commands in pieces around `pre_tool_call`; moving the key and `daily-cap.json` into `tess-cap`
  closes both counter resets and key exfiltration. `cap-proxy` reuses `tools/review-proxy.mjs`'s strict allowlist
  (only `POST /v1/chat/completions`, loopback `Host` only, `CONNECT`/`Upgrade`/query/dot-segment/escape refusal, bearer
  token verification via `timingSafeEqual`), enforces global, per-person (when carrying Telegram user id), and optional
  response-`usage` token caps, and leaves counters intact on malformed upstream responses. The in-bot `daily-cap` plugin
  remains only for a friendly early UX message, while `support/setup.sh` uses `O_NOFOLLOW` + `fchmodSync` instead of
  path-following `chmod` and refuses `TESS_TEST=1` as root unless both an explicit scratch `TESS_TEST_ROOT` and faked
  system tools are present.
- **D-103 · 18 Nov 2026 · Agent** — Support chat goes through the inbox Worker, not the VPS cap proxy (#121).
  `POST /v1/support/chat/completions` checks the same `support_tokens` row as `POST /v1/support`. It accepts one model
  (`SUPPORT_MODEL`, default `the model`) and forwards only to
  `https://the provider.ai/zen/go/v1/chat/completions`. (D-113 allows a second, allowlisted Zen URL and any syntactically
  valid client model name; the model sent upstream is still always `SUPPORT_MODEL`.) `OPENCODE_GO_API_KEY` is a Worker secret and is attached on that
  upstream request alone. Per-person and shared request caps are spent in D1 with the existing one-statement `hit()`
  before the call, so two requests cannot both take the last slot. If the shared request cap is the one that
  refuses, the person's slot is refunded. A normal reply moves token totals only when `usage` parses, and a
  malformed upstream body does not write them back to zero. A reply withheld because it contains a secret, and a
  client that disconnects mid-stream, still count: the parsed usage, or that request's max_tokens when none can be
  read. The token cap is soft by up to about one reply per parallel request, because the budget is read before the
  call and written after. A missing secret, a missing database, or
  an upstream error answers 503 or 502 and does not open a second path. The route does not read the rescue order.
  *Why:* a person's Mac must not hold the Go key or be able to reset a counter, and the public internet must not reach
  `support/cap-proxy/`. *Trade-off:* chat and rescue share a Worker process. The route's code does not touch rescue
  state; splitting them into a second Worker can wait. This decision does not deploy the Worker.
- **D-104 · 18 Nov 2026 · Agent** — Support on a person's own Mac is a separate Hermes profile, `support/mac/`, and
  it does not change the VPS unit files (#121). The model is a custom provider named `tess-gate`: `model.provider`,
  `model.default: the model`, `providers.tess-gate.base_url: ${TESS_INBOX}/v1/support`,
  `providers.tess-gate.key_env: TESS_SUPPORT_TOKEN`, `api_mode: chat_completions`. Those are the keys Hermes reads
  (`hermes_cli/runtime_provider_custom.py`). It is not `the provider-go`, whose key variable is `OPENCODE_GO_API_KEY`.
  The profile `.env` holds the per-person support token and the inbox origin, and nothing that looks like an the provider
  key. Approvals stay `manual`, with `cron_mode`, `single_query_mode` and `unattended_mode` set to `deny`.
  *Why:* the VPS bot can read its own environment (D-102). On someone else's Mac the same is true, so the only
  credential there is a token Krish can revoke. The gate holds the Go key. Hermes appends `/chat/completions` to a
  base URL (`agent/agent_runtime_helpers.py`), so the profile stores the base `${TESS_INBOX}/v1/support` and the
  gate serves `POST /v1/support/chat/completions` (D-103); the dry-run builds the same URL.
  *Trade-off:* none on the path; the bare `/v1/support/chat` is refused by the gate. `code_execution` is disabled as well as the toolsets in the plan, because a script
  can start a process without passing the shell deny list. The installer refuses a `HERMES_HOME` inside the real login
  home when `TESS_TEST=1`, so the tests never touch this Mac. A real install is not `TESS_TEST`: it allows `~/.hermes`,
  which is where Hermes lives, and it still refuses a symlink and any write outside `profiles/tess-support`.
- **D-105 · 18 Nov 2026 · Agent** — The one-command Mac install is `support/mac/install.sh` (#121). On Apple Silicon
  the script downloads the bundled disk image named in Hermes's `stable-mac.yml` feed, checks the published SHA-512, then checks
  the mounted app with `codesign` and `spctl`. The signature requirement pins Nous Research's team `763K57MW7Z`
  (`certificate leaf[subject.OU]`), the Developer ID intermediate (`certificate 1[field.1.2.840.113635.100.6.2.6]`)
  and leaf (`certificate leaf[field.1.2.840.113635.100.6.1.13]`), and the bundle identifier
  `com.nousresearch.hermes-bundled`. The team and the identifier were read with `codesign -dvv` on `Hermes Agent.app`
  inside a read-only mount of `HermesBundled-0.22.0-mac-arm64.dmg`, the Apple Silicon image named in the live
  `stable-mac.yml` on 19 Nov 2026. The published SHA-512 matched. The same requirement accepts that app, and a
  different identifier is rejected. The image was then unmounted and deleted, and it was not copied into `/Applications`.
  A symlink named `Hermes.app` is not treated as the app. The bundle on that image is named `Hermes Agent.app`.
  The copy into Applications happens only after the checks. A failed
  check leaves Applications unchanged. An Intel Mac does not download that image. It downloads
  `https://raw.githubusercontent.com/NousResearch/hermes-agent/ae2a81ccc00e9b7c06301523e5bb09608397149c/scripts/install.sh`
  (the commit `v0.23.2` points at, not the tag), checks SHA-256
  `c73dad4dcf7c9ecadb98578e28cc763d23d7be3fa1b513545319038795493214`, and only then runs it with
  `--non-interactive --skip-browser --skip-computer-use`. The `HERMES_*` and `UV_*` variables that script honours,
  other than `HERMES_HOME`, are removed from its environment first. That script still makes its own downloads:
  it then downloads Hermes and its Python packages without pins of its own. The script says
  macOS may ask once to install Command Line Tools. The Dock icon is `~/Applications/Tess Support.app`. The script adds
  that icon to `persistent-apps` once, and a second run does not add it again. When this script installed Hermes on
  Apple Silicon, the icon opens that app with `--profile=tess-support`. On Intel, and when Hermes was already installed,
  the icon runs the absolute path of `hermes` found at install time (`~/.local/bin`, `command -v`, or the copy inside
  the app) as `hermes -p tess-support webapp`. If none is found, the script stops and says so. The version has to meet
  `hermes_requires` (`>=0.22.0`). `webapp.enabled` is set, because `hermes webapp` stays off until it is. The
  code is read from the environment or from `/dev/tty`, then written only to the profile `.env` at mode 600.
  `install.sh --uninstall` (pasted as `curl … | sh -s -- --uninstall`) removes the profile, the icon, and the Dock tile.
  It removes Hermes only when this script installed Hermes and the person agrees. The recorded app name keeps its
  spaces, so `Hermes Agent.app` is the app that is removed. A name this installer does not know is left in place,
  and the marker stays. It never touches Spotify or Tess.
  It then tells them to ask Krish to revoke the code. The ticket named `tess support uninstall`; it is not a `tess`
  subcommand because `tess-command.sh` is signed Tess release content that reaches people only after a promote, the
  installer embeds it byte for byte, and a person who removes Tess first would lose the command. A Support uninstall
  that edits Tess is also the coupling this decision avoids. The profile files are the ones `distribution.yaml`
  lists, the same list `install.mjs` copies, and the piped install downloads each of them from one pinned commit,
  checking a SHA-256 for every file before anything in the profile changes. The pins make an install reproducible.
  After this branch is merged, those pins have to be written again from `main`. A squash or a rebase would not keep the commit they name.
  Whether this support line goes through dev, then beta, then stable promotion is still open. They are copied in the
  shell, one pinned file at a time, not a whole `skills` or `plugins` folder, and not with `install.mjs` or
  `hermes profile install`, because installer scripts may not need `node` and the
  tests never start Hermes. `HERMES_HOME` follows `install.mjs`'s rule: a real install uses `~/.hermes` and refuses
  any other folder inside the login home, a test refuses the login home, and both refuse a symlinked `HERMES_HOME`
  or profile folder.   A reinstall builds the new profile and its Node together in `.tess-support.incoming`, next to
  the live profile, and renames them on the same disk. The installer replaces only what `distribution.yaml` lists
  under `distribution_owned`, plus `.env` and the Node `runtime`. Every other top-level item, including `cache/`,
  `state.db`, `sessions/`, `memories/` and `auth.json`, is carried across. A symlink in that set is refused, the
  same way a symlinked `cache/` is refused. An unsent visit survives, and so does the person's support chat.
  The cleanup trap never deletes `.tess-support.previous`. It removes a `.tess-support.incoming` this run created,
  and if the swap was interrupted it puts the previous profile back before it exits. A profile counts as the live
  one only when it has both `.env` and `distribution.yaml`. A stub is moved aside and the previous profile is
  restored. Uninstall removes the profile and also `.tess-support.previous` and `.tess-support.incoming`. When one
  of those is a symlink, uninstall removes the link and leaves the folder it points at.
  A code that is not one Krish issued, and a Node or profile file that fails its checksum, create no Hermes app,
  no command, and no `~/.hermes`. The command-line sticky profile is
  written only when this run created `HERMES_HOME`. On a later run it is overwritten only while it still says
  `tess-support`. A name the person chose is left alone. The Dock icon passes the profile itself. The desktop
  `active-profile.json` follows the same rule when the icon will open the desktop app.
  *Why:* one paste, Gatekeeper before Applications changes, and the code stays out of shell history and out of argv.
  *Trade-off:* the Dock write is a private preference the script reads back before it adds a tile. An Intel chat
  needs `webapp.enabled`, or the browser chat never starts. The visit's Node is Node.js 26.13.1, the current LTS.
  The script checks that pin against the version's `SHASUMS256.txt`, then checks the download against the same
  SHA-256, and only then unpacks `bin/node` into `profiles/tess-support/runtime/node/`. The official binary links
  only macOS system libraries, so nothing else from the archive is kept. A mismatch leaves the profile as it was.
  A reinstall downloads again only when the pin changes. Uninstall removes the runtime with the profile. The
  profile has no command list to rewrite. The visit plugin resolves this profile's
  `runtime/node/bin/node` (D-110). A `node` on `PATH` is not that binary.
- **D-106 · 19 Nov 2026 · Agent** — A Mac support visit finishes without a shell approval (#121). The profile
  takes a still of the Spotify window (`screencapture -x -l <window id>`) and writes it only to that visit's
  `spotify.png`. It does not record video. `screencapture -V` ignores `-l` and records the whole display, so a
  window-only recording has to wait for a ScreenCaptureKit helper (#128). `mini/` is Swift, which is where that helper
  belongs. Until then a person can still attach their own recording in the chat, and the VPS bot still sends one:
  the Worker and `inbox.mjs` keep the video path. A still is posted on `PUT /v1/support/recording` as `image/png`
  or `image/jpeg`, capped at 5 MB, counted on the same per-token upload budget as a video, stored on
  `support_reports.image`, and deleted with the recording when the report is filed or after 14 days. The person's
  words, the title, the summary and a doctor note are written by the profile plugin tool `tess_save_note`, which
  only creates `words.txt`, `title.txt`, `summary.txt` or `doctor.txt` in the current session folder.
  `doctor.mjs` runs `tess doctor` and saves `doctor.txt` itself. `spotify-window.mjs` is the only capture.
  The shell sentences this decision used to carry were wrong, and D-110 replaces them. There is no command
  list. A command that is not on a list does not stop and ask, because Hermes approves it. The model has no
  shell. The `skills` toolset is off. The model reads the four profile skills with `tess_read_skill` (D-110).
  `skills.write_approval` stays on as a second check. The `vision` toolset is off: an attached chat image
  still reaches the model through `image_input_mode: auto`, which does not need `vision_analyze`.
  *Why:* a visit that asks the person to approve a redirect, or that captures a picture and then throws it away, does
  not do the job the profile exists for. Recording the whole display to get eight seconds of Spotify would show
  everything else on the Mac. Krish's filing agents can see the still.
  *Trade-off:* an existing inbox database needs `ALTER TABLE support_reports ADD COLUMN image TEXT` before a still
  can be stored. Until then a still is answered 503 and a video still stores. A moving bug has no automatic
  recording until the ScreenCaptureKit helper exists. This change does not deploy the Worker.
- **D-107 · 19 Nov 2026 · Krish** — Reviews rotate through the assistant, GPT Sol and assistant Neon, in that order,
  each on the provider with the most usage left and the soonest reset, and a review never uses the model that wrote the
  change. assistant Neon reviews belong in the GitHub `@tess-review` job with the reviewer in full access inside the
  job's sandbox: the throwaway VM, bubblewrap, no GitHub token, and only the job posts. Adding Antigravity to the job is
  separate work. Until it lands, a assistant Neon review runs as a T3 thread with full access (approval-required stalls
  on every tool call) and its findings are posted on the pull request, naming the commit it read.
  *Trade-off:* until then the job's checks (the allowlist, CI green on the exact head, the author check, the stripped
  review copy) do not guard a assistant review. It is a second opinion beside a job review.
- **D-109 · 19 Nov 2026 · Agent** — The GitHub review job can run Antigravity (`agy` 1.5.12, `assistant-neon`) on the
  Google plan (D-107). On Linux with no D-Bus session, including an SSH session on the Dell and a GitHub-hosted VM,
  agy stores that login in `~/.assistant/antigravity-cli/antigravity-oauth-token` and does not use the OS keyring. The job
  process redeems the refresh token at Google before bubblewrap starts, writes a file that holds only the access
  token, its type and its expiry, and mounts that file read-only. The refresh token is never written to disk and never
  enters the sandbox. The access-token file is deleted when the run ends. The job passes
  `--dangerously-skip-permissions` and does not pass `--mode plan`. `GH_TOKEN` is removed before `agy` starts, and
  only the job posts. `machine=mac` and `machine=omarchy` still refuse `provider=antigravity`: Krish chose the GitHub
  path.
  *Why:* D-107 already puts this reviewer in the GitHub job with full access inside the sandbox. The missing piece was
  a plan login a fresh Linux VM can read. A headless run on the Dell with `--dangerously-skip-permissions` logged
  that it auto-approves tool permissions, then exited at once because the throwaway home had no login. The same run
  with `--mode plan` also exited at once, but it never reached a tool call, so plan mode is not used.
  *Trade-off:* inside the sandbox the CLI is allowed to ask for writes and shell. Bubblewrap hides the runner's own
  files and keeps the review copy and the access-token file read-only. It does not stop the reviewer from reading that
  access token or sending it over the network. The token lasts about an hour, and a review that quotes it is refused.
  A signed-in tool turn still needs the one-time login; it was not run here. `GEMINI_API_KEY` and Application Default
  Credentials are refused.
- **D-110 · 19 Nov 2026 · Agent** — A Mac support visit has no shell (#121). D-106 said a command that is not on
  `command_allowlist` stops and asks. That is false. In Hermes 0.22.6, `check_all_command_guards`
  (`tools/approval.py`) approves every command `detect_dangerous_command` does not flag, in manual mode and in
  the deny modes. The allowlist only pre-approves flagged commands. It refuses nothing. A prompt-injected model
  could run `curl`, `node /tmp/…`, `printenv` and `cat .env` with no prompt, and a zsh glob qualifier inside an
  allowed wildcard line runs code. `inbox.mjs issues` feeds the model public GitHub issue titles, and it also
  reads the person's words, `guard.log` and the doctor output.
  The profile turns off the `terminal` toolset, which is `terminal` and `process_manage`, and every other
  toolset that can start a process or write a file. `clarify` stays, because it only asks a question.
  The `skills` toolset is off. `skill_view` searches trusted project skill directories and, when a skill
  declares `deps`, calls `pm.ensure` (`tools/skills_tool.py`, the roots lookup inside `skill_view`, and the
  `deps` loop). `skill_search_dirs` always calls `get_skill_search_roots` with project directories included.
  There is no config key that limits the read to this profile or skips that install. `tess_read_skill` reads
  only `tess-support`, `tess-gather`, `tess-evidence` and `tess-handoff` from this profile, as text, with no
  shell and no install. SOUL.md tells the model to read those four. Hermes omits its skills index when
  `skills_list`, `skill_view` and `skill_manage` are absent (`agent/system_prompt.py`). A profile plugin is
  not allowed to delete those process-global tools, so `tess-visit` registers a scoped replacement whose
  availability check never passes. The hook still blocks the call. `skills.inline_shell` stays false
  (`agent/skill_preprocessing.py`). `tools.tool_search.enabled` is `off`, so the visit tools stay on the
  model's own list instead of behind `tool_call`. The `onboarding` toolset is off, because `setup_beat`
  writes the first-run record. There is no `command_allowlist` and no deny list. The visit is plugin tools.
  Each one runs `subprocess` with an argument list the plugin builds. The model never passes a path or a
  shell string. The plugin picks the session folder. The current visit is one file per Hermes chat,
  `cache/support/chats/<session_id>/session`, so a second chat cannot point the first chat's tools at its
  folder. `tess_ask_consent` records that the question was asked for that chat and that turn, and returns
  the words to show. It does not record a yes. A stored no is final for that visit: asking again does not
  reopen it. Hermes `pre_llm_call` receives the person's own message as `user_message`, the chat as
  `session_id`, the turn as `turn_id`, and `conversation_history` with this turn's message last
  (`agent/turn_context.py`) before the model runs. Consent is granted only when that chat and a later turn
  match the ask, and the message just before the person's turn is an assistant message with no tool
  call whose trimmed text is the question. That is the turn ending on the question. A question sent in
  the same message as a tool call does not count, and neither does a question with a sentence in front
  of it, so a yes meant for an earlier prompt does not consent. The skill tells the model to send that
  question as its own message and end the turn there. The only yes answers are `yes`, `y`, and
  `go ahead`. `ok` and `sure` are a no. Any other reply, once the question was shown, is a no. A yes
  before the question, a yes from another chat, a `/retry` of an older yes, or a question that was never
  shown does not count. The profile sets `display.busy_input_mode` to `interrupt`. The TUI otherwise
  queues a message typed while the agent is busy (`ui-tui/src/app/useConfigSync.ts`) and that queued yes
  would be the next turn. Hermes `post_llm_call` (`agent/turn_finalizer.py`) runs once the turn's final
  text is known, with `assistant_response` set to that text, along with `session_id`, `turn_id`,
  `user_message`, and `conversation_history`. When that text is the question, the plugin records the
  time. A yes whose user message carries a timestamp from `stamp_message_timestamp`
  (`agent/message_metadata.py`) that is earlier than that time is not consent: it was typed before the
  question was sent. The consent file is replaced from a temp file in the session folder (`os.replace`),
  so a reader never sees it empty and a spent yes cannot be reopened that way. A yes lasts five minutes
  and one still. `tess_still` claims it before the capture, by an
  exclusive rename of the consent file from `yes` to `claimed`, so two calls at once cannot both take a
  picture. A failed capture leaves the consent `used`, not `yes`. `used` is final for that visit, the
  same as `no`: asking again does not reopen it, and another picture needs a new visit. Hermes
  `handle_function_call` forwards `session_id` to a plugin tool and not `turn_id`. The ask stores the
  turn id from the latest `pre_llm_call`, which does receive it, and the reply has to be a different one.
  The window
  capture checks `CGPreflightScreenCaptureAccess` and fails with "Screen Recording is not allowed" instead
  of saving a blank picture. The `a2a` toolset is off, and the hook also blocks `a2a_*`, `web_*`,
  `browser_*`, `vision_analyze`, `session_search`, and `manage_connections`. Node is the
  profile's `runtime/node/bin/node`, or `TESS_NODE` when `TESS_TEST=1`. It is never `node` from `PATH`. The
  plugin reads `TESS_SUPPORT_TOKEN` from the profile `.env` and puts it in the environment of the `inbox.mjs`
  report and recording processes only. Tool output is capped and passed through `privacy.mjs` `clean()`.
  If that filter is missing, fails, or times out, the tool returns "(output withheld: the privacy filter did
  not run)" and not the original text. The token string is removed when the filter does run.
  *Why:* the person is not there to approve a shell line, and a public issue title is enough to inject one.
  A tool the model can call is not their permission to take the picture. A broken privacy filter must not
  hand the raw doctor text to the model.
  *Trade-off:* the model cannot run an ad-hoc command when the doctor output is surprising. It can save a note
  and post what it has. This does not change the VPS bot, which still has a terminal. This change does not
  deploy the Worker.
- **D-108 · 19 Nov 2026 · Agent** — The support chat route answers a missing, unknown or revoked token with one JSON
  401: `{"error":{"message":"This support code is not active. Ask Krish for a new one.","type":"authentication_error",
  "code":"invalid_api_key"}}` (#121). The report routes keep their empty 401. *Why:* Hermes builds its error text from
  `error.message` in a refused reply (`agent/api_error_summary.py`), so after a revoke the error carries what to do
  instead of a bare "HTTP 401". Hermes's app may add its own sign-in wording beside it (`agent/error_surface.py` marks
  a 401 as the auth layer); that was not run here. *Trade-off:* none on secrecy. The three cases get the same words,
  so the answer does not say whether a code ever existed. `tools/test-support-mac-chat.mjs` proves the gate side on a
  real chat turn: the next turn after `support token revoke` gets this line and the upstream is not called.
- **D-111 · 21 Nov 2026 · Agent** — GitHub Actions refreshes the assistant reviewer login every four days (#130).
  `.github/workflows/assistant-refresh.yml` runs on a schedule and on `workflow_dispatch` on `main` only
  (`if: github.ref == 'refs/heads/main'`, `environment: assistant-refresh` with deployment branches limited to `main`).
  Before touching assistant, a pre-flight step verifies `CODEX_SECRET_ROTATOR_TOKEN` is set and can read
  `repos/$GITHUB_REPOSITORY/actions/secrets/public-key`, so a missing or expired rotator token never burns the
  live refresh token. It then reads `CODEX_AUTH_JSON`, exchanges the refresh token at
  `https://auth.assistant.com/oauth/token`, checks the new access token was issued by that host and still has at least
  a day of life, and writes the login back with `CODEX_SECRET_ROTATOR_TOKEN`. That token is a fine-grained personal
  access token scoped only to Actions read and Secrets read and write on `Flame119052/tess-music`, stored in the
  `assistant-refresh` environment (not as a repository secret). `agent-review.yml` and branch workflows never see it.
  A review still refuses a login inside its last 12 hours. `node tools/assistant-ci-login.mjs` is only for a broken
  schedule: the copy in `~/.config/tess-assistant-ci` is stale after the first cloud rotation, and uploading it
  overwrites the live secret. This replaces the "renewed by hand" half of D-73. The one-time step left is creating
  the `assistant-refresh` environment (restricted to `main`), creating that fine-grained PAT, and saving it with
  `gh secret set CODEX_SECRET_ROTATOR_TOKEN --env assistant-refresh -R Flame119052/tess-music`.
  *Why:* the access token dies in about ten days, and the Mac is not always on to renew it.
  *Trade-off:* fine-grained PATs expire (at most a year) and need renewing before their expiry date; the pre-flight
  check stops cleanly without rotating if it lapses. GitHub also pauses scheduled workflows after 60 days with no
  repository activity. A transient secret-write failure after rotation is retried three times before deleting the
  temp file, and `concurrency` prevents two refreshes running at once.
- **D-112 · 21 Nov 2026 · Krish** — GitHub reviews may use the provider Zen free (`the provider/*`, no key), Nvidia NIM
  (`nvidia/*`, `NVIDIA_API_KEY`), Sarvam (`sarvam/*`, `SARVAM_API_KEY`), and the extra the provider and Z.ai models
  (#131). Krish confirmed Sarvam is on a free/subscription plan, so it stays inside the plans/free-only rule. Zen free
  is only the four named models (`the model-free`, `mimo-v2.6-flash-free`, `nemotron-3.5-super-vl-free`,
  `big-pickle`). the provider may keep prompts from those free models for training. That is acceptable because this
  repository and its pull request diffs are public. `strong` stays `zai-coding-plan/glm-5.3`, `the reviewer-sol`, and
  `assistant-the assistant-5`. A review receives one connector key, chosen by model prefix, and `the provider/*` receives none. An
  unknown prefix or a missing key refuses the run. `tools/the provider-config.json` holds `$schema` and `providers` only,
  Sarvam's key is `{env:SARVAM_API_KEY}`, and the runner folder may contain only that file and `agents/tess-reviewer.md`.
  *Why:* the remaining connectors Krish already uses in the provider were not on the GitHub job, and handing every
  the provider review both existing keys would put a second secret in a sandbox that only needs one. *Trade-off:* the new
  models are not in `strong`, and their per-review shares are cautious copies of a similar measured model until a
  window is watched. Nvidia NIM and Sarvam need their secrets set on the repository before a live review of those
  models can start.
- **D-113 · 21 Nov 2026 · Agent** — Support chat sends a daily-rotating fallback `x-the provider-session` header and lets
  `inbox/wrangler.toml` switch between two allowlisted the provider endpoints (`go` and `zen`) plus any `SUPPORT_MODEL`
  without updating Macs (#136). Live testing on 21 Nov proved the provider rejects requests missing `x-the provider-session`
  with HTTP 400 (`MissingSessionID`) and accepts any non-empty value. Hermes's custom provider (`tess-gate`) does not
  send that header. The Worker therefore forwards a sanitized client header when present and otherwise generates
  `tess-support-${sha(token_digest + ':' + utc_day)}`, which stays stable within one UTC day for prompt routing and
  rotates at midnight without exposing token bytes, labels, or sequential token ids. `SUPPORT_UPSTREAM` selects
  strictly between `go` (`https://the provider.ai/zen/go/v1/chat/completions`, default when unset) and `zen`
  (`https://the provider.ai/zen/v1/chat/completions`), validated before any D1 cap is spent (any unknown value fails
  closed with 503). `chatBodyOk` checks only model-name syntax while `chatPayload` still substitutes `SUPPORT_MODEL`
  unconditionally upstream, so changing `SUPPORT_MODEL` never 400s Macs whose installed profile still names an older
  model. *Why:* unblocks live Mac support chat against the provider and allows switching between Go and free Zen models
  from Cloudflare alone. *Trade-off:* `go` stays the committed default in `inbox/wrangler.toml` until `zen` +
  `hy4-flash-free` is live-tested with `OPENCODE_GO_API_KEY`; a `wrangler deploy --var` override is temporary and
  reverted by the next plain deploy unless also committed in `inbox/wrangler.toml`.
- **D-114 · 21 Nov 2026 · Agent** — Tess Support can be offered to one Mac without a code to type (#137). Krish invites a
  Mac by its 32-hex Tess install id (`node tools/reports.mjs support invite add <id> "<label>" [--hours N]`, 72 hours by
  default and 168 at most). D1's new `support_invites` table holds only `SHA-256(install id)`, the label, the expiry and
  the claim/revoke times — never the install id and never a token. `POST /v1/support/invite/check` answers exactly
  `{"invited":false}` or `{"invited":true,"invite_id":N}`, with no label and no token; `POST /v1/support/invite/claim`
  mints `tess_` + 32 random bytes in the Worker, stores only its SHA-256 in `support_tokens`, and returns it once with
  `Cache-Control: no-store`. Both statements run in one D1 `batch()`, an insert of the token conditional on the open
  invite and an update of the invite conditional on that insert, and the token is returned only when both report one
  changed row. Every miss — wrong install id, expired, revoked, already claimed — is the same 404. Both routes share
  `env.LIMIT`, keyed by a salted hash of the caller when `SALT` is present (and the raw IP only if `SALT` is missing;
  the limiter binding does not persist keys), and a 2 KB body cap. `tools/release.mjs` publishes a signed copy of
  the already-public `support/mac/install.sh` as `dist/support-install.sh` + `.sig`, and pins its SHA-256 as a
  URL-less `support-install <sha>` line in the signed `components.txt` (the parts loop skips it, so no Mac downloads
  it as a part), so an invited Mac refuses an older signed copy replayed by a stale mirror. `installer/updater.sh` drops
  the main `.installing` lock before checking for an invite (so a
  waiting dialog never blocks `wake.sh` or updates, and finishing never deletes another run's lock) and uses its own
  `.support-invite.lock`, checking after the 20-minute parts check only when the Mac has no
  `~/.hermes/profiles/tess-support/config.yaml`. The dialog is `{"Not now", "Install"}`, default Install, `giving up
  after 900`. Not now writes `state/.support-invite-asked-<id>` and claims nothing; a timeout or a dialog that could not
  be shown writes nothing and asks again; Install downloads and verifies the signature before claiming, passes the
  token only in the installer's environment, unsets it immediately, and never logs it. A failed install says files may
  have been partly set up. Nothing here reads or writes `Spotify.app`.
  *Why:* the code-in-a-message path needs a private channel and a Terminal paste, and every extra step is a way for a
  person to leak a token or give up. An invite is authorised by a value only that Mac holds, is invisible to everyone
  else, and cannot survive the person's own refusal.
  *Trade-off:* the install id is a report identifier, not a secret, and the claim is authorised by that id alone: anyone
  who has seen it (a report, `reports.mjs show`, a pasted doctor report) can claim an open invite before the Mac does.
  Keep invites short (`--hours`), and if `support invites` shows `claimed` but the person never saw the dialog, revoke
  the label's token at once. `support invites` + `support invite revoke` close one that is still open. The updater's
  invite check rides the parts check, so a Mac whose parts download is failing sees the invite only once that recovers.
- **D-115 · 21 Nov 2026 · Agent** — A support visit records a **short silent clip of the Spotify window only** through a
  dedicated ScreenCaptureKit helper, `mini/TessRecord.swift`, shipped as the signed `record` release part and installed
  at `runtime/bin/tess-record` (#128). `screencapture -V` is never used: it ignores `-l` and grabs the whole display.
  The helper resolves the window from `SCShareableContent` by window id — a bogus id or a non-Spotify window exits
  nonzero, so nothing can degrade into a full-screen capture. Clips are h264 `.mov`, capped at ten seconds, with no
  audio track at all. Consent for a clip is a **separate lane** from the still: its own question, files
  (`consent-video.txt`, `consent-video.held`, `question-video-sent`), and affirmative set (`yes`, `y`, `go ahead` only).
  A still yes never runs a clip, a clip yes never runs a still, a failed run still spends the consent, and the same
  five-minute expiry and atomic-claim rules apply. The installer fetches the recorder's SHA-256 from the stable
  channel's signed `components.txt`, verified with the release public key by the pinned Node it already downloads — the
  same trust the updater gets from `tess-verify`, with no second verifier binary to bootstrap. A channel too old to
  carry the part simply leaves the visit still-only. *Why:* #128 needs video evidence for layout bugs a still cannot
  show, and the privacy cost of video demands a second, explicit opt-in rather than widening the still consent.
  *Trade-off:* ScreenCaptureKit needs macOS 12.3+ for window capture and 13+ preferred; the helper targets 13.0 like
  Tess Mini. Intel and Apple Silicon share one universal binary signed in `tools/release.mjs` beside the Mini.
- **D-116 · 22 Nov 2026 · Agent** — The Tess Support invite is shown as a **native Liquid Glass card**, not an AppleScript
  dialog and banners (#148). `mini/TessInvite.swift` is a small universal SwiftUI/AppKit helper (macOS 13+, no
  dependencies, signed as `music.tess.invite`) that ships as the signed `invite` release part and is installed by the
  updater to `Tess/bin/tess-invite`, with the same checksum, doctor-validate and rollback as the other parts (a first
  install the doctor rejects is removed, so a rejected binary is never used). The card matches the What's New sheet, and
  its words have no technical terms: "Personal invite from Krish / Want a hand with Tess? / Add a private helper you can
  click anytime Spotify looks off", three rows (fixes things with you, always asks first, stays out of your way),
  buttons **Not now** and **Add Tess Support**. `ask` reports by exit code only: 0 install, 1 not now, **2 closed with ×
  or Escape, timed out, or could not be shown, which never spends the invite**; any other code (a crash, a file that
  cannot run) is also not an answer and the updater asks with the old plain dialog instead, so a broken card cannot hide
  an invite. `progress --status-file` shows "Setting up Tess Support…" and moves the same card to "You're all set!"
  (Done 1, Open Tess Support 0) or "Couldn't finish setting up" (Close 1, and it never claims nothing was changed) when
  the updater writes `done` or `failed` into a one-word file written beside-and-renamed. The card starts only after the
  invite is claimed and a token exists, immediately before the installer, so a failed download, a bad signature, a 404
  or a 503 never leaves it spinning or promising an install. **The card never sees the token, the install id or the
  invite id**: none goes in argv, and every start runs `env -u TESS_SUPPORT_TOKEN`; the order (download, `tess-verify`,
  `components.txt` SHA pin, claim, `TESS_SUPPORT_TOKEN="$tok" sh support-install.sh`), the separate `.support-invite.lock`
  (the update lock is still never held during any UI), the `TESS_TEST` overrides and "never touch `Spotify.app`" are
  unchanged. A Mac that does not have the card yet keeps the old dialogs and banners word for word. `--snapshot` renders
  every state to a PNG with no window, and `--check` lets the updater test a download before it is put in place. The
  release workflow also builds `dev` when `support/mac/install.sh` changes, so a D-105 pin commit is no longer skipped.
  *Why:* the invite is the first thing an invited person sees from Tess; a grey system alert with a few lines of
  technical wording reads as a scam, not a gift. *Trade-off:* the updater now runs a downloaded binary (once, with
  `--check`) before installing it; it is already pinned by the signed parts list and its SHA-256, the same trust as Tess
  Mini and the patcher.
- **D-117 · 22 Nov 2026 · Krish & Agent** — Tess Support on invited Macs runs **inside Spotify's own UI as a Liquid Glass
  chat popup** powered by **Pi's official standalone binary (`v1.6.0`)** stripped to the bare minimum, instead of
  downloading Hermes's 1.55 GB desktop DMG (#153).
  - **Download size:** `pi-darwin-arm64.tar.gz` is **45.90 MB** (`pi-darwin-x64.tar.gz` is **48.29 MB**), pinned by
    official `SHA256SUMS`, plus Tess's signed `support-kit.tar.gz` (~15 KB: `SOUL.md`, `tess-visit.ts`, the four
    support `SKILL.md` skills, `privacy.mjs`, `triage.mjs`) and optional `tess-record` (~0.5 MB). Total fresh download
    is **~46.4 MB** (~74 seconds at 5 Mbps, ~4 seconds at 100 Mbps), down from 1,587 MB (~42 min at 5 Mbps). No Node.js,
    no Python, no Electron, no Xcode tools, and never touches `~/.hermes` or `/Applications`.
  - **Stripped bare-minimum runtime with standard investigation tools:** `Tess Mini` (`mini/TessMini.swift`) lazily
    spawns `pi --mode rpc --no-session --tools +grep,+find,+ls,-write,-edit --no-extensions -e tess-visit.ts --no-mcp
    --no-skills --no-prompt-templates --no-themes --no-context-files --no-approve` with `PI_CODING_AGENT_DIR` isolated
    to `Tess/support/current/agent` and `PI_OFFLINE=1`. Standard read-only investigation tools (`read`, `grep`, `find`,
    `ls`, read-only `bash`) stay enabled alongside our 14 `tess_*` visit tools (including `tess_still`, `tess_record`,
    and `tess_amend_report` via `PATCH /v1/support/:id` scoped to the same token). `tess-visit.ts` blocks `write`/`edit`,
    secret paths, and destructive/write shell commands in `tool_call`, enforces separate still/video user-message
    consent lanes via `input` + `turn_end`, and scrubs all `tool_result` outputs through `privacy.mjs`.
  - **In-Spotify UI & isolation:** All `/support` and `/support/chat/*` routes on `127.0.0.1:38411` require both
    `Origin: https://xpui.app.spotify.com` and Mini's per-launch random token (`MiniGate.swift`). `TESS_SUPPORT_TOKEN`
    lives in `chmod 600` `Tess/support/token` and enters only Pi's process environment—never Spotify's page. Uninvited
    Macs see zero UI, zero buttons, and download nothing. Invited Macs see the Liquid Glass invite + live MB/speed/ETA
    progress bar right inside Spotify, which transitions directly into the floating Liquid Glass chat popup.
  *Why:* a 1.55 GB download fails the 5-minute slow-internet bar, and a separate macOS window fights Spotify's focus and
  Spaces. Pi's official standalone binary gives us an audited ~46 MB single-file runtime with native TypeScript
  extensions, strict `--no-builtin-tools`, and JSONL RPC streaming straight into Spotify's Liquid Glass theme.
  *Trade-off:* Tess Support chat requires `Tess Mini` to be running on localhost (standard on every Tess Mac). `support/mac/`
  stays intact for reference and existing Hermes sandbox tests.
- **D-118 · 23 Nov 2026 · Agent** — Keep Spotify's SVGs attached and hide them with a Tess mark. Draw Tess's icons
  beside them so React can still update and remove its own nodes (#161). Cap Support command replies below 4 KiB and
  report the loader's version so a cached bundle cannot fill Mini's request buffer (#162). Reserve the artist hero
  for the overview. Discography uses Spotify's sticky title and filters, with Tess styling on list release headers
  (#163).
- **D-119 · 23 Nov 2026 · Krish & Agent** — Budget about 5,000 tokens per Support model call. The daily caps
  are 200 calls and 1,000,000 tokens per person, and 600 calls and 3,000,000 tokens across all testers (#165).
  A newly opened Spotify chat skips settled events. A running chat resets its event cursor when Mini's
  launch token changes or its sequence drops. Reset waits for Mini to discard the old conversation before
  syncing the cursor (#166, #168). Support guides the person through macOS's Quit & Reopen prompt and asks
  for capture consent again if restarting Mini cleared the visit (#168).

- **D-120 · 23 Nov 2026 · Krish** — Moved the hosted AI review engine, the 7 provider logins, the 4-day `assistant-refresh`
  schedule, and the usage-snapshot publishers into the shared public hub repo `Flame119052/agent-review` (#169).
  `tess-music` keeps only the ~25-line caller connector (`.github/workflows/agent-review.yml`), its repo-specific
  rules (`.github/review.json`), and `AGENT_REVIEW_DISPATCH_TOKEN`. *Why:* all of Krish's repos can share one set of
  provider logins and one assistant refresh schedule (two repos refreshing the same ChatGPT login invalidate each other),
  while public repos keep unlimited free GitHub Actions minutes and private repos route to Krish's online machines
  (`mac` → `omarchy` → `vps`).
- **D-121 · 25 Nov 2026 · Krish & Agent** — Replaced the plain system alert for macOS App Management (`tess-patcher`
  blocked with exit code 3) with a prominent floating Liquid Glass permission card (`tess-invite permission`, tool
  version 2) plus gentle non-nagging re-prompting in `installer/updater.sh` (once right after a Mac upgrades to
  `tess-invite 2` via `.perm-card-v2-*`, then at most once every 3 days via `4320` minutes on `.reapply-tried-*`),
  and guarded `tess_post` in `support/pi/tess-visit.ts` so a visit cannot submit a second report once `lastReportId`
  is set. *Why:* a non-technical tester can miss or dismiss a small grey system alert and remain stuck on stock Spotify
  for the rest of that Spotify version because `.reapply-tried-<version>` previously suppressed retries; guiding them
  straight to App Management with a persistent corner companion card and `"I turned it on — Apply Tess"` closes the
  loop without nagging, while refusing duplicate `tess_post` calls stops Support from filing two reports in one chat.
- **D-122 · 27 Nov 2026 · Krish & Agent** — Added a dedicated `TESS_SUPPORT_ACTION=install` fast-path in
  `installer/updater.sh` ahead of `$LOCK`, `reapply`, and the parts update loop, guarded every early return in
  `fetch_components` / `check_support_invite` so failures write `failed` to `.support-invite-status` (instead of leaving
  `"Checking invite…"` stranded), kept the final `done`/`failed` status file on disk for in-app polling, tracked the
  spawned installer `Process` plus 90-second stale-file auto-recovery in `mini/TessMini.swift`, and added a 45-second
  stall guard at `progress <= 0.02` in `theme/Tess/src/core.js`. *Why:* an in-app Support install used to share the full
  background updater run; if `.installing` was held or an early download/check returned before `invite/claim`, the initial
  `"Checking invite…"` status never updated or cleared, leaving the card spinning indefinitely.
- **D-123 · 12 Dec 2026 · Spotify sizes its own rows (#200).** A banner above navigation moves
  the library and page to the third row. Forcing that row to zero height hid both while the
  search and playback controls stayed visible. The fixed player already leaves the grid flow.
  Run `node tools/test-content-grid.mjs` after building with Spotify's DevTools port open.
- **D-124 · 24 Dec 2026 · Agent** — Tess always reads whichever `Spicetify.Player` is there now and never keeps a copy
  (#220). The wrapper swaps that object for a new one when Spotify's code has loaded, and only the new one is told about
  songs. Since #200 Tess starts after 8 seconds at the latest, so on a slow start it kept the old one: progress and pause
  worked, but title, artwork and lyrics stayed blank until Spotify was reopened. Tess also points the wrapper at Spotify's
  player when it never finds it, and checks four times a second for a song the wrapper did not announce.
  Lyrics, song video and missing covers asked for before Spotify can answer are asked for again once it can.
  *Replaces* the one-time connection proposed in #221. Check: `node tools/test-live-player.mjs`.
- **D-125 · 24 Dec 2026 · Agent** — Uninstall removes Tess only once Spotify is seen to be clean (#226). It used to ignore
  a failed restore, print "Spotify is back to normal" and delete the safety copy, which left a changed Spotify and nothing
  to repair it with, for example when macOS App Management blocked the change. Now it waits for Tess's own runs to end,
  closes Spotify, puts back the copy for exactly that Spotify version, and looks at the files afterwards. If they are not
  clean it deletes nothing, starts the helpers again and says what to do. Rescue is unloaded last, because a rescue order
  may have started the uninstall. *Trade-off:* a Mac with no matching copy has to reinstall Spotify first. The lock shared
  with a piped installer is still weak; that is #229. Check: `node tools/test-uninstall.mjs`.
- **D-126 · 24 Dec 2026 · Agent** — A home folder's name in a report runs to the next slash, whatever is in it; when no
  slash follows, the rest of that line is withheld (#230). The installer's status line goes through the filter too, and
  every report is filtered before it is shortened. *Why:* the old filter stopped at the first space, quote or accent, so
  `/Users/<first> <last>/…` left the last name in the report, and a cut made before filtering could drop `/Users/` and
  keep the name. *Trade-off:* a line that names a home folder without a slash after it loses its ending, which is
  sometimes the useful part. *Limit:* the rescue script on a Mac is never replaced, not by an update, a repair or running the
  install line again, so a Mac set up before this keeps the old filter in its rescue reports. Only a first install, or
  one made after uninstalling, gets the new one.
- **D-127 · 24 Dec 2026 · Agent** — When a part of Spotify is missing, failing or late, Tess steps back instead of showing an
  empty piece of itself (#235). With nothing to list, Spotify's own library shows; a failed read keeps the list already on
  screen, and the account's playlists stand in when the library service fails. Tess's one click on Spotify's miniplayer
  button is let through, because catching it again froze the page. Lyrics are cleared only after the player has been empty
  for a second, since it can look empty between songs. Services that arrive after Tess started are picked up within half a
  second. *Changes:* an account with an empty library now sees Spotify's own empty library, not a blank column.
  Check: `node tools/test-page.mjs`, which runs the built theme on a stand-in Spotify page, so it proves the logic and not
  how the real app looks.
- **D-128 · 24 Dec 2026 · Agent** — Tess starts as soon as Spotify's player and the bar are there, and its placement work
  runs only for the changes that affect it (#200, #58). Every placement step says which part of the page it depends on
  (`onDraw(fn, { roots, selectors, attrs })`); a change to the page runs only the matching steps, once per frame, and a
  full pass every 3 seconds is the backup. Only `aria-label` is watched everywhere: watching `style` and `class` across
  the page cost five times what it saved whenever something animated. A step added without saying what it depends on
  still runs for every added or removed element, so say it. While the window is hidden nothing is stored; one full pass
  runs when it is shown. Anything Tess registers once must also be listed under `absent`, because Spotify's services can
  now arrive after Tess. Measured with `node tools/measure-page.mjs` on the stand-in page with the processor slowed four
  times: script while scrolling 381 → 36 ms of each second; the bar when services are late 8.2 → 0.13 s.
  Check: `node tools/test-page.mjs`. Not measured in the real app yet.
- **D-129 · 24 Dec 2026 · Agent** — An artist page shows its still picture at once, and the video fades in over it when its
  first piece can play (#178). *Replaces* hiding the picture until the whole video had been downloaded. Leaving the page
  cancels the download and frees the video. The last few clips are kept in memory (at most 6 and 8 MB) so going back is
  instant. If the video stalls, the still comes back until it plays again. Check: `node tools/test-page.mjs`.
  Real streaming from Spotify has not been tried yet.
- **D-130 · 24 Dec 2026 · Agent** — A playlist you just made shows in Tess's sidebar as soon as its page opens (#185), read
  from the account's own playlist list, because Spotify's library can hear about it much later. Only the playlist being
  opened joins that way, and only when its owner's account id is yours. Spotify's library decides what is saved: when the
  account's list stops listing something, Tess drops it only if it came from that list, and otherwise asks the library
  again. An empty, failed or overtaken answer never clears the sidebar. An empty playlist gets a finished header, and Suggested songs use Tess's row layout
  so long names stay readable (#186). Check: `node tools/test-page.mjs`. The markup was built from Spotify's known class
  names and still needs a look in the real app.
- **D-131 · 24 Dec 2026 · Agent** — The record in the side panel has the same arm as the full-screen one (#183): one
  `createArm` drives both, and the small one works out how far it can lift from the panel's own edges. Only letting go changes playback; an interrupted
  drag puts the arm back. The side record turns
  once every 8 seconds and keeps turning under the pointer. An artist line too long for the panel scrolls as one piece, but
  only when Tess recognises how Spotify built it; otherwise it is left alone. On the library shelf (#188) an item opens as a
  sleeve in place, the full height of the row, and its neighbours move aside instead of being covered; Local Files gets a
  folder on its cover. *Replaces* the 272 px pull-out. Check: `node tools/test-page.mjs`.
- **D-132 · 24 Dec 2026 · Agent** — One check per push (#241). `check.yml` runs for pull requests and for pushes to
  `main`, and a newer push cancels the older run of the same pull request; runs on `main` always finish. Reopening a
  pull request checks it again. The size label uses `pull_request`, not `pull_request_target`: GitHub blocks that on
  public repositories, and we keep it blocked, because it gives a fork's pull request a write token. Pull requests from
  forks get no size label.
- **D-133 · 25 Dec 2026 · Agent** — The page column wins (#268). The side panels are capped; when docking the queue /
  now-playing panel would leave the page under 640 points it floats over the page as a glass sheet, tucked away until
  asked for. The bar sits inside the page column and moves lesser controls into a "More" menu by its own width. All of it
  is CSS and `data-tess-*` marks: Spotify's elements are not moved and its saved panel sizes are not written. Real
  refraction (adapted from archisvaze/liquid-glass, MIT) is for floating controls only. Look awaiting the owner.
- **D-134 · 26 Dec 2026 · Owner** — Quiet, dark and neutral (#268). The owner rejected the first look. No invented colour:
  the window takes the cover's own hue at 25% saturation or less, or none. Controls have fixed sizes and spacing. Glass
  is for the bar, search, open menus and the floating queue only. Side panels are capped only when the page would drop
  under 640 points. *Replaces* D-133's fixed caps and refraction on all floating controls, and the drifting aurora.
  The time-of-day setting now only dims the window after 8 pm.
- **D-135 · 26 Dec 2026 · Agent** — Cover colour belongs to artwork only (#268). A 25% tint still turned the whole window
  brown, navy or olive, so the window, panels, cards and the Dial's card are neutral for every cover and the "Tint the
  window" setting is gone. The full-screen player keeps the cover's colour. The page's edge and the fade under the bar
  are one overlay drawn over the page, not a mask on the scrolling layer, so scrolling costs no extra repaint.
  *Replaces* D-134's tint.
- **D-201 · 27 Dec 2026 · Agent** — Changes after seeing the new look in the real app: Home's filters and a song list's
  column names are no longer pinned (pills ran into the covers, and two glass strips stood on each other); the artist photo
  fills the header instead of standing above a dark block; Spotify's green gives way to white and the cover's colour at
  the variables Spotify keeps it in; Browse tiles hold their cover upright; Spotify's moving-cover button beside Play is
  hidden, being a second picture of the cover. Krish has not judged these yet.
- **D-200 · 27 Dec 2026 · Agent** — No Tess rule may match part of a class name and then go deeper (`[class*="tooltip"] *`)
  (#200). With one such rule in the sheet, Chrome restyles everything inside any element whose class changes, anywhere in
  Spotify. On a stand-in page with 6,000 elements one class change on the window's root cost 127–154 ms and now costs
  about 1 ms. `tools/build.mjs` refuses such a rule. Matching part of a class name on the element itself stays allowed.
- **D-149 · 26 Dec 2026 · Agent** — Tess removes the Support entry points from Spotify and Mini (#256). Mini keeps its player controls and lyric bridge. App Management still uses the existing permission helper.
- **D-148 · 26 Dec 2026 · Agent** — The inbox stops accepting Tess Support requests before the desktop removal ships (#256). Old updaters receive an empty invite response so they clear stale invitations. Existing support data remains subject to the original retention schedule.
- **D-153 · 25 Dec 2026 · Agent** — Wait for Spotify to create its preferences before attempting to put Tess back (#243). A fresh Spotify is stock and usable; consuming the retry before its first launch prevents recovery on the same version. Older failed attempts get one new attempt; known permission blocks keep their original cooldown. The doctor explains when Spotify or its preferences storage is missing.
- **D-154 · 25 Dec 2026 · Agent** — Use the verified downloaded patcher to check Spotify write permissions before asking for ownership (#244). App Management denial is actionable in System Settings; only files owned by another account may enter the signed-bundle ownership path.

- **D-155 · 25 Dec 2026 · Agent** — The health check looks for both stylesheets as well as the wrapper and loader (#228). Missing styles request a signed theme refresh. Stock xpui beside a patched xpui is reported as mixed and can be reapplied by the updater. Without a Spotify location the doctor records absence and does not attempt repairs.

- **D-156 · 25 Dec 2026 · Agent** — One lock rule for installing, updating and removing (#229). `.installing` holds one line naming the run that owns it (`<kind>:<pid>:<start>:<random>`); a run takes it only when that owner is gone, and only the owner removes it. The updater keeps a kernel lock on `.installing.guard` for its whole run, which survives sleep and is released when the last process holding it exits; the installer and the uninstaller take that same lock only for the moment they take the marker, so two runs can never both decide they own it. Before it takes the marker the install waits up to five minutes for a running update to finish, then stops the update helper and the wake check and waits until they are gone, so nothing new starts; if something of Tess's is still running after that, it stops and nothing has been changed. A run notices an updater started by hand, or one that has only just started, by probing that kernel lock and by looking for Tess's own programs, and it never waits on itself or on the shell that started it: the rescue line and `tess repair` run the installer from a shell whose own command line names it. Markers that older versions left are respected without wedging: a three-field line (`<kind>:<pid>:<nonce>`) counts as held while that process is alive and the marker is younger than half an hour, and an empty marker names nobody, so the install and the removal go by the process check and the kernel lock; the updater, which has no process check, still leaves an empty marker alone for half an hour. *Why:* an install could overwrite a live update's marker and delete it on exit, an update could start beside an install, and a person pasting the install line should not be turned away because a routine background check is running. *Trade-off:* a run killed half way is taken over at once, and an older updater started by hand that writes an empty marker and cannot be seen is not noticed.

- **D-157 · 25 Dec 2026 · Agent** — The App Management advice names the terminal app first, then tess-patcher if it is listed (#244). macOS judges the program that asks, so the app the person ran is the one they must turn on; tess-patcher only appears on Macs that already allowed it. The install test again checks, read only, that the exact signing requirement Tess uses accepts the real /Applications/Spotify.app when one is installed.

- **D-158 · 25 Dec 2026 · Agent** — `tess doctor` lets a mixed Spotify try again too (#228). Stock interface files beside Tess's own now clear the reapply marker for that Spotify version and check whether the patcher may write, exactly as a stock Spotify does, so the next update check really repairs it and App Management is named when it is in the way. Only the person's own `tess doctor` run does this; the runs the updater makes leave the marker alone. *Why:* a mixed Spotify was reported as a problem but nothing ever gave the helper a new attempt.

- **D-159 · 25 Dec 2026 · Agent** — A stop order lets an update go cleanly (#229). The updater now cleans up on INT, TERM and HUP: it removes `.installing` only when the line is still its own, and it waits for the patcher that is switching Spotify's interface before it leaves. The patcher runs with those signals ignored, so a stop order sent to the whole process group cannot cut a folder swap in half. *Why:* launchd stops a job by signalling it, and a marker left behind or a swap cut off would leave the next run guessing.

- **D-168 · 25 Dec 2026 · Agent** — Pin `installer/install.sh` by SHA-256 in `tools/check-safety.sh` (part of #92).
  `tools/check-safety.sh` now checks `installer/install.sh` against an approved SHA-256 pin (`check_install_pin`, using
  `shasum -a 256` or `sha256sum`, failing closed on missing files or failed/malformed hash output) and refuses any
  change with a message that the public install line needs its own review and then a new pin. *Why:* trying to catch
  every shell wrapper or spelling in `forwarder_problem`'s awk parser cannot be finished (full paths, shell flags,
  stdin redirects, `${D}`, `\sh`, backticks, `xargs`, etc.), while `installer/install.sh` is a small stub that rarely
  changes. `main`'s `forwarder_problem` stays as a second check for `--forwarder-fixture` and deliberate pin updates.
  The Trust tests label in `.github/workflows/check.yml` was also updated to match the checks it runs. Channel signing
  and moving the loader rollback floor stay open on #92. Check: `node tools/test-forwarder-gate.mjs` and
  `sh tools/check-safety.sh`.
- **D-170 · 26 Dec 2026 · Agent** — Cache-first verified loader, crash-start guard, and same-frame start-up (#200).
  `theme/loader/loader.js` verifies the cached bundle (`tess:bundle`, or `tess:good` when the cached version is marked
  bad) with every existing trust check (Ed25519 signatures on JS, CSS and signed envelope, SHA-256 hashes, channel
  match, per-channel `rev` floor, and `tess:bad` skip) in parallel, runs it at once via blob `<script>` and blob
  `<link rel="stylesheet">` (with an `onerror` fallback to an inline `<style>` holding the same verified CSS), and
  fetches newer releases in the background for the next Spotify start instead of blocking startup up to 3 s. Before
  running a cached copy, the loader writes a small `tess:starting` marker for that version and channel, and clears it
  only once that copy reports ready AND the background check has settled (success, error or offline). If a cached copy
  freezes or crashes the page so neither the watchdog nor the background fetch can finish, the next start sees the
  marker, skips the fast path, fetches first (3 s limit), then prefers a verified `tess:good` of another version, and
  only then retries the cached copy — without marking a version bad from the marker alone. *Trade-off:* quitting
  Spotify before Tess finishes starting costs one slower fetch-first start on the next launch. A first-ever start,
  invalid cache or channel switch still fetches synchronously (up to 3 s) and falls back to `TESS_BASELINE`. `core.js`
  replaces its 100 ms boot poll with a `MutationObserver` on `[data-testid="now-playing-bar"]`, mounts and populates
  `#tess-bar` with zero layout reads in the same frame as Spotify's bar, yields for first paint, and compiles/runs the
  rest lazily in short post-paint slices (`initRest()`, full-res off-thread `toBlob` Liquid Glass lens filters,
  idle-deferred aurora). `home.js` observes `[data-testid="home-page"]` immediately, draws the cached Dial in the same
  frame as Home, fixes the initial `lastRefresh = 0` suppression, and refreshes the ring in place without reshuffling
  surviving slots or jumping selection. Check: `node tools/test-loader.mjs`, `node tools/test-loader-crash.mjs`,
  `node tools/test-loader-perf.mjs`, `node tools/test-startup.mjs`, and `node tools/test-page.mjs` (plus real-app
  verification on macOS before shipping).
- **D-169 · 26 Dec 2026 · Agent** — Every Tess part updates from Spotify's own events in the next drawn frame (#279).
  The library sidebar, full-size shelves, playlist page, player, queue and Home follow the events Spotify already sends
  (library, rootlist, playlist and player), change only the rows that changed and keep their nodes, scroll position,
  hover, open shelf and running animations. While the window is hidden or offline nothing is read or drawn; showing the
  window or coming back online catches up, and slow backups (60 s for library/rootlist, 60 s for a playlist page, 30 s
  for the player) only catch an event Spotify did not send. A deleted playlist is remembered so an older answer cannot
  bring it back, and only an explicit add clears that. A playlist moved into or out of a folder updates its folder
  membership; the flat timeline looks the same because it sorts by pinned and recent, so the move is tracked in the
  data. Tess does not listen to `LibraryAPI update_item` without a URI, because Spotify can then lose the account's
  hearts. A loaded song whose title, artist or artwork is still empty is checked every 250 ms while it plays in a
  visible window, for up to ten seconds; the 2 s backup takes over after that, and idle, paused and hidden windows do
  not poll. *Trade-off:* the event names are from Spotify's stand-in and have not been tried against the real app yet.
  Check: `node tools/test-page.mjs` (every event is measured at normal and 4× slowed CPU on the stand-in page, which
  proves the logic and timings there, not the real app) and `node tools/test-live-player.mjs` (late song details and
  hidden or paused windows).
- **D-136 · 26 Dec 2026 · Agent** — Faults seen in the owner's app that the stand-in missed (#268). Spotify's controls
  carry their own glyphs, 48px tab floors, subdued greys and a pulled-out tab strip; the stand-in now carries them too.
  Tess hides every Spotify glyph in an icon-only button, not only the first. Dial records show their picture at full
  strength, set apart by size, ring and marker instead of dimming. The queue's close button is 28, the tabs' height.
- **D-171 · 26 Dec 2026 · Agent** — Nothing on the Dial is drawn across a cover (#268). The ring sits above the spinning
  record, whose shadow had turned across the covers; the covers' own drop shadows reach only downwards, because twelve of
  them sit a few points apart; the white pointer moved just above the selected cover, which had it on its picture. The
  check reads every cover against its picture at two angles of the record, on a full ring of twelve. Tess also marks a
  button whose glyph it replaced, so a fresh Spotify glyph (Home, on Home) stays hidden even while scripts are paused.
- **D-172 · 25 Dec 2026 · Agent** — The full-screen queue is one row of covers holding every song Spotify hands over,
  played to the left of the one playing and coming to the right; it scrolls, and a click plays that song (#173).
  *Replaces* the fan of seven covers, where a click pressed Next or Previous once per step, and a written list that was
  never visible. Spotify 1.3.14 has no `Spicetify.Queue`, so upcoming songs come from the player's `getQueue()` and
  played ones from its state, both read in `queueNow()`. A song ahead is reached with `skipTo`; the player has no way
  to skip backwards to a given song, so a played one starts the same list again from there, and one that was never part
  of the list (added by hand, Autoplay, the DJ) plays on its own. With the DJ on, the row shows whatever it has lined
  up and Spotify's "The DJ doesn't have a queue" card is hidden; with nothing lined up the card stays and the row says
  so. Check: `node tools/test-page.mjs`. Clicking and the DJ have not been tried in the real app.
- **D-173 · 25 Dec 2026 · Agent** — Pressing Video on the Now Playing panel's cover also turns "Animated artwork in the
  Now Playing panel" back on, because the press would otherwise change nothing (#196). Spotify 1.3.14 also has no
  `Spicetify.GraphQL.Request`, so song and artist video lookups go through a small `ask()` that falls back to
  Spotify's own `Platform.GraphQLLoader`. That lookup is a commit of its own, to be dropped when #264's
  `TessLink.graphql` lands. Check: `node tools/test-page.mjs`.
- **D-150 · 25 Dec 2026 · Agent** — Related music videos in the side panel size to how many there are (#192): one fills
  the panel, two share it, three or more show two with the next peeking in and scroll; a row with none is hidden.
  Spotify gives every card a fixed 210 px, which left the hole. The row is found by its `data-video-preview-card`
  cards, so it works in any language. *Replaces* PR #215, which matched the English label. Check:
  `node tools/test-page.mjs` (on a copy of Spotify's markup and rules). Not tried in the real app.
- **D-143 · 25 Dec 2026 · Agent** — An artist page is one surface down to the bottom (#184). Every block under the header
  is the same dark glass card tinted from the header photo, instead of Spotify's shelves on black. The About the artist
  card takes its colour from its own photo and shows six whole lines of the biography; the details sheet shows all of
  it, keeps each photo uncropped over a soft copy of itself, and sets the figures out as tiles. Spotify 1.3.14 gives the
  card and sheet no stable names, so they are found by their shape, read from the installed app; they still need a look
  in the running app. A dark header is dimmed less on scroll, so the lower page does not read as black. The chosen
  Photo/Video pill keeps its white fill against the older rule that clears radio groups for Spotify's zoom setting.
  The artist video asks Spotify's own loader when Spicetify has no `GraphQL.Request` (#259). Check:
  `node tools/test-page.mjs`.
- **D-138 · 25 Dec 2026 · Agent** — With no song, the player is empty and says so (#246): "Nothing playing", a Play
  button, a plain disc, nothing to save, and Tess asks Spotify nothing about it. Spicetify reports "playing" at a position
  of decades in that state, so "playing" now also needs a song. Readable text is decided by rule, not button by button:
  what Tess repaints dark gets light text (Spotify's light colour sets get dark values inside Tess's surfaces), buttons
  over an artist picture carry their own dark glass, the artist's name is picked from the part of the picture really
  behind it, and a pale playlist or album header turns its words dark. The settings-only radio rule had been wiping the
  selected pill of the Photo/Video switch. Check: `node tools/test-page.mjs` measures contrast from screenshots. Spotify's
  own save-check error could not be traced to Tess in the source and still needs a look in the real app.
- **D-139 · 25 Dec 2026 · Agent** — The same rule for the shared surfaces (#246), kept in its own commit so the shared
  redesign (#268) can take it or replace it: a wash colour lighter than 135 of 255 is scaled down keeping its hue, the
  full-screen player's shade deepens for a pale cover, glass that carries words is dimmed, Home is centred beside the
  search field, and the Dial keeps a gap between its words and its ring. Check: `node tools/test-page.mjs`.
- **D-151 · 25 Dec 2026 · Agent** — Spotify's own miniplayer wears the same face as Tess's floating one (#174): art, the
  line being sung, and the controls, as a tile or a strip. Spotify's miniplayer button opens Spotify's window again
  instead of being sent to the floating one; Tess's own button still opens the floating one. The face sits over
  Spotify's view in a shadow root, so neither side's styles reach the other, one press shows Spotify's own controls,
  and a video or advert is left uncovered. Tess hides both places Spotify offers that window (its bar, and the cover in
  the side panel), so the panel's cover carries the button again. *Why.* Spotify builds that window itself, so restyling its inside would mean
  chasing hashed class names. Check: `node tools/test-page.mjs`. Not tried in the real app.
- **D-144 · 25 Dec 2026 · Agent** — The column header over a song list has nothing behind it at rest, and once stuck is a
  rounded piece of glass inset from the page edges, not a dark bar from edge to edge (#182). The songs under it are
  blurred to colour, and the columns do not move. Check: `node tools/test-page.mjs`.
- **D-174 · 25 Dec 2026 · Agent** — The Dial on Home lays itself out by its own width, not the window's (#266). With
  both side panels open Home is narrow while the window is wide, so a window rule never fired and the ring covered Play.
  Words and ring sit side by side while both fit; otherwise the ring goes underneath and the Dial grows taller. Check:
  the four "points wide" cases in `node tools/test-page.mjs`.
- **D-166 · 25 Dec 2026 · Agent** — All Spotify access moves behind one module, `theme/Tess/src/link.js` (`window.TessLink`),
  bundled first into `theme/Tess/theme.js` (#247). Every function returns a defined fallback when Spotify is not ready or
  throws (`false` for actions/booleans, `0` for numbers, `''` for paths, `[]` for queue lists, `null` for async reads so
  callers tell "unavailable, retry later" apart from a genuine empty answer) and never throws into Tess. Player state is
  honest: with no song loaded, `isPlaying()` is `false` and `getProgress()` is `0` instead of Spicetify's `true` and
  current clock time. Check: `node tools/test-link.mjs`.
- **D-167 · 25 Dec 2026 · Agent** — Queue, GraphQL, and notifications use Spotify's own APIs first and Spicetify as a
  backup (#259). On Spotify 1.3.14, Spicetify's late webpack step fails before setting `Spicetify.Queue`,
  `Spicetify.GraphQL.Request`, or `Spicetify.showNotification`, silently emptying the queue, videos, search, and toasts.
  `TessLink` now reads `Platform.PlayerAPI.getQueue()` (`queued` before `nextUp`, normalized to `{ uri, uid, title, artist,
  image, queued }`), subscribes poll-free to `PlayerAPI.getEvents()` (`queue_update` and queue-changing `update`), runs
  GraphQL through `Platform.GraphQLLoader`, and posts toasts through `Spicetify.Snackbar.enqueueSnackbar`. The stand-in
  page (`tools/page/spotify.js`) defaults to this real 1.3.14 shape so regressions cannot hide behind Spicetify's old
  wrapper globals. Check: `node tools/test-link.mjs` and `CHROME=/usr/bin/chromium node tools/test-page.mjs`.

- **D-175 · 26 Dec 2026 · Agent** — One startup and one player subscription for the integrated theme (#200, #279).
  D-170's verified copy supplies the first bar, so there is no separate snapshot of the previous song (#218).
  Keep the live wrapper lookup from #220 and use Spotify's update events to refresh the existing controls.
  A second writer to the wrapper's song state (#221) could race the wrapper when it finishes loading.
  The shared module from #247 replaces D-173's temporary query helper. Its queue snapshot keeps Spotify's
  original items, including repeated track IDs, so a click can skip to the chosen occurrence. The player already
  listens for queue changes. Adding another listener would read the queue twice.
- **D-176 · 26 Dec 2026 · Agent** — The picture and the text each have their own space (#268). This supersedes
  D-143's coloured cards and the part of D-138 that put names over the artist image. The artist photo or video
  scrolls with the header. The playlist collage has its own column and the artist tiles have captions below.
  On the expanded shelf the playing title stays green against a neutral spine. In full screen the resting
  marquee ends between words. Its mask uses layout pixels even while the opening animation scales the text.
  The moving Dial uses its own width with enough room above for the pointer.
  The optional snow from #262 stays out because it schedules frames even when playback is paused.
- **D-177 · 26 Dec 2026 · Agent** — Word highlights preserve the original line (#2). Use Spotify's syllable
  times when they match the text and run in order. With only line timing, estimate word starts over the line.
  Unsynced lyrics remain plain. The visible side panel can wake at the next word while a song plays.
- **D-178 · 26 Dec 2026 · Agent** — The Chrome checks close finished tabs so earlier pages cannot keep drawing
  during later measurements. The grid fixtures can run with `node tools/test-content-grid.mjs --stand-in`.
  The glass maps keep their full resolution and reuse the identical pixels along each straight edge (#200).
  Their SVG filters live in a Tess-owned element so a late encode cannot queue a second page layout on show.
- **26 Dec 2026 · Shared listening score (#191, #181).** Replay a bounded tail of the existing account's
  listening store on demand. A small online predictor improved reciprocal rank from 0.404 to 0.415 in
  the generated holdout. Keep explicit hides and DJ limits outside it, and freeze the sidebar between
  intentional refreshes. The phone retains its standalone shelf rules. Desktop adds the same evidence
  to every surface before the Dial balances its covers. Clearing the listening record keeps hides, because
  they are choices and not history. See [measurements](algorithms.md#predicting-the-next-play).
- **26 Dec 2026 · Keep the Tess DJ set local (#191).** Spotify can expose a queue without a reliable way
  to remove exactly one occurrence of a song. Plan locally and play one track at a time. Yield to personal
  additions, a manual selection or Spotify DJ. If the native queue cannot be checked, stop. The related
  artist lookup can use the player’s current artist and Spotify’s own results only. Test native transitions,
  autoplay and optional related artist data in Spotify before shipping.
- **27 Dec 2026 · Keep one path through consecutive Tess DJ sets (#310).** Spotify’s single plays lose
  earlier songs. Keep confirmed DJ choices and a position in memory from Start to Stop. A persistent
  second history would survive longer than needed. Show the tentative picks in the existing queue
  view without putting them into Spotify’s queue. Handle media key events delivered to the page.
  Replacing the client’s system media handlers would leave no reliable way to restore them.
- **27 Dec 2026 · Keep twelve-song arcs and join them (#310).** One long fixed playlist would delay
  the effect of skips and replays. Use the existing local scores, artist transitions and optional
  metadata to replan unplayed music. Skip a poor discovery match even if that means fewer discoveries.
  Measure the [trade-offs](algorithms.md#tess-dj) separately with and without audio data.
- **27 Dec 2026 · Give discoveries time to grow (#310).** Keep up to 96 discovery outcomes in the
  existing erasable account store. A later Radio queue may have no trace of yesterday’s song. Retain
  enough local detail to try a good one again in a day or two, then once more after three days. Keep
  one slot for returns so they cannot crowd out new music. Use quick skips, share heard, saves and
  deliberate replays to adjust the next choices without asking Spotify about past listening.
- **27 Dec 2026 · Keep the bounded predictor for this draft (#191).** An extra 32 generated listeners per
  pattern improved top-five hits by 2.94 percentage points on average. Playlist hoppers lost 1.43 points.
  Measure real behaviour before expanding it. There is no fit at launch or before 24 choices.
- **27 Dec 2026 · Keep the playing song visible on Home (#191).** Start with a player shortcut even without
  a context. Skip duplicate pictures down the ranked list, including other sizes of the same Spotify cover.
  Apply direct and row hides across all four recommendations. Store these decisions by account.
  Clearing listening history does not reset them. The sidebar owns the one shared tracker.
- **D-160 · 25 Dec 2026 · Agent** — Mini freezes progress when Spotify stops, accepts artwork only from the current request, and opens the registered Spotify bundle (#231). Polls are serialized and the current track and artwork belong to the main thread. Patcher restarts use the configured bundle instead of a hard-coded path.
- **D-202 · 26 Dec 2026 · Agent** — A failed artwork download tries again after 2, 4 and 8 seconds and then stops for that track, and Mini never sends play, next, previous or seek while Spotify is closed (#231). Opening Spotify prefers the `SPOTIFY` path in `updater.env` when that app exists and its bundle id is `com.spotify.client`, otherwise the registered app. *Why:* one failed cover used to leave the artwork blank for the whole song, and a control click could make macOS start a different Spotify copy.
- **D-203 · 26 Dec 2026 · Agent** — The health inbox accepts one optional blank-player boolean (#220). An absent sample stays unknown, and yes and no are stored separately. The schema changes before the inbox deploy so old reports can keep arriving during the rollout.
- **D-147 · 25 Dec 2026 · Agent** — Health report intake and display share their text filter outside Support (#56). Table fields are flattened to one line while the report body retains its structure.
- **D-146 · 25 Dec 2026 · Agent** — Stopping rescue checks the recorded order window and matches the Tess path literally (#116). If the process record cannot be verified, the command leaves the process group alone.
- **D-204 · 25 Dec 2026 · Agent** — The workflow guide records the pause on hosted reviews (#71).
  CI and the existing review gates still apply. A review by a different provider arranged by the
  coordinating agent counts during the pause. The repository owner decides merges. The shared hub owns hosted jobs and machine watcher routing (D-120).
- **D-205 · 25 Dec 2026 · Agent** — Copy the current dev, beta, and stable update files to one `tess-parts`
  Static Assets project on `updates.janus.ing` (#248). Release jobs upload one complete snapshot after publishing to
  GitHub, with uploads off until enabled. The upload contains only allowlisted files named by content hash.
  Channel lists stay on GitHub because their signatures cover release contents while GitHub controls promotion.
  *Why.* Direct file requests leave the inbox's Free Worker quota available for reports and rescue. Cloudflare
  can cache each immutable file for a year. A hostname-specific security rule makes the public address GET-only.
- **D-206 · 26 Dec 2026 · Agent** — Build the entire player beside Spotify and flush its files before switching (#229).
  Apply, restore and the signed swap command share the directory lock and exchange. Missing destinations use a
  no-replace rename. Only explicit lack of support permits the older two-step swap, whose recovery still runs first.
  This keeps the original available during an interrupted copy or a rejected overlay.
- **D-207 · 26 Dec 2026 · Agent** — Compare lock start times in UTC with a fixed locale, check for playback again
  after waiting, and keep the previous helpers until replacements are ready (#229). The updater can recover the
  previous verifier even if a process died while moving the patcher. A failed safety copy leaves the retry available.
- **D-208 · 26 Dec 2026 · Agent** — Leave temporary and quarantined Spotify bundles alone (#51). A working player
  keeps its existing health result and continues receiving helper updates. The installer checks both Resources
  and an existing Apps folder before deciding whether ownership is relevant (#244). The runner tests real write
  denials without changing ownership or using elevated privileges (#28).
- **D-209 · 26 Dec 2026 · Agent** — Filter encoded home paths and email addresses before storing health fields (#112).
  Search a bounded decoded copy and retain the original safe text so versions, counters and hashes survive.
  Support intake remains closed. The change only applies to incoming reports.
- **D-210 · 26 Dec 2026 · Agent** — Run the complete Go suite on macOS and exercise upgrades from pinned 0.2.22
  scripts in a scratch home (#227). Theme selection and release policy stay with the release work.
- **D-211 · 26 Dec 2026 · Agent** — Doctor repairs respect the updater's channel revision and install lock (#228).
  Check both patcher executables before replacement, keep the current verifier on failure and leave the updater
  in place until its replacement has passed syntax checks. Validation alone never downloads a replacement.
- **D-212 · 26 Dec 2026 · Agent** — Require nonempty regular executables for the patcher and verifier (#228).
  Check the staged loader and stylesheet against the downloaded copies. A refresh can return success while leaving
  the old files behind, so a baseline marker alone cannot prove this update was installed.
- **D-213 · 26 Dec 2026 · Agent** — Sort generated colour variables so retrying the same apply produces
  byte-identical stylesheets (#229). This makes it possible to spot a partial player by comparing every file
  with the original and the complete replacement during interruption tests.
- **D-179 · 26 Dec 2026 · Agent** — Check Spotify again after a long copy and before rollback (#229).
  Its updater can replace the app or the player at the same path. Compare the version and folder identities
  and check quarantine again. If Spotify changed, leave the new player in place and keep the retry available.
- **D-180 · 26 Dec 2026 · Agent** — Apply the same file checks to installed verification tools as to the
  downloaded replacements (#228). A zero-length file can still have its executable bit, so the doctor should
  diagnose it and every update or repair should stop before trusting a release list.
- **D-181 · 26 Dec 2026 · Agent** — Recover an interrupted fallback swap even when the drive also lacks
  exclusive rename (#229). Only a reported lack of support permits a plain rename after an absence check
  under the same directory lock. A denied write or an occupied destination still stops the operation.
- **D-182 · 26 Dec 2026 · Agent** — A manual doctor can clear a dead or empty install marker after acquiring
  the updater's kernel guard (#229). A live writer keeps its marker. Linked Mini or theme directories are
  logged and skipped so the updater can still repair and update unrelated parts. In Terminal, give the listener
  three minutes to pause Spotify and continue as soon as playback stops.
- **D-183 · 26 Dec 2026 · Agent** — Read order start times in the C locale in the command, as launchd does
  for rescue (#116). Keep the installed rescue line unchanged. Preserve standalone numeric percentages in
  incoming health reports without relaxing the handling of malformed encoded paths (#112).
- **D-214 · 27 Dec 2026 · Agent** — Keep one signed script and stylesheet for older loaders (#200, #58).
  Escape non-ASCII text in the build so the cached JSON can use one byte per character. Leave the sources
  readable and load optional APIs on first use. Let Spotify take turns between parsing, encoding, verification
  and mounting. Check the revision floor again after yielding. Reuse a successful check only in this launch
  when the entire stored string, envelope and signatures still match. Keep the existing crash recovery.
- **D-275 · 29 Dec 2026 · Desktop stylesheet (#381)** — Leave explanations in the five source files and
  omit standalone notes in the generated desktop CSS. Keep their line breaks so DevTools still points to
  the same lines. This saves 33,198 bytes without a minifier or a change to login CSS. Chrome parsed all
  1,504 rules in the same order with identical text.
- **D-215 · 27 Dec 2026 · Agent** — Combine player notifications from the same turn (#279). Remember which
  placement steps a mutation needs until the next frame and check only the affected library rows. Narrow
  title changes on scroll to the header so the whole playlist keeps its styles. Keep the shared fallback
  for missed events and leave visible animations running. The CI page and loader suites count work directly.
- **D-216 · 27 Dec 2026 · Agent** — Keep one Home scroll listener at a time (#279). Remove it on the next
  page change or Home row replacement, including a pending animation frame. Holding a cleanup for every
  visit until theme unload retained 30 old rows and about 2,000 DOM nodes across 120 page changes.
- **D-190 · 26 Dec 2026 · Agent** — The library owns one private listening record per signed-in account (#181).
  After first paint it publishes `window.__tessListening = { store, account }` and emits `tess:listening-ready`
  on window. Read the pair again on this event, including after sign-out when it is absent. Await `store.ready`
  before reading totals. Only this owner starts the tracker and disposes it on account changes or theme unload.
  Settings asks for confirmation before erasing the current account’s weeks on this Mac.
- **D-191 · 26 Dec 2026 · Agent** — Use horizontal titles with independent shelf sorting (#187, #188). A
  record stays inside its own item. Keep just the visible rows and a short buffer mounted, with a spacer for
  the rest of the scroll range. Search and sorting always operate on the full library.
- **D-192 · 26 Dec 2026 · Agent** — The weekly record takes its colour from the covers (#181).
  One colour a day since D-194; a colour per song read as noise. Missing colours fall back to grey. The current cover
  is the label. Each turn represents an hour of music heard on this Mac. Podcasts keep their own time.
  The list and the selected week use the same period so a sleeve always explains a part of that record.
  A day reads as sittings (one row for songs played in a row from the same saved item, split after half an
  hour of silence), as in the approved mock-up: a list of three-minute songs buried what the evening was.
  The native collapsed rail remains available. The optional For you now group uses the account’s shared
  TessTaste ranking. Background changes wait for the pointer to leave before changing the order.
- **D-193 · 27 Dec 2026 · Krish** — "The Apple Music premium sort of vibe, with Spotify's algorithm and where applicable
  our version in this." This replaces the neutral grey panels, the pill bar and the earlier hi-fi idea. The window is one
  dark surface lit by a cover, with no boxes; `DESIGN.md` holds the rules.
- **D-194 · 27 Dec 2026 · Agent** — A calm library (#181), after Krish called the outlined, capital-letter sidebar bad.
  The week is a line above the library instead of a poster, each day is one colour, thin days share a heading, and
  pointing at the record no longer swaps the library for a list of songs.
- **D-195 · 27 Dec 2026 · Agent** — Spotify's own Mix keeps its editor. Tess draws the mix as one wave and opens that
  editor at a join instead of building a second one. Loudness comes from Spotify's waveform extension; when it is
  missing the wave is a plain band.
- **D-196 · 27 Dec 2026 · Krish / Agent** — Home is a long, varied feed (Krish: it "looks very plain, Spotify's homepage
  scrolls on for quite a bit"). All of Spotify's rows stay, in three shapes by turns. Considered: one shape for every
  row; one giant feature card. Tess's own picks step aside when Spotify's shortcuts grid is there, since both named the
  same things.
- **D-197 · 27 Dec 2026 · Krish / Agent** — The playlist page is simpler (Krish: "there's too much to take in"): one record
  per album, no labels, no arrange switch, no disc. Considered: keeping a spine per song with labels and a switch.
- **D-198 · 27 Dec 2026 · Agent** — Spotify hands covers out as `spotify:image:` and `spotify:mosaic:` links that can be
  read only when loaded without `crossOrigin`, while `i.scdn.co` is the opposite. Tess tries the right way first. A
  picture that can be shown but not read is shown and never used for a colour.
- **D-199 · 27 Dec 2026 · Agent** — Shelf arrows are marked 450 ms after a page stops changing, all measured before any is
  marked (#200). Marking them while Spotify was still drawing made the page lay itself out again for every row.
- **D-184 · 27 Dec 2026 · Agent** — The full-screen player is one deck with one record (#183, #173, #58). The arm is
  part of the deck and never travels with the record on opening, so its bearing is always where it is drawn and it can
  be grabbed at any moment. The record stays solid between the bar and its place; the words and buttons leave before
  the page shows through. Artwork turns into Vinyl by the cover shrinking onto the label, not by a cross-fade.
  Every move starts from what is on screen, so a second press half way never jumps (`tools/test-page.mjs`,
  "interrupting the player"). Only the label and the run-out turn, on the compositor; the light stays where it is, as
  it does in a room, and the page runs no frame callbacks for it. Under the queue the real lyrics leave the page at
  once and a still copy fades, because a test holds that nothing under the queue follows the song.
  `tools/shoot-stage.mjs` takes the pictures and frozen frame sheets used to judge this.
  The Dial on Home lies flat, so it keeps a plain record: an arm on a tilted record cannot be picked up, and it draws more.
- **D-217 · 27 Dec 2026 · Agent** — After the full page checks on the joined look: Play is on the bar's true centre at every
  width, except under 600 where the song's name gets the room instead. The window's light is capped by what the quietest
  grey words need, measured on the strengthened colour, because a pure red cover lit the top of the window at 2.9 to 1
  (now over 4.5). Considered: darkening every cover equally, which would have dulled the ones that already read.
- **D-218 · 27 Dec 2026 · Agent** — The library's 3D record turns for 3 s on a new song, not 12 (#200, changes D-52 for this
  record only), and stays still under the full-screen player. Every frame of its turn is a new drawing, about 700 of them
  per song, where the big record only has its label turned by the compositor. Considered: no turn at all; the full 12 s.
- **D-219 · 27 Dec 2026 · Krish / Agent** — Spotify's sign-in screen gets the Tess look: a record lying flat, the sign-in
  under it (#293; Krish picked it over a sleeve beside the form). It is one stylesheet, no script and no added element,
  and it says nothing about Tess, so it cannot pass for Tess asking for a password. Every control, message and option is
  Spotify's. Considered: a sleeve composition; a drawn element added to the page; keeping Spotify's blurred picture.
- **D-220 · 27 Dec 2026 · Agent** — The sign-in stylesheet goes in only inside a checked folder switch (#293). `refresh`
  writes it only when its folder is outside every app bundle, which is the updater's staged copy; a new flag was
  rejected because the updater already on a Mac runs that first refresh and would not pass it. A page Tess does not
  know is left alone; a failed write abandons the whole staged folder; a replacement without the sign-in app is refused.
  The updater notes which theme and patcher were staged together and stages once when that pair changes, since an
  older updater refreshes the live folder and `reapply` only handles a stock Spotify. That note is written before the
  switch and renamed after it, so one that cannot be written stops the switch instead of repeating it.
- **D-221 · 27 Dec 2026 · Agent** — An archive counts as Spotify's only if it opens, its page ends with `</html>` and
  names at least one script of its own, and every such script is there (#293). A backup is replaced only from a whole `xpui.spa`
  and, when Spotify has a sign-in app, a whole `login.spa`; restore and uninstall refuse a broken copy and uninstall
  tries the other one. Considered: size alone; a list of known checksums per version, which
  would refuse every Spotify not yet listed.
- **D-222 · 27 Dec 2026 · Agent** — Every small surface (menus, dialogs, pickers, pop-overs, tooltips, small messages, Tess's
  own menus) is one dark glass, lit from the top by the playing cover's colour like the window. Spotify's boxes are found by
  role and structure and marked (`markPops`), and whatever inside paints a full-width band, footer or scroll fade is cleared.
  Considered: neutral glass with no cover light (Krish asked for it to fit the theme); solid sheets for dialogs; rules naming
  each dialog, which hashed class names and new dialogs would slip past.
- **D-228 · 27 Dec 2026 · Krish / Agent** — The top search field and Home are 44 high (Krish: "insanely small now"), with
  a 22 house on the field's quiet fill; the rest of the strip stays 32. Considered: 40; Spotify's own 48; a plain
  house with no circle.
- **D-223 · 27 Dec 2026 · Agent** — A Home list row's description is one line with an ellipsis, so rows are all one
  height. Considered: two lines, which leaves a short name under a shorter row's text and uneven rows.
- **D-224 · 27 Dec 2026 · Krish / Agent** — The whole app takes its colour from the song (Krish: "what happened to the
  live album-colour based backgrounds" and "a more aligned-with-song-artwork sort of theme"). One palette per cover: an
  accent in one CSS variable, and three deep colours each held to 4.5:1 for the quietest words. The light is painted
  once and only moved, in about ten steps a second: always while music plays full screen, 20 s after a new song or play elsewhere. Considered: the
  blurred cover itself (a pale or dim cover came out flat grey); drifting for ever on Home (about a third of a
  processor core, D-52); tinting panels and glass too (muddy).
- **D-225 · 27 Dec 2026 · Agent** — Lyrics ran late in some songs because a line-timed lyric had its words spread all the
  way to the next line, breaks included, and the backup source's blank "singing stops here" lines were thrown away.
  Words are now spread over the time the line takes to sing (by syllables, about 0.45 s each, never past 95% of the
  gap), a line starts to brighten and scroll 0.22 s early so it is lit when sung, and full screen each word fills.
  A word with its own time can be clicked; otherwise the line's start is used. Considered: a fixed earlier offset,
  which would have made well-timed songs early; filling words in the small panel too (a repaint every frame).
- **D-226 · 27 Dec 2026 · Agent** — The queue's way back: Spotify hands over only the last few songs played, so the rest
  is read from the playlist, album or liked songs being played (not while shuffled), and remembered as songs pass. At
  most 1000 songs back. Considered: only remembering, which starts empty every launch.
- **D-229 · 27 Dec 2026 · Krish / Agent** — The playing song owns the window's light; turning the Dial no longer
  relights the window. The Dial tints a soft patch round itself in the chosen cover's colour (0.5 s in, 1.4 s out, gone
  4 s after the last turn). With no song, the chosen cover still lights the window. Considered: mixing the two covers'
  colours across the window (muddy, and the song is no longer readable in it); tinting while the pointer rests on the
  Dial (a parked pointer would hold it for ever); a ring of colour round the chosen cover only (too faint to be felt).
- **D-230 · 27 Dec 2026 · Krish / Agent** — Tess DJ has its own card under the Dial instead of buttons beside the
  greeting. It draws only what the DJ reports and lines up, and has no timer and no endless animation: the record
  turns twice per song. Considered: above the Dial (pushes the Dial, the screen's centre, below the fold on small
  windows); a moving equaliser (endless motion costs about a third of a core, D-52); a full-width hero with blurred
  artwork (another large picture to blur and paint).
- **D-231 · 27 Dec 2026 · Agent (Krish asked for the job; the choice is open to him)** — The playlist's shelf of records
  becomes its run: songs in playlist order, width by length, cover colour, height by how often the artist appears; drag
  and let go to play. The list cannot show a whole playlist at once or where its regulars cluster. Considered: release
  eras (the playlist data Tess reads has no release dates); mood or energy (Spotify gives no such data for an unmixed
  playlist, and inventing it is out); when songs were added (often one day for a whole playlist); one lane per artist
  (busy). The hover no longer opens a gap: nothing moves under the pointer, and no cover floats over the strip.
- **D-232 · 27 Dec 2026 · Agent** — The library also shows what Spotify remembers: recently played, top songs and
  artists. The public Web API answers the app with "too many requests" on a real Mac, so it is not used. Sources are the
  app's own: `RecentlyPlayedAPI`, the `userTopContent` query, and failing that the profile's recent artists and the On
  Repeat playlist, each under its own name. A source that refuses is not asked again that session. Held in memory only,
  labelled as Spotify's, never counted into Tess's minutes. Hidden picks stay hidden; after the record is erased, older
  plays never return and the top lists stay away for four weeks.
  Considered: retrying after a pause (keeps knocking on a refusing door); writing Spotify's history into Tess's record
  (no durations, so minutes would be made up); showing the top lists straight after an erase (looks as if it failed).
- **D-239 · 27 Dec 2026 · Agent** — Include the DJ's reason in the queue's change check so a new explanation
  shows up even when the song stays the same. Use the library's smaller artwork for DJ sleeves and Spotify
  listening highlights. Both fit within 150 pixels, so a 300-pixel picture covers a Retina display.
- **D-240 · 27 Dec 2026 · Agent** — Read the sidebar's saved picks in insertion order and stop after the visible
  picks. Sorting all 1,000 again to show three added work on every rename. Keep scoring new arrivals so their
  position is ready when a pick disappears.
- **D-227 · 27 Dec 2026 · Krish / Agent** — Physical realism (Krish: "hyper realism on everything like the vinyl, moving
  the bar"): the record has weight, catches the light, shows dust and turns under the hand; progress and volume lines
  follow the pointer and settle. Considered: a true 33 rpm (busier, and the calm 8 s turn was already chosen); light
  redrawn every frame in WebGL (a fixed wedge that rocks costs only the compositor); sound effects.
- **D-241 · 27 Dec 2026 · Agent** — The plus presses only the button Spotify marks as its save button
  (`data-testid="add-button"` with `aria-checked`), or one whose whole label is a save label. A label that merely
  mentions "playlist" matched "Hide in this playlist", which skips the song. If there is no save button the plus does
  nothing. Considered: saving through `Player.toggleHeart`, which cannot open the choose-a-playlist menu.
- **D-242 · 27 Dec 2026 · Agent** — In the full-screen player, Shuffle and Repeat that are on take the song's colour
  and a dot underneath (the same look #306 draws), because some covers give a colour as white as "off". The Dial
  treats two quick clicks as a double click only when both landed on the same cover, and the Previous and Next
  drawings are centred by their outlines, not nudged by eye. Considered: a filled circle for "on"; an optical nudge
  for the two triangles.
- **D-243 · 27 Dec 2026 · Agent** — The side card's current line fills gradually like full screen, through the same
  `fillWords`: only the sung word moves, its own word wake starts it (no extra clock), and the fill is dropped when the
  card is scrolled away or hidden. Considered: giving the line its own layer as in full screen (no measurable saving on
  the small card); a fill updated once a second (visibly steps).

- **D-254 · 28 Dec 2026 · Krish / Agent** — Update now is on: an update applies to an open Spotify when the listener
  presses it (Krish). Proven on their Mac with a song playing: one real apply and five more swaps, no pause or position
  jump, 0.7 to 1.2 s each. Known cost: each swap keeps a few MB of the old copy until Spotify restarts. Settings also
  gets Check for updates. Spotify's own updates are not held back (that needs its updater blocked; not decided).

- **D-251 · 28 Dec 2026 · Agent** — A Spotify left open looks for a new look every five minutes and offers only a
  copy it has verified and stored (#323). Swapping it in under the music stays behind a test switch
  (`tess:live-apply`) until a Mac shows playback carries on. While music plays the helper no longer fetches or stages
  the theme. Considered: a push server (not needed); keeping downloaded parts for later (more to re-verify).
- **D-253 · 28 Dec 2026 · Krish / Agent** — The window's light has one hue (Krish, on a blue-to-purple Home with a brown
  corner: "it's good for all apart from this case, I don't like this gradient at all"). A cover's three hues used to
  light three corners, and the Dial's patch or a page's tile could add another. Now the strongest hue lights it alone;
  a violet cover, or one running from blue to pink, gives a dim greyed tone and a white accent; Spotify's own tiles
  (Liked Songs, Daily Mix) light nothing, so their page keeps the song's light; and the Dial's patch stays away from a
  window of another hue. The full-screen player's room keeps every colour of its cover. Considered: a near-black window
  everywhere (Krish wants the live colour kept); greying every cover with two hues (dulls the ones Krish likes).

- **D-252 · 28 Dec 2026 · Krish** — Tess 3 gives everyone the whole welcome once, existing listeners too, including
  those who took the last tour or pressed Never show again (`WHATS_NEW.everyone`; a later release leaves it out, and the
  opt-out holds again). Side A now has the same nine screens for everybody, so the three switches are always there, set
  as they were left. Considered: clearing `tess:onboarded` (anything that reads it would take an old listener for new).

- **D-250 · 28 Dec 2026 · Owner and Agent** — Every release gets one small card (#323): Skip this time and Never show
  again hide it, and updates still install. It takes no focus, stays quiet over the welcome and What's New, and offers
  Update now only when the loader says a live swap is safe. Considered: a modal sheet (interrupts the music); a native
  macOS dialog (cannot share the opt-out, and three buttons at most). It is the welcome's record, small (D-244): dark
  with its needle off while an update waits, wound with the song's cover once the update is on. The first choice is the
  white button. It starts as a strip with the first change on it and opens on a click (Krish: less intrusive); one that
  only says what changed leaves after 20 seconds. Considered: open from the start; the pop-up glass with an accent button (looked like the old onboarding); words alone.

- **D-244 · 27 Dec 2026 · Agent (Krish approved the design "for now", 28 Dec)** — The welcome and What's New are a record with two sides
  (`src/tour.js`, read only when first opened). Side A is one record that stays on screen from the first moment to the
  last and turns into each thing being taught: you drop its needle and the song's colours run round its first grooves, flip it
  into a cover, sing from a line, turn it as the Dial, skip on Tess DJ, carry the little player. Side B, optional, walks
  round the real controls: one is lit, everything else is out of reach, and only the presses a step names get through,
  so nothing can be played or saved. A control that is not there is passed over. Both sides come back from ⌘K by
  typing "tess", because Tess's section in Spotify's Settings is missing on some Macs. Colour (Krish, 28 Dec: no slop
  colours): the room is one near-black, the interface is white, and every colour on screen is a real pixel of a cover.
  The cover is wound round the record as thin grooves, one row of the picture each, and another band is lit on each
  screen, so the finished record is the song. A cover's black stays black; nothing is averaged, tinted or lifted. The
  release note's id is a name (`redesign-2026-12`), not a version: CI picks the number at push and `tools/declare.mjs`
  copies that build unchanged. Considered: a list of slides (the first draft of #319); the whole tour on real controls
  (a new listener's Home may still be loading); a sound when the needle lands (Tess never makes a sound of its own);
  a room lit by the cover, a wash of its colour or one accent (all rejected as
  slop); the player's steel arm (this one is plain white); opening the real menu and search during side B (each has a button that plays); confetti.
- **D-245 · 28 Dec 2026 · Agent** — Startup stays all-or-nothing: the things that stopped it half way (saved records of
  the wrong shape, Spicetify's menu throwing) are fixed where they happen, and `tools/test-break.mjs` breaks the
  stand-in Spotify on purpose to find more. Unloading a release now takes Home and the playlist page with it.
  Considered: wrapping every startup step in try/catch, which would report a broken release as healthy and stop the
  loader going back to the last good one.
- **D-252 · 28 Dec 2026 · Owner and Agent** — Remove retired Tess Support code (`support/`, `mini/TessRecord.swift`,
  dead Worker handlers, updater invite flow, release packaging of `record`/`support-kit`/`support-install`, Support
  tests and one-off tools/docs) and parallelize CI checks across macOS and Linux runners with sharded page tests and
  sandbox fast-paths (#327). *Why:* Support chat was retired in #256/#282 and CI had grown to ~22–30 minutes sequentially.
  *Kept for backward compatibility:* `inbox/worker.js` still answers `200 {"invited":false}` on `/v1/support/invite/check`
  for already-installed updaters and retains its D-148 scheduled purge for existing `support_reports`/R2 media;
  `mini/TessInvite.swift` and the signed `invite` part stay for macOS App Management permission cards; `companion/` stays
  (open issue #8). Safety coverage (`check-safety.sh`, script guards, swap recovery, signatures, restore/uninstall/rescue)
  is unchanged.
- **D-255 · 28 Dec 2026 · Owner** — The phone app is off for now and `companion/` is removed. What a phone remote
  beside the real Spotify app could do is written down in `docs/research/phone-remote-2026-12-28.md` (#8 stays open).
  *Why:* it was never published, predated today's look, and Spotify limits such an app to five named users.
  Considered: keeping the prototype in the tree (rots unused), a full player on the phone, a native iPhone app.
- **D-260 · 28 Dec 2026 · Agent** — Tess on Windows (#34). Only Spotify's own installer is supported; the Microsoft
  Store build is refused. Spotify's `Apps` folder is switched with two renames and recovery, because NTFS has no folder
  exchange (*considered:* a junction that is retargeted; it changes Spotify's layout under its own updater). One
  signed PowerShell script does install, update, repair, uninstall and status, with a per-user scheduled task. The
  background updater never closes Spotify (*considered:* guessing from the window title whether music plays). The
  checker for signatures is the Mac's Go program built for Windows. Left out: Tess Mini, rescue, health reports, doctor.
  *Open for Krish:* the two-rename gap is weaker than the Mac's promise.
- **D-261 · 28 Dec 2026 · Windows toolbar and resizing (#347)** — Keep Spotify’s own space for the window buttons
  because a fixed inset could double it. Exclude interactive controls from window dragging so the gaps still work as
  drag handles. During a resize, measure all shelves before changing their arrows, keep the artist header moving
  and let the final header check and word measurements wait for 100 ms of quiet. Keep the glass effects until
  measurements in Spotify show whether they contribute to lag.
- **D-262 · 28 Dec 2026 · Keep resize work near the player (#347)** — Put each width and centre on the elements
  that use it. Changing the page root made thousands of unrelated cards inherit new values. Both players keep the
  same centre so Spotify's own menus still open in the right place. Let the selection colour inherit from the root
  too. On Windows, follow the browser's column measurements during a drag and check shelf arrows after 100 ms of
  quiet. Measuring them even once per resize forced layout. Scrolling a shelf still updates its arrows immediately.
  Keep the glass and motion. In three alternating runs on Windows, median resize frame rate rose from 5 to 18 fps,
  though one run still fell to 3 fps.
- **D-263 · 28 Dec 2026 · Leave room for the Windows panel buttons (#347)** — Let More and Expand receive a
  click as their row fades in. Spotify clips the row to zero width before hover. When the cover has less than
  328 px of room, move the look switch and picture down 24 px together. Raising the header alone would leave
  part of Vinyl under More. Wide panels keep the original spacing.
- **D-264 · 28 Dec 2026 · Krish / Agent** — The app wears the cover's own colour, one hue, everywhere (Krish, on a
  lavender cover: near-black in the app, royal blue running to brown in full screen). Two causes, both by design until
  now: D-253 switched colour off for every violet cover (hue 240 to 320) and every blue-to-pink one, and full screen
  still used up to three hues, each forced to at least 65% HSL saturation and darkened in HSL, which turns lavender into
  royal blue; the second hue was skin. Now `coverColour` finds one hue in OKLCH with the strength it really has, and
  the window and the accent are shades of it (the full-screen room: D-265). *Replaces* D-253's grey for violet covers and the three hues in full
  screen; its other rules (one hue, Spotify's tiles light nothing) stay. The full-screen room is lighter than before
  and its waiting lyrics are brighter to match. Considered: the blurred cover itself (a second hue comes back, and
  pale covers go grey, D-224; taken up again for full screen in D-265); a second hue when it is close to the first (hard to tell from an accident); keeping
  violet grey (the report); Spotify's own extracted colour (a request per song, and one flat value).
- **D-265 · 28 Dec 2026 · Krish / Agent** — The full-screen room is the cover itself, close up and out of focus (Krish, on
  the one-hue room: "lacks sophistication", then "lets try putting the album image colors behind or a zoomed version").
  Done in plain numbers on a 48x27 canvas once per song and prepared while idle, with a light behind the artwork and
  shadow in the corners. Skin, hair and greys give way so that a lavender cover stays lavender. *Replaces* D-264's one hue,
  in full screen only, and the room's endless drift (D-224): it stands still and crossfades. Krish picked the
  closest of three strengths from pictures (zoom 1.7, blur 6% of the cover, corners at 46%), the most like the
  picture. Considered: a middle one (1.15, 10%, 50%; smoother behind the words, and what the agent recommended), the
  softest (1.0, 18%, 50%; loses the picture's colours), one hue with a light in it (built, then set
  aside for this), a CSS blur of the real cover (too heavy for a weak laptop, and skin turns it brown).
- **D-266 · 29 Dec 2026 · Agent** — A cover canvas that refuses to be read is thrown away. One picture from a server
  that gives no leave to read it (a tile on Home) locked the shared sampling canvas, and every cover after it came out
  grey until Spotify was restarted. Considered: never sampling pictures marked unreadable (misses `spotify:` addresses
  that turn out unreadable); a new canvas for every read (needless work on each song).

- **D-268 · 29 Dec 2026 · Player startup and memory (#58)** — Keep the first paint and the short steps that follow
  it. Between those steps, let the browser schedule input and drawing with `scheduler.yield()`. A chain of timers
  adds a delay even when there is nothing else to do. Keep timers for browsers where a yield fails or is missing.
  Once the loader hands the verified files to the browser, release their temporary byte arrays. Keep the current
  release text for rollback. When the background check finishes, compare the stored copy with the exact one we
  started before dropping the startup data. Any changed copy still goes through verification before an offer.
- **D-267 · 29 Dec 2026 · Glass images (#58)** — Let the browser keep the two temporary canvases for each glass
  filter in CPU memory. The code writes every pixel there and immediately reads the result back to encode it.
  Only the finished images reach the filter. Both images matched byte for byte at nine sizes on macOS.
- **D-269 · 29 Dec 2026 · Resizing on Windows (#347)** — Give the corner controls their own position and set the
  floating bar’s width and position directly. Passing those values down through the player made the browser
  restyle lyrics and controls as the window moved. Keep the first vinyl draw immediate. During a drag the existing
  grooves scale with the record while the label and light keep moving. Redraw at full resolution after 120 ms
  without a size change. The grooves can look slightly softer during the drag. Drawing every intermediate size
  created 40 canvases in a 40-step test on Windows, compared with one at the end.
- **D-274 · 29 Dec 2026 · Live updates (#334)** — Use the window's document as the visibility boundary for
  records, Home, lyrics and video. With the default viewport, Chrome kept callbacks from disconnected observers
  alive. Explicitly cancelling the old lyric fills also releases paused words on the document timeline. Both
  changes were needed. A wrapper that clears each callback worked too, but added a second set of cleanup rules.
- **D-270 · 29 Dec 2026 · Library refreshes (#360)** — A newer read owns the library as soon as it starts.
  Let the old read finish its current page, then stop. This keeps the same fallback and display rules
  while saving ten requests when two refreshes overlap in the 1,007-item test library.
  In the regression test (#370), hold the second page because Home can request the first page independently.
  Check the later page offsets and a renamed playlist to confirm the new read finishes and the old one stops.
- **D-273 · 29 Dec 2026 · Library search (#374)** — Share the URI lookup between listening history, navigation
  and library updates. Keep the last applied lookup for Home's change list, even if a search sees new items first.
  Replacing the list rebuilds the lookup. Pinning and renaming keep the same objects. Rebuilding on every search
  wrote 3,021 entries for three keystrokes in the test library. Category counts also stay put while typing.
- **D-271 · 29 Dec 2026 · Queue history (#363)** — After each page of a playlist or Liked Songs, check that
  the queue still owns the read. Reopening the same playlist starts a new read. A redraw keeps the current one.
  Switching away during the first page of a 10,000-song list left one request in the test, down from 20.
- **D-272 · 29 Dec 2026 · Liked Songs on Home (#367)** — Only the newest scan can update Home or schedule
  another try after a failure. A late reply from an old scan could make a new save look like an unsave.
  Two overlapping scans at the 20,000-song limit made 41 requests in the test, down from 80.
- **D-287 · 29 Dec 2026 · Dial history (#398)** — When the three visible picks were already shown today,
  skip writing history only if the current array was saved successfully and the stored text still matches.
  This lets a failed save retry and restores a missing or changed copy on the next turn. With 400 entries,
  60 wheel events in the test made 300 storage reads in place of 300 writes and 10.6 million serialized characters.
- **D-288 · 29 Dec 2026 · Search glass under the full-screen player (#58)** — The player covers the search
  field. Drop its lens after 380 ms so the 340 ms fade has time to finish. Restore it at the start of closing.
  Browsers without delayed discrete transitions keep the lens. This saved GPU time in the Vinyl test while
  leaving the record, word fills and visible glass alone. Lyrics without Vinyl showed little change.
- **D-280 · 29 Dec 2026 · A pick shows at once (#376)** — A picked tab, chip or switch takes 160 ms like other
  controls, also when a new song changes its colour, as Play on the Dial and the full-screen switch already did. The
  shared 0.9 s ease left a near-black label on the dark surface while the highlight arrived. Keeping 0.9 s for the
  song's colour alone, with a mark on the page, cost about 5 ms more style work per song change.
- **D-281 · 29 Dec 2026 · Lyrics are already in place (#377)** — Rebuilt lines, and lines coming back to a screen
  that did not have them, are placed without a transition. The glide is kept for following the song and for seeks.
  Before, they were painted where the last view had scrolled to and swept from there. A hand scroll also ends with
  the lines it was made on, so a new song is followed from its first line.
- **D-282 · 29 Dec 2026 · Animations never swallow a click (#378)** — During a view transition a press lands on the
  transition's picture. It now ends the animation and clicks the control under the pointer. The animations look and
  last as before when nothing is pressed. Letting presses through instead would have meant dropping the page
  cross-fade, which changes the look. With less motion asked for, the library does not morph and jumps do not glide.
- **D-283 · 29 Dec 2026 · One press response (#379)** — Every Tess control shrinks to 0.96 while held, as DESIGN.md
  already says, including the Dial's covers. On the Dial the picture shrinks inside its place: scaling the button
  would also pull a side cover toward the middle. The older 0.86 and 0.88 presses are gone.
- **D-284 · 29 Dec 2026 · Agent** — A player button pressed with the mouse gives the keyboard focus back, so Space
  pauses instead of pressing it again; from the keyboard the focus follows into full screen and back. A page chosen
  in ⌘K closes the full-screen player. *Space after Next skipped a second song.* Closing the player on every page
  change was tried and dropped: artist video counts on pages changing underneath it. (#383)
- **D-289 · 29 Dec 2026 · Closing the queue (#396)** — Chrome can hold a cancelled animation until its next
  frame. One cover could keep the whole row alive through its click handler. A discarded animation now lets
  go of its cover and any finish callback, and each click handler keeps only what it needs to play the song.
  The covers still move for the same length of time. The listener test keeps its original limits and waits.
- **D-290 · 29 Dec 2026 · One Settings (#413)** — Spotify's settings and Tess's are one page of six groups, one shown at
  a time, and Tess's rows sit beside Spotify's about the same thing. A section is recognised by the ids of its controls,
  then by its heading's translation key, so language does not matter; what is not recognised shows under "Other".
  Spotify's controls stay the real ones: Tess marks sections and hides the other groups, so an update to Spotify can
  at worst put a section in "Other". Spotify's own search is kept and Tess's rows answer the same words, which gives
  one search but means Spotify's rows are found only by their own words. *Tried and dropped:* one long page with a
  list that follows the scroll (long, and the list was often wrong), a "Tess Music" group of its own (two places
  to look for Canvas), coloured icon tiles (colour comes from the cover). The account menu's second item, "Tess Music
  settings", is gone: "Settings" leads to the same place.
  Spotify's links to one row (`?highlight=`) use words of their own, not control ids, so Tess keeps a list of the
  seven it knows and opens that row's group once the row is there. *Dropped:* opening the group of whatever took the
  focus first (a stray focus chose the wrong one). A word that is not on the list leaves every group in view.
- **D-292 · 29 Dec 2026 · Library month headings (#355)** — Create one month formatter when a render first
  needs it. Keep formatting the original date because two plays in the same Gregorian month can fall in
  different months on the listener’s calendar. Reuse the existing per-item result until the local day changes.
- **D-293 · 29 Dec 2026 · Playlist artwork cache (#408)** — Both playlist shelves drop covers no song uses with one
  linear pass: copy the cached URLs, clear each cover as the songs are walked once, stop when none remain, and leave
  kept Image objects untouched. Empty caches return at once and one-cover caches skip the set. A changed song with
  10,000 unique covers fell from 274 to 2.3 ms on the run shelf and 273 to 1.1 ms on the mix wave (1,118 to 11.8 ms
  and 1,150 to 4.8 ms at 4x CPU). Considered: scanning every song for each cached cover (quadratic).
- **D-294 · 29 Dec 2026 · Agent** — Bulk library saves (#407) mark the incoming URIs, scan the library once,
  and prepend all new items in one copy instead of rescanning and copying the library for every item. The
  single-item path keeps its early linear check and prepends with concat: spreading a 100,000-item array was
  about twice as slow in Chrome (first add 2.6 to 1.1 ms, warm 0.9 to 0.6 ms; 2k first add 0.2 to 0.1 ms;
  500 new on 2k unchanged). First occurrence still wins, new items keep their reverse prepend order,
  tombstones still clear for every valid item, duplicate-only and malformed batches still return false, and
  generation, signature and one coalesced apply are unchanged. The scan stops as soon as every incoming URI has
  been seen (the whole incoming loop still runs to clear tombstones), so saving a few existing albums near the top
  of a 100,000-item library does not walk the rest: adding 2 front items fell from 0.71 to 0.008 ms and 10 from
  1.34 to 0.011 ms, while 100k single, 100k mixed and 10k 500-add cases stayed equal or faster (median of 31
  paired Node runs after 9 warmups; base was 0.0003 and 0.001 ms for the front cases). On a 10,000-item stand-in library, 500 new
  albums fell from 49.4 to 0.75 ms, 100 from 13.5 to 0.9 ms and 500 duplicates from 13.0 to 0.9 ms; a single
  album stayed around 0.3 ms and a 9,993-item seed fell from 441 to 2 ms (median of three alternating rounds;
  4x CPU: 173.8 to 1.6 ms for 500, 37.8 to 1.45 ms for 100, 55.1 to 2.2 ms for duplicates). Considered: a
  persistent URI set across operations (more places to keep in sync); building a Set of all library URIs for
  every batch (slower for 100 items). The separate TessTaste.feedback loop for operation_complete "save"
  events still runs per URI (about 20 ms for 500 items in the stand-in page) and is outside this change.
- **D-295 · 29 Dec 2026 · Agent** — Bulk library events record every feedback in order, then persist that account
  once. `core.js` passes all `operation_complete` save/unsave/remove URIs to `TessTaste.feedbackMany`, and
  `taste.js` applies each event exactly as `feedback()` would (ordered events, trials, timestamps and the 400
  cap) before one synchronous write. Single-item `feedback()` and an older `TessTaste` with only `feedback`
  keep their old behavior, account isolation is unchanged, and storage failures stay non-fatal. A failed bulk
  write retries once synchronously with the same full snapshot, so a transient first-write error still persists
  the event now. Persistent denial or quota stops after that one retry, leaves any prior snapshot untouched and
  keeps the full state in memory for the next successful write; no truncated fallback is written, since that
  could drop durable hides or trials (an empty account under quota stays empty until the next success). On 500
  unique URIs in Node, unsave fell from 44.3 ms and 9.87 MB across 500 writes to about 0.2 ms and 32.8 KB in one
  write; in the stand-in Chrome page at 4x CPU, unsave fell from 44.6 to under 1 ms and save from 38.9 to about
  0.6 ms, with one write instead of 500 and no network. Considered: saving on a timer (loses immediate durability)
  and touching the library add path (#407).
- **D-291 · 29 Dec 2026 · Library refresh merge (#420)** — A library refresh with route-added playlists looks up
  each kept row's fresh rootlist item through the existing `order` URI-to-index map (`list[order.get(it.uri)] || it`)
  instead of a linear `list.find` per kept row, which made the merge cost kept rows × rootlist size. `readRootlist`
  dedupes by URI (first wins), so the index finds the same first item. With 2,000 albums, 10,000 distinct rootlist
  playlists and 500 route-added playlists, the merge fell from 30.9 to 1.3 ms in Node and from 31 to 0.9 ms in
  headless Chrome on macOS (116.5 to 3.3 ms at 4x CPU); 100 fell from 5.8 to 0.9 ms in Chrome and the full reload
  from 38.6 to 4.6 ms (115 to 9.5 ms at 4x). Order, fresh names, nested duplicates, slow/failed rootlist fallback,
  deletion and tombstones stay unchanged. Considered keeping a URI map across loads (more state to keep in sync);
  the linear find in `syncRoutePlaylist` stays (paid once per opened link). (#420)
