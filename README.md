# 🍱 HelloFresh API & CLI 🚀

A Node.js tool to interact with the HelloFresh API. It offers both a **CLI interface** 💻 to manage your orders from the terminal, and an **Express REST API server** 🌐 to retrieve your subscription, delivery, and weekly menu information (including recipe images 📸) for frontend integrations.

---

## 📋 Requirements

- Node.js >= 18 🟢
- A HelloFresh account 📦 (French market by default 🇫🇷)

---

## ⚙️ Installation

```bash
npm install
```

---

## 🛠️ Configuration

Copy the example env file and fill in your credentials:

```bash
cp .env.example .env
```

Modify the `.env` file with your HelloFresh credentials:

```env
USERNAME=your_email@example.com
PASSWORD=your_password
BASE_URL=https://www.hellofresh.fr   # optional, defaults to hellofresh.fr
COUNTRY=FR                           # optional, defaults to FR
LOCALE=fr-FR                         # optional, defaults to fr-FR
PORT=3000                            # optional, defaults to 3000
```

> 🔑 **Note:** Authentication tokens are cached locally in `auth.json` and refreshed automatically.

---

## 🌐 1. REST API Server

Start the API server locally:

```bash
npm start
```

📡 The server runs on `http://localhost:3000` by default.

### 🛣️ Endpoints

#### 💓 `GET /health`
Health check endpoint for deployments (e.g., Coolify). Returns `{ "status": "ok", "uptime": <seconds> }` immediately without authenticating.

#### 💳 `GET /api/subscriptions`
Retrieve active subscriptions.

#### 🚚 `GET /api/delivery`
Retrieve delivery details for a given week.
- **Query Parameters**:
  - `subscriptionId` 🆔 (optional, defaults to first active subscription)
  - `week` 📅 (optional, ISO week format, e.g. `2026-W24`, defaults to next actionable week)

#### 🍽️ `GET /api/menu`
Get the structured selected weekly menu including recipe images.
- **Query Parameters**:
  - `subscriptionId` 🆔 (optional)
  - `week` 📅 (optional, e.g. `2026-W24`)

**Example Response 📝:**
```json
{
  "week": "2026-W24",
  "dateRange": "8 Jun – 14 Jun, 2026",
  "subscriptionId": "2442706",
  "items": [
    {
      "id": "69a17f14b83c0c3e7ed09ffb",
      "type": "meal",
      "name": "Lieu snacké, chorizo & orzo au paprika fumé",
      "headline": "avec des courgettes & des poivrons",
      "quantity": 1,
      "image": "https://img.hellofresh.com/q_auto/recipes/image/HF_Y25_R230_W30_FR_QFR24706-4_edit_coconut_Main_3_high-67c19a8c.jpg",
      "websiteUrl": "https://www.hellofresh.fr/recipes/lieu-snacke-chorizo-and-orzo-pilaf-69a17f14b83c0c3e7ed09ffb"
    }
  ]
}
```

---

## 💻 2. CLI Usage

Execute CLI commands:

```bash
node index.js <command> [options]
```

### 🛠️ Commands

- **`node index.js login`** 🔑: Authenticate and cache credentials.
- **`node index.js subscriptions`** 💳: List all active subscriptions.
- **`node index.js delivery [options]`** 🚚: Check the delivery status.
- **`node index.js menu [options]`** 🍱: Display the selected meals and add-ons in the terminal.

#### Options for CLI ⚙️:
- `-s, --subscription <id>`: Subscription ID.
- `-w, --week <week>`: Week in ISO format (e.g. `2026-W24`).

**Example CLI command 💡:**
```bash
node index.js menu --week 2026-W24
```

---

## 📅 How the Week Targeting Works

The application automatically computes the next actionable week based on the HelloFresh Thursday night cutoff:

| Current day | Target week |
|---|---|
| Monday to Thursday | Current week + 1 📅 |
| Friday to Sunday | Current week + 2 🔒 (W+1 is locked) |
