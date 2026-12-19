# Job Search Assistant

A GitHub Actions automation that checks internship and job application follow-ups in Notion and sends a daily briefing to Discord.

## Features

- Daily automated briefing at 12:00 PM Philippine time.
- Identifies overdue follow-ups.
- Identifies follow-ups due today.
- Identifies upcoming follow-ups within seven days.
- Recommends next actions based on application status and contact history.
- Calculates suggested follow-up dates using a seven-business-day threshold, excluding weekends.
- Respects explicitly scheduled follow-up dates and never modifies Notion records.
- Includes company, role, follow-up date, and next action.
- Sends notifications through a Discord webhook.
- Splits long summaries and recommendation lists across multiple Discord messages instead of truncating them; each message stays within Discord's embed count and text limits.
- Supports manual execution through GitHub Actions.
- Reads Notion records without modifying them.

## Architecture

```text
GitHub Actions (Scheduled Trigger)
          |
          v
    JavaScript Script
          |
          v
      Notion API
          |
          v
  Follow-up Processing
          |
          v
     Discord Webhook
```

## Tech Stack

- GitHub Actions — Scheduled execution
- JavaScript (Node.js 20) — Processing and API integration
- Notion API — Application data retrieval
- Discord Webhooks — Notifications

## Project Structure

```text
.
├── .github/
│   └── workflows/
│       └── daily-briefing.yml
├── src/
│   ├── briefing.js
│   ├── follow-up-intelligence.js
│   └── discord-embeds.js
├── tests/
│   ├── follow-up-intelligence.test.js
│   └── discord-embeds.test.js
├── workflow.json
├── .gitignore
└── README.md
```

`workflow.json` preserves the original n8n implementation for reference.

## Requirements

- GitHub repository with Actions enabled.
- Notion integration with access to the Applications data source.
- Discord server with a configured webhook.

### Required Notion Properties

| Property | Purpose |
|---|---|
| Company / Program | Application name |
| Role | Position applied for |
| Next Action | Planned follow-up action |
| Next Follow-up | Follow-up date |

## GitHub Secrets

Configure these under **Settings → Secrets and variables → Actions**:

| Secret | Description |
|---|---|
| `NOTION_API_KEY` | Notion integration secret |
| `NOTION_DATA_SOURCE_ID` | Applications data source ID |
| `DISCORD_WEBHOOK_URL` | Discord webhook URL |

Never commit actual credentials, webhook URLs, or private application records.

## Schedule

The workflow uses this cron expression:

`0 4 * * *`

This corresponds to 12:00 PM daily in the Asia/Manila timezone (UTC+8).

GitHub Actions uses UTC for scheduled workflows.

## Automated Tests

The workflow runs the recommendation-engine tests before sending the daily briefing:

`node --test tests/*.test.js`

Tests cover the seven-business-day threshold, weekend exclusion, suggested-date calculation, last-contact precedence, scheduled follow-up precedence, missing reference dates, closed applications, and Discord embed pagination/limits.

## Manual Execution

1. Open the repository's Actions tab.
2. Select Daily Job Search Briefing.
3. Click Run workflow.

## Project Status

The GitHub Actions implementation has been manually tested successfully. Daily scheduled execution is configured.