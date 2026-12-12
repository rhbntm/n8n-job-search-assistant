# n8n Job Search Assistant

A self-hosted n8n workflow that monitors internship and job application follow-ups and sends a daily briefing to Discord.

## Overview

The workflow retrieves application records from a Notion database, identifies follow-ups that are overdue, due today, or coming up within the next seven days, and sends a formatted summary to a Discord channel.

## Workflow Architecture

```text
Schedule Trigger
      ↓
Notion — Get Application Pages
      ↓
Code — Process Follow-ups
      ↓
HTTP Request — Send Discord Message
```

## Features

- Daily automated briefing at 12:00 PM.
- Asia/Manila timezone support.
- Identifies overdue follow-ups.
- Identifies follow-ups due today.
- Identifies upcoming follow-ups within seven days.
- Includes company, role, follow-up date, and next action.
- Sends notifications through a Discord webhook.
- Reads application records without modifying them.

## Tech Stack

- [n8n](https://n8n.io/) — Workflow automation
- [Notion](https://www.notion.so/) — Application tracking database
- [Discord](https://discord.com/) — Notifications
- JavaScript — Follow-up processing and message formatting

## Requirements

- A running n8n instance.
- A Notion integration with access to your Applications database.
- A Discord server and channel with a webhook.
- An Applications database containing the required properties.

### Expected Notion Properties

| Property | Purpose |
|---|---|
| Company / Program | Application name |
| Role | Position applied for |
| Next Action | Planned follow-up action |
| Next Follow-up | Follow-up date |

The workflow expects the corresponding n8n output fields to be `property_company_program`, `property_role`, `property_next_action`, and `property_next_follow_up`.

## Setup

1. Import `workflow.json` into your n8n instance.
2. Configure your own Notion API credentials.
3. Select your Applications data source.
4. Create a Discord webhook and configure the HTTP Request node.
5. Set the workflow timezone to `Asia/Manila`.
6. Activate the workflow.

**Security:** Never commit actual Discord webhook URLs, API credentials, or private application records. Configure your own credentials after importing the workflow.

## Schedule

The workflow is configured to run daily at 12:00 PM Philippine time.

## Project Status

The initial workflow has been configured, activated, and tested with Discord notifications.

This project is intended as a personal job-search automation tool and a practical demonstration of API integration and workflow automation.