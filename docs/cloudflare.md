# Cloudflare for Tess Music

GitHub builds Tess and publishes every release. The optional update mirror is off by default. Once
you enable it, Cloudflare can serve update files from `updates.janus.ing`. GitHub and Cloudflare handle
the downloads, so your own computers can stay off.

## What Tess uses

| In Cloudflare | What it's for | Where to look | Cost |
| --- | --- | --- | --- |
| Static Assets project `tess-parts` | Can serve public update files for dev, beta, and stable once you set it up. | After the first upload, **Workers & Pages → tess-parts → Deployments** shows its history. | $0 for file storage and downloads. Each upload can have up to 20,000 files, each at most 25 MiB. [Static Assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) and [file limits](https://developers.cloudflare.com/workers/platform/limits/). |
| Worker `tess-inbox` | Receives health reports and support messages and serves the signed emergency rescue instructions. Its public address is `tess-music-player.janus.ing`. | **Workers & Pages → tess-inbox → Metrics**. | $0 on Workers Free within the account's 100,000 Worker requests a day, with 10 ms of CPU time per request. Cloudflare resets the quota at midnight UTC. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [limits](https://developers.cloudflare.com/workers/platform/limits/). |
| D1 database `tess-inbox` | Keeps health reports, the rescue wake number, and limits for reports and support. | **Storage & Databases → D1 → tess-inbox → Metrics**. | Free includes 5 million rows read and 100,000 rows written a day, with 5 GB total storage across the account. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/). |
| Workers KV bound as `RESCUE` | Holds the current emergency rescue instruction and signature. | **Workers & Pages → tess-inbox → Settings → Bindings** shows the linked store. | Free includes 100,000 reads, 1,000 writes, and 1,000 deletes a day, with 1 GB of storage. [KV pricing](https://developers.cloudflare.com/kv/platform/pricing/). |
| R2 bucket `tess-support` | Used for short-lived support recordings if that feature was set up. | **Storage & Databases → R2 → tess-support**, if the bucket exists. | Standard storage includes 10 GB-month, 1 million write-class and 10 million read-class operations per month, and free internet downloads. R2 can bill for use above those amounts. [R2 pricing](https://developers.cloudflare.com/r2/pricing/). |

The mirror serves the files directly. It runs no Worker code and uses none of the Worker request allowance
that the inbox needs for reports and rescue. It serves the same public files to everyone and has no Worker
request logs.

## Turn on the update mirror

Do this after the hosting change is merged and you are ready to enable uploads.

1. Create the project once, signed in to Cloudflare on your own Mac, from an up-to-date `main`:

   ```sh
   git fetch origin dev beta stable
   node hosting/stage.mjs hosting/assets
   npx wrangler@4.177.0 deploy --config hosting/wrangler.toml
   ```

   It has no public address yet. Then, in **Manage Account → Account API Tokens**, create a token with the scope
   **Specified Workers**, only `tess-parts` selected, and the role **Editor**. That token can update this project and
   nothing else, so it cannot reach `tess-inbox`. [Roles and scopes](https://developers.cloudflare.com/workers/authorization/).
   In GitHub, open **Settings → Environments**, create `update-mirror`, and allow only the `main` branch. Save the token
   there as the secret `TESS_CLOUDFLARE_API_TOKEN`, not as a repository secret.
2. In GitHub **Settings → Secrets and variables → Actions → Variables**, set
   `TESS_CLOUDFLARE_ACCOUNT_ID` to the [account ID](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/) and `TESS_CLOUDFLARE_UPLOAD` to `true`.
3. Let the next normal release run on `main`. Under **Actions → release**, look for the green
   **Upload update mirror** job. The job copies the published files from GitHub. A failed upload can be retried
   with **Re-run failed jobs**.
4. In Cloudflare, open the `janus.ing` zone's **Security rules**, create a custom rule with the **Block** action,
   and use the expression `(http.host eq "updates.janus.ing" and http.request.method ne "GET")`.
   Static Assets allows GET and HEAD on its own. This rule makes the public address GET-only and uses one
   of the five free custom rules. [Add a security rule](https://developers.cloudflare.com/waf/custom-rules/create-dashboard/).
5. In **Workers & Pages → tess-parts → Settings → Domains & Routes**, add the custom domain
   `updates.janus.ing`. In the current [stable manifest](https://raw.githubusercontent.com/Flame119052/tess-music/stable/dist/manifest.json),
   find `jsSha` and open `https://updates.janus.ing/stable/parts/<jsSha>/theme.js` with that value in the URL.
   Later uploads keep using the same domain. [Add a Worker custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).

## Pause, undo, and turn services off

- **Pause uploads.** Set GitHub variable `TESS_CLOUDFLARE_UPLOAD` to `false`. The last uploaded files stay online.
  Set it to `true` and let the next release run to resume.
- **Stop serving updates from Cloudflare.** Remove the custom domain from **tess-parts → Settings →
  Domains & Routes**. The Spotify loader uses GitHub. Disable its security rule if you are retiring the mirror. Add the
  domain and enable the rule again to resume.
- **Undo a bad mirror upload.** Pause uploads, then select a prior working version in **tess-parts → Deployments**
  and roll back. The Spotify loader asks GitHub for any files missing from the older snapshot. [Roll back a Worker](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/).
- **Turn off individual inbox features on a Mac.** Use `tess reports off` for health reports or
  `tess rescue off` for rescue. Use `tess reports on` or `tess rescue on` to turn them back on.
- **Take the whole inbox offline.** Remove the custom domain in **tess-inbox → Settings → Domains & Routes**.
  Reports, support, and rescue stop reaching it. D1, KV, and R2 data can stay in place. Add the domain back to
  restore access. Update downloads have their own address.

## How a Mac checks its files

GitHub supplies the small signed list that says which release belongs to each channel. Tess checks the
signature and turns down older releases. The Spotify loader change in [PR #260](https://github.com/Flame119052/tess-music/pull/260)
lets Spotify ask the mirror for theme files by the SHA-256 fingerprint in that list. GitHub stays
available as a backup. If GitHub's channel list is unavailable, Spotify can use its last verified theme.

The installer, background updater, and public install command still use GitHub. The mirror can store
Mac update files, but only the Spotify loader change is ready for review. Support-only files are outside
the mirror's file list.
