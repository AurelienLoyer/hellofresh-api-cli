# hellofresh-api

A Node.js CLI to interact with the HelloFresh API — check your deliveries, list subscriptions, and display your weekly menu directly from the terminal.

## Requirements

- Node.js >= 18
- A HelloFresh account (French market by default)

## Installation

```bash
npm install
```

## Configuration

Copy the example env file and fill in your credentials:

```bash
cp .env.example .env
```

```env
USERNAME=your_email@example.com
PASSWORD=your_password
BASE_URL=https://www.hellofresh.fr   # optional, defaults to hellofresh.fr
COUNTRY=FR                           # optional, defaults to FR
LOCALE=fr-FR                         # optional, defaults to fr-FR
```

> Authentication tokens are cached locally in `auth.json` and refreshed automatically.

## Usage

```bash
node index.js <command> [options]
```

---

## Commands

### `login`

Authenticate with the HelloFresh API and save the token locally. Useful to verify your credentials or force a token refresh.

```bash
node index.js login
```

---

### `subscriptions`

List all your subscriptions. Use this to retrieve your `subscriptionId`.

```bash
node index.js subscriptions
```

---

### `delivery`

Check the status of a delivery for a given week.

```bash
node index.js delivery [options]
```

| Option | Description |
|---|---|
| `-s, --subscription <id>` | Subscription ID (optional, auto-cached on first use) |
| `-w, --week <week>` | Week in ISO format, e.g. `2026-W17` (optional, defaults to next actionable week) |

**Examples:**

```bash
# Next actionable week, auto-detected subscription
node index.js delivery

# Specific week
node index.js delivery --week 2026-W17

# Specific week and subscription
node index.js delivery --week 2026-W17 --subscription abc123
```

---

### `menu`

Display the selected meals and extras for a given week.

```bash
node index.js menu [options]
```

| Option | Description |
|---|---|
| `-s, --subscription <id>` | Subscription ID (optional, auto-cached on first use) |
| `-w, --week <week>` | Week in ISO format, e.g. `2026-W17` (optional, defaults to next actionable week) |

**Examples:**

```bash
# Next actionable week, auto-detected subscription
node index.js menu

# Specific week
node index.js menu --week 2026-W17
```

---

## How the week targeting works

The CLI automatically computes the next actionable week based on the HelloFresh Thursday night cutoff:

| Current day | Target week |
|---|---|
| Monday to Thursday | Current week + 1 |
| Friday to Sunday | Current week + 2 (W+1 is already locked) |

---

## Token management

On first run the CLI will:
1. Initialize a session (homepage cookies)
2. Log in with your credentials
3. Save the token to `auth.json`

On subsequent runs it checks expiry and refreshes the token automatically. Both `.env` and `auth.json` are gitignored.
