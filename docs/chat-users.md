# Chat Users - Full Flow Guide

This document describes the complete flow for exporting Telegram users from a chat, group, or channel with `chat-users.mjs`.

## Prerequisites

1. Telegram API credentials (`API ID` and `API Hash`) — see [README](../README.md#how-to-get-your-telegram-api-id-and-api-hash)
2. [Bun](https://bun.sh/) or Node.js 20+ installed
3. A Telegram user account that can access the target chat
4. A `.env` file configured with your credentials, or interactive input on first run

## Quick Start

The simplest run:

```bash
bun chat-users.mjs
```

The script will ask for:
- `TELEGRAM_API_ID`
- `TELEGRAM_API_HASH`
- `TELEGRAM_PHONE`
- chat reference

It saves the export to:

```text
data/{chat_username}/users.json
data/{chat_username}/users.csv
```

## Supported Chat References

The script accepts all of these:

```bash
# Public username
bun chat-users.mjs --chat @mygroup

# Plain username
bun chat-users.mjs --chat mygroup

# Numeric chat ID
bun chat-users.mjs --chat -1001234567890

# Public Telegram link
bun chat-users.mjs --chat https://t.me/mygroup

# Telegram Web link
bun chat-users.mjs --chat https://web.telegram.org/k/#@mygroup
```

If a direct resolve fails, the script falls back to fuzzy matching across dialogs already visible to your account.

## Configuration Options

| CLI Argument | Environment Variable | Default | Description |
|--------------|----------------------|---------|-------------|
| `--chat`, `-c` | `TELEGRAM_CHAT_USERNAME` or `TELEGRAM_CHAT_ID` | *(prompt)* | Target chat reference |
| `--with-about` | `TELEGRAM_INCLUDE_ABOUT=1` | `false` | Fetch full user profiles to enrich records with `about`/bio and extra metadata |
| `--participant-limit` | `TELEGRAM_PARTICIPANTS_LIMIT` | `0` | Limit direct participant enumeration; `0` means no explicit limit |
| `--verbose`, `-v` | — | `false` | Enable verbose logging |
| `--help`, `-h` | — | — | Show help and exit |

## Examples

### Export users from a public group

```bash
bun chat-users.mjs --chat @mygroup --verbose
```

### Export from a Telegram Web link

```bash
bun chat-users.mjs --chat https://web.telegram.org/k/#@mygroup
```

### Include `about`/bio and extra fields

```bash
bun chat-users.mjs --chat @mygroup --with-about --verbose
```

### Fully automated via `.env`

```dotenv
TELEGRAM_API_ID=your_api_id
TELEGRAM_API_HASH=your_api_hash
TELEGRAM_PHONE=+1234567890
TELEGRAM_CHAT_USERNAME=@target_chat
TELEGRAM_INCLUDE_ABOUT=1
TELEGRAM_PARTICIPANTS_LIMIT=0
```

Then run:

```bash
bun chat-users.mjs
```

## Output Format

The script writes both JSON and CSV.

### `users.json`

Each record may contain:

```json
{
  "id": "602552",
  "username": "sam0sva1",
  "firstName": "K.",
  "lastName": "N.",
  "fullName": "K. N.",
  "about": "Not made by design. Now: 🇷🇺",
  "phone": null,
  "bot": false,
  "deleted": false,
  "premium": false,
  "verified": false,
  "fake": false,
  "scam": false,
  "restricted": false,
  "langCode": null,
  "commonChatsCount": 1,
  "privateForwardName": null,
  "telegramUrl": "https://t.me/sam0sva1"
}
```

### `users.csv`

CSV uses the same schema and is ready for import into spreadsheets or databases.

## How Users Are Discovered

The script combines several sources:

1. Direct participant enumeration via Telegram participants API
2. Message authors from the full visible history
3. Join/leave/add/remove service messages
4. Forward metadata
5. Mention entities
6. Shared contact messages
7. Optional `GetFullUser` enrichment for `about` and extra metadata

This makes the export more complete than relying only on `getParticipants`.

## Important Limitation: Telegram Visibility Rules

Telegram may show the total member count but still hide the actual member roster from your account.

In practice this means:

- you may see `427 members`
- but `getParticipants` may return only a small visible subset
- the rest can only be recovered from visible message history

So the export count is:

- **all users visible to your account through API**
- **not necessarily all members in the group**

For a full roster you usually need:

1. an admin/owner account
2. a chat where participant visibility is not restricted for your account

## Rate Limits

When `--with-about` is enabled, the script calls `users.GetFullUser` repeatedly and Telegram may return flood-wait pauses. The script tolerates this, but large groups can take noticeably longer.

## Running Tests

Unit tests for the chat user helpers:

```bash
bun test tests/chat-users.test.mjs
```
