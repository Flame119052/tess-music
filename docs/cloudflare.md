# Cloudflare for Tess Music

GitHub builds Tess and publishes every release. Cloudflare can serve the larger update files from
`updates.janus.ing`. Your Mac can keep running the dev build and your other computers can stay off.
All of the download work happens on Cloudflare and GitHub.

## What Tess uses

| In Cloudflare | What it's for | Where to look | Cost |
| --- | --- | --- | --- |
| Worker `tess-parts` and its Static Assets | Serves public Tess update files at `updates.janus.ing`. Files are published together as a snapshot of dev, beta, and stable. | **Workers & Pages → tess-parts → Metrics** for requests and errors. **Deployments** for the upload history. | $0 on Workers Free. Requests through the Worker use the shared daily limit below. Storage has no separate charge. Each upload can have up to 20,000 files, each at most 25 MiB. [Static Assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) and [file limits](https://developers.cloudflare.com/workers/platform/limits/). |
| Worker `tess-inbox` | Receives health reports and support messages and serves the signed emergency rescue instructions. Its public address is `tess-music-player.janus.ing`. | **Workers & Pages → tess-inbox → Metrics**. | $0 on Workers Free. The two Workers share 100,000 requests a day and have 10 ms of CPU time per request. Once the request limit is hit, Cloudflare can reject requests until the daily reset. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [limits](https://developers.cloudflare.com/workers/platform/limits/). |
| D1 database `tess-inbox` | Keeps health reports, the rescue wake number, and limits for reports and support. | **Storage & Databases → D1 → tess-inbox → Metrics**. | Free includes 5 million rows read and 100,000 rows written a day, with 5 GB total storage across the account. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/). |
| Workers KV bound as `RESCUE` | Holds the current emergency rescue instruction and signature. | **Workers & Pages → tess-inbox → Settings → Bindings** shows the linked store. | Free includes 100,000 reads, 1,000 writes, and 1,000 deletes a day, with 1 GB of storage. [KV pricing](https://developers.cloudflare.com/kv/platform/pricing/). |
| R2 bucket `tess-support` | Holds support recordings briefly. Update downloads use Static Assets. | **Storage & Databases → R2 → tess-support**. | Standard storage includes 10 GB-month, 1 million write-class and 10 million read-class operations per month, and free internet downloads. R2 can bill for use above those amounts. [R2 pricing](https://developers.cloudflare.com/r2/pricing/). |

The two Workers have separate code and deployments. They share the Free plan's Worker request limit.
If the mirror is slow, missing, or hits that limit, Macs fetch update files using the existing GitHub paths.
Cloudflare's separate **Metrics** tabs show which Worker received the requests. The update mirror disables
request logs and serves the same public files to everyone.

## Turn on the update mirror

Do this after the hosting change is merged.

1. In Cloudflare, find the account ID and create an account-scoped API token with **Workers Scripts → Edit**
   for that account. Save the token in GitHub **Settings → Secrets and variables → Actions → Secrets**
   as `TESS_CLOUDFLARE_API_TOKEN`. [Find your account ID](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/) and [Workers token setup](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/).
2. In GitHub **Settings → Secrets and variables → Actions → Variables**, set
   `TESS_CLOUDFLARE_ACCOUNT_ID` to the account ID and `TESS_CLOUDFLARE_UPLOAD` to `true`.
3. Let the next normal release run on `main`. Under **Actions → release**, look for the green
   **Upload update mirror** job. The job copies the published files from GitHub. A failed upload can be retried
   with **Re-run failed jobs**.
4. In Cloudflare **Workers & Pages → tess-parts → Settings → Domains & Routes**, add the custom domain
   `updates.janus.ing`. Open `https://updates.janus.ing/stable/dist/manifest.json` to confirm it serves a release
   list. Later uploads keep using the same domain. [Add a Worker custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).

## Pause, undo, and turn services off

- **Pause uploads.** Set GitHub variable `TESS_CLOUDFLARE_UPLOAD` to `false`. The last uploaded files stay online.
  Set it to `true` and let the next release run to resume.
- **Stop serving updates from Cloudflare.** Remove the custom domain from **tess-parts → Settings →
  Domains & Routes**. Tess uses GitHub. Add the domain back to resume.
- **Undo a bad mirror upload.** Pause uploads, then select a prior working version in **tess-parts → Deployments**
  and roll back. A Mac that has already installed newer files will ask GitHub for them. [Roll back a Worker](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/).
- **Turn off individual inbox features on a Mac.** Use `tess reports off` for health reports or
  `tess rescue off` for rescue. Use `tess reports on` or `tess rescue on` to turn them back on.
- **Take the whole inbox offline.** Remove the custom domain in **tess-inbox → Settings → Domains & Routes**.
  Reports, support, and rescue stop reaching it. D1, KV, and R2 data can stay in place. Add the domain back to
  restore access. Update downloads have their own address.

## How a Mac checks its files

GitHub supplies the small signed list that says which release belongs to each channel. Tess checks the
signature and turns down older releases. It asks the update mirror for each verified file by its SHA-256
fingerprint. If a file is missing or the bytes fail the check, Tess tries the existing GitHub source.
The mirror never receives a Tess signing key. The public install command still starts from GitHub.
