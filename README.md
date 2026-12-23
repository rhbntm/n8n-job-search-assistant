# Job Search Assistant

A scheduled GitHub Actions workflow that reads internship and job application records from Notion, calculates follow-up recommendations, and publishes a paginated daily briefing to Discord.

## Features

- Daily briefing at 12:00 PM Philippine time.
- Identifies overdue, due-today, and upcoming scheduled follow-ups.
- Recommends next actions based on application status and contact history.
- Uses a seven-business-day follow-up threshold for submitted applications and completed interviews, excluding weekends.
- Gives explicit follow-up dates precedence over the general threshold.
- Highlights missing follow-up dates and applications with no recent activity.
- Keeps terminal application statuses out of active follow-up recommendations.
- Splits long summaries across Discord messages/pages without silently truncating the content.
- Provides shared Previous/Next pagination: button clicks update the same Discord message for everyone.
- Keeps pagination data in Cloudflare KV for seven days.
- Supports manual execution through GitHub Actions.
- Reads Notion records without modifying them.

## Architecture

```text
GitHub Actions (daily schedule / manual run)
          |
          v
   Node.js briefing script
          |
          +------> Notion API (read applications)
          |
          v
   Follow-up and embed processing
          |
          v
 Cloudflare Worker /publish
          |
          +------> Discord Bot API (publish message)
          |
          +------> Cloudflare KV (store pages)
          
Discord button interaction
          |
          v
 Cloudflare Worker /interactions
          |
          +------> Verify Discord Ed25519 signature
          |
          +------> Read page data from KV
          |
          v
 Update the original Discord message
```

GitHub Actions runs the scheduled job. The Cloudflare Worker handles Discord interactions independently, so an always-on VPS is not required.

## Tech Stack

- GitHub Actions — scheduled and manual execution
- JavaScript / Node.js 20 — Notion retrieval, recommendation logic, and Discord embed preparation
- Notion API — application data source
- Cloudflare Workers — authenticated publish endpoint and Discord interaction endpoint
- Cloudflare KV — temporary storage for paginated briefing data
- Discord Bot API — publish and update messages

## Project Structure

```text
.
├── .github/
│   └── workflows/
│       ├── daily-briefing.yml
│       └── test.yml
├── cloudflare/
│   └── worker.js
├── src/
│   ├── briefing.js
│   ├── follow-up-intelligence.js
│   └── discord-embeds.js
├── tests/
│   ├── cloudflare-worker.test.js
│   ├── follow-up-intelligence.test.js
│   └── discord-embeds.test.js
├── workflow.json
├── .gitignore
└── README.md
```

`workflow.json` preserves the original n8n implementation for reference.

## Requirements

- GitHub repository with Actions enabled.
- Notion integration with read access to the Applications data source.
- Discord application and bot added to the target server.
- Cloudflare account with a Worker and KV namespace.

### Notion Properties

The briefing reads these Notion properties:

| Property | Purpose |
|---|---|
| Company / Program | Application or company name |
| Role | Position applied for |
| Status | Current application status |
| Next Action | Planned action |
| Next Follow-up | Explicit follow-up date |
| Last Contact | Most recent contact date |
| Application Date | Fallback date when no last contact is recorded |

The application status options used by the recommendation engine are defined in `src/briefing.js` and `src/follow-up-intelligence.js`.

## Cloudflare Worker Setup

Deploy `cloudflare/worker.js` as a Cloudflare Worker.

### KV binding

Create a KV namespace and bind it to the Worker using this exact variable name:

- Binding name: `BRIEFINGS`

### Worker variables and secrets

Configure the following in the Worker settings:

| Name | Type | Purpose |
|---|---|---|
| `DISCORD_CHANNEL_ID` | Variable | Channel where the briefing is published |
| `DISCORD_PUBLIC_KEY` | Secret | Public key from the Discord Developer Portal |
| `DISCORD_BOT_TOKEN` | Secret | Discord bot token |
| `PUBLISH_SECRET` | Secret | Shared secret used by the GitHub Action |

The bot needs permission to view the target channel, send messages, embed links, and read message history.

### Discord interaction endpoint

In the Discord Developer Portal, set the Interactions Endpoint URL to:

`https://YOUR-WORKER.workers.dev/interactions`

Discord verifies the endpoint. The Worker validates Ed25519 signatures and rejects stale requests.

## GitHub Secrets

Configure these under **Settings → Secrets and variables → Actions**:

| Secret | Description |
|---|---|
| `NOTION_API_KEY` | Notion integration secret |
| `NOTION_DATA_SOURCE_ID` | Applications data source ID |
| `CLOUDFLARE_PUBLISH_URL` | Full Worker publish URL, ending in `/publish` |
| `CLOUDFLARE_PUBLISH_SECRET` | Must match the Worker `PUBLISH_SECRET` |

Never commit credentials, bot tokens, private application records, or actual secret values.

## Schedule

The workflow uses:

`0 4 * * *`

GitHub Actions interprets this as 04:00 UTC, which is 12:00 PM daily in the Asia/Manila timezone (UTC+8). The workflow can also be started manually from the repository's Actions tab.

## Automated Tests

Run the complete suite with Node.js 20:

```bash
node --test tests/*.test.js
```

Coverage includes:

- Seven-business-day calculations and weekend handling.
- Scheduled follow-up precedence and terminal application statuses.
- Recommendation behavior for draft, unconfirmed, nonresponsive, and active applications.
- Discord embed splitting and message limits.
- Worker publish authentication and payload validation.
- Discord publish failures and KV persistence rollback.
- Discord interaction signature verification, ping acknowledgement, and shared pagination updates.

The Worker test loads the deployed Worker source in a Node.js test context and mocks the Discord and KV boundaries; it does not contact live Discord or Cloudflare services.

## Manual Execution

1. Open the repository's **Actions** tab.
2. Select **Daily Job Search Briefing**.
3. Click **Run workflow**.

## Pagination Lifecycle

The Worker stores the page data in KV under the published Discord message ID with a seven-day TTL. After that data expires, buttons return an ephemeral message asking for a new briefing. The published Discord message itself is not automatically deleted when the KV record expires.
