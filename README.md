# 🎩 tanishq's pfp rotator

Changes my Slack profile picture on demand — from a website button, a cron job, or a `/tpfp` slash command right inside Slack. Owner-only: nobody but me can touch it.

Lineage: originally by [sampoder](https://github.com/sampoder), Redis-ified by [whatbeato](https://github.com/whatbeato/pfp), then rebuilt for Vercel + Blob storage (and de-Redis-ified) by me.

## How it works

- **Image pool** lives in [Vercel Blob](https://vercel.com/docs/vercel-blob) storage (`images/*`), managed entirely via the slash command — no redeploys to add or remove photos. When running locally without a blob token, it falls back to plain files in `public/images/`.
- **`/api/set-profile`** picks a random image, center-crops it to a 400×400 square with sharp, and sets it as my Slack avatar via `users.setPhoto`. Every request must present `BYPASS_PASSWORD` (as `?bypass=...` or an `x-auth-key` header) — no password, no change, no exceptions.
- **`/api/slack-command`** powers the `/tpfp` slash command. It verifies Slack's request signature, then checks the caller is `OWNER_SLACK_ID`:
  - `/tpfp` — random image
  - `/tpfp <name>` — specific image (partial match)
  - `/tpfp list` / `add <image-url>` / `remove <name>` / `help`
- **Current-state JSON** (which image is live) is stored as a blob (`state/current.json`), so the homepage can show the current pfp. No database.

## Env vars

| Var | What |
|---|---|
| `SLACK_TOKEN` | `xoxp-` **user** token with `users.profile:write` (bot tokens can't change your avatar) |
| `SLACK_SIGNING_SECRET` | from the Slack app's Basic Information page |
| `OWNER_SLACK_ID` | your Slack member ID (`U...`) — sole allowed `/tpfp` user |
| `BYPASS_PASSWORD` | long random string; the only key to `/api/set-profile` |
| `BLOB_READ_WRITE_TOKEN` | added automatically when you connect a Vercel Blob store |
| `SITE_URL` | optional; the deployment's public URL |

## Run it yourself

1. Create a Slack app from `slack-app-manifest.json` (swap in your names/URL), install it, and collect the three Slack values above.
2. `vercel deploy --prod`, connect a Blob store to the project, set the env vars, redeploy.
3. Point the slash command's Request URL at `https://your-app.vercel.app/api/slack-command`.
4. Optional auto-rotation: have any cron service hit `/api/set-profile` with your `x-auth-key` header every N minutes.

Local dev: `npm install && npm run dev` — uses `public/images/` and a local state file unless `BLOB_READ_WRITE_TOKEN` is set in `.env.local`.
