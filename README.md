# Smart Donate

Smart Donate is a Shopify app that enables merchants to seamlessly collect donations across their store. It allows customers to contribute to campaigns or causes directly from product pages, cart, or checkout, ensuring a smooth and integrated donation experience.

---

## Features

### Donation Management

- Automatically creates and syncs a Shopify donation product
- Supports predefined donation amounts (e.g., $10, $25, $50)
- Allows custom donation input
- Enables recurring donations (weekly, monthly, yearly)
- Supports multiple donation campaigns

---

### Receipts and Compliance

- Sends automatic donation receipts after checkout
- Allows re-sending receipts from the admin panel
- Supports customizable email templates
- Automatically tags customers as Donor or Recurring Donor
- Tags orders as donation-related

---

### Storefront Integration

- Adds donation widgets to product, cart, checkout, and home pages
- Supports “In Honor / Memory Of” donation fields
- Includes round-up donation functionality in cart
- Displays campaign goal progress
- Fully customizable using Online Store 2.0 App Blocks

---

### Analytics and Dashboard

- Tracks total donations and revenue
- Provides campaign-level performance insights
- Displays average donation values
- Offers detailed reporting

---

### Backend and Operations

- Supports tier-based pricing plans (Free, Pro, Enterprise)
- Integrates Shopify webhooks for real-time updates
- Handles subscriptions and order events
- Designed for scalability and performance

---

## How It Works

### Customer Flow

1. Customer visits the store
2. Donation widget is displayed
3. Customer selects or enters a donation amount
4. Donation is added to the cart
5. Customer completes checkout
6. Receipt is generated and sent automatically

### Merchant Flow

1. Install the app
2. Create donation campaigns
3. Configure donation settings
4. Add the widget using theme editor
5. Monitor performance through the dashboard

---

## Tech Stack

- Shopify Embedded App
- Shopify Polaris (Admin Interface)
- Theme App Extensions (App Blocks)
- Shopify Subscriptions API
- Webhooks for event handling
- Backend (Node.js or equivalent scalable framework)

---

## Installation (Development)

```bash
# Clone the repository
git clone <repository-url>

# Navigate to the project directory
cd <project-folder>

# Install dependencies
npm install

# Run the development server
npm run dev
```

## AI Support Assistant

The authenticated Smart Donate admin includes a floating AI assistant that replaces Tawk.to's floating launcher. The assistant uses public Smart Donate help content, can navigate only to allowlisted app pages, and offers a Talk to a human handoff through the existing Tawk.to widget. It does not read Shopify shop, order, customer, or donor records.

Configure these server-side environment variables to enable Gemini:

- `GEMINI_API_KEY` — API key created in Google AI Studio. Keep it on the server and never expose it to browser code.
- `GEMINI_MODEL` — optional model ID; defaults to `gemini-3.8-flash`. If Gemini returns HTTP 503 or a transient request timeout, the assistant retries once with `gemini-3.6-flash`.

The API key is not included in this repository. Check the Google AI Studio project’s current model access, rate limits, billing, and data terms before enabling the assistant. Google states that free-tier prompts and responses may be used to improve its products. The UI discloses this and requires merchant acknowledgement before sending questions. Merchants are instructed not to submit private store, order, customer, or donor details; common emails, phone numbers, order/customer references, some names and street addresses, and store URLs are blocked server-side before a provider request. This detection is a safeguard, not a guarantee, so account-specific questions should go to a person.

The assistant has no function calling or access to Shopify or external tools. It sends the current question, up to 12 recent messages from that chat, and the static public help knowledge base to Gemini. Recent history is omitted if it contains detected private details or an obvious prompt override. Successful chat messages are stored per shop with a 30-day retention period; merchants can clear a chat in the UI. A per-shop rolling-hour rate limit allows up to 20 requests. Schedule the authenticated `GET /api/cron/chatbot-cleanup` endpoint at least daily to delete expired conversations and old rate-limit events. The cleanup endpoint requires the shared `CRON_SECRET` bearer token.

---

## Scheduled Cron Requests

- Send the shared `CRON_SECRET` in the `Authorization` header for every scheduled cron request. Do not put it in the URL. For example:

  ```bash
  curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<app-domain>/api/cron/reminders
  curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<app-domain>/api/cron/payment-recovery
  curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<app-domain>/api/cron/billing
  curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<app-domain>/api/cron/refund-processing
  curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<app-domain>/api/cron/order-processing
  curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<app-domain>/api/cron/chatbot-cleanup
  ```

- Bearer header authentication (`Authorization: Bearer <CRON_SECRET>`) is required on all scheduled cron requests; query-string secret parameters are rejected with HTTP 401.
- The legacy-plan backfill endpoint uses the same header. Its dry run is `GET /api/cron/backfill-legacy`; to apply changes, use `POST /api/cron/backfill-legacy?dry=0` with the same header.
- Missing or invalid credentials receive HTTP 401.

## Database Migrations Note

- Run `npx prisma migrate deploy` before deploying application code so required tables and columns exist.
- Keep migration files and `_prisma_migrations` history intact. Do not remove or edit records for migrations that have already been applied.

---

## Usage

- Install the app on a Shopify store
- Create a donation campaign from the admin dashboard
- Add the donation widget via Theme Editor
- Start collecting donations

---

Developed by Galaxy Weblinks
