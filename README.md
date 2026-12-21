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

The authenticated Smart Donate admin includes a floating assistant for AI help and internal human support. Customers stay in the same chat widget when they request an agent; conversations appear in the web support inbox at `/support`. No external chat platform is opened. Customer chat APIs are scoped to the authenticated Shopify shop. Approved support agents can access conversations across stores.

Configure these server-side environment variables to enable the Groq-powered assistant:

- `GROQ_API_KEY` — server-only Groq API key. Never expose it to browser code.
- `GROQ_MODEL` — optional model ID; defaults to `openai/gpt-oss-120b`. The assistant retries once with that same configured model after a transient network timeout or HTTP 503.

The API key is not included in this repository. Check the Groq project’s current model access, rate limits, billing, and data terms before enabling the assistant. The widget explains the 30-day chat retention and advises merchants not to submit private store, order, customer, or donor details; common emails, phone numbers, order/customer references, some names and street addresses, and store URLs are blocked server-side before a Groq request. Human-support messages go to the approved support team and are stored in the same conversation history. This detection is a safeguard, not a guarantee.

How a question is answered:

1. **Written answer, no AI.** The question is compared with the help library in `app/utils/chatbot-help.server.ts`. A clear match returns that answer, and how-to answers also open a guided tour (`app/utils/chatbot-guides.ts`).
2. **AI with search results (RAG).** If articles are related but none is a clear match, only those articles (up to 5) go to the AI. If the AI fails or is at its limit, the closest topics are offered instead.
3. **Not covered.** Anything else gets a short reply that points to human support. No AI is used.

Matching runs on the server's CPU with a small embedding model (about 23 MB, downloaded once from Hugging Face to `app_data/chatbot-models` and loaded at server start). Its runtime needs glibc, so it does not load on Alpine images such as the current Dockerfile's. There, keyword search picks the articles and most questions use the AI.

To improve answers, add real merchant phrasings or correct the text in `chatbot-help.server.ts`, then run `npm run eval:chatbot`. No training is involved.

Set `CHATBOT_AI_PROVIDER` to choose the AI: `groq` (default), `ollama` (a local model, set with `OLLAMA_URL` and `OLLAMA_MODEL`), or `off`.

In the `/support` inbox, agents get draft replies from the same library, without AI. While they type, the whole reply is checked and a corrected version is offered. This uses no AI, sends nothing to a server and has no limit: Harper finds misspelled words in the browser, and the word lists and rules in `app/utils/reply-fixes.ts` fix spelling, grammar, word order and punctuation. To improve it, add shorthand, common words or sentences to the lists there.

When the AI answers from one article, it returns that article's key, and the server opens the article's guide. That is how misspelled questions still get a guided tour.

**Report a problem**, in the chat and on the Help page, starts a human support chat that includes the page the merchant is on. It appears in the `/support` inbox.

The assistant does not use function calling or access Shopify or external tools. When the AI is needed, it sends the current question, up to 6 recent AI messages from that chat, and the related help articles to Groq using OpenAI-compatible chat completions and strict JSON Schema output. The configured model supports this structured-output mode. Recent history is omitted if it contains detected private details or an obvious prompt override. Successful chat messages are stored per shop with a 30-day retention period; merchants can clear an AI chat in the UI. AI and human support each have a separate per-shop rolling-hour rate limit. Schedule the authenticated `GET /api/cron/chatbot-cleanup` endpoint at least daily to delete expired conversations, old rate-limit events, expired agent sessions, and expired OIDC login states. The cleanup endpoint requires the shared `CRON_SECRET` bearer token.

### Human support agent configuration

Set these server-side environment variables in each application environment:

- `SUPPORT_OIDC_ISSUER` — the OIDC issuer URL used for discovery.
- `SUPPORT_OIDC_CLIENT_ID` and `SUPPORT_OIDC_CLIENT_SECRET` — credentials for a confidential OIDC web client.
- `SUPPORT_OIDC_REDIRECT_URI` — the exact public HTTPS callback URL: `https://<app-domain>/api/support/auth/callback`.
- `SUPPORT_AGENT_EMAILS` — comma-separated, approved agent email addresses. Login requires an OIDC-verified email matching this allowlist.

Register the exact value of `SUPPORT_OIDC_REDIRECT_URI` as an allowed callback/redirect URI in the OIDC provider. The login uses authorization code flow with PKCE, nonce, and a short-lived secure browser-bound state cookie. The support session cookie is also Secure and HttpOnly, so production must serve `/support` over HTTPS. The support inbox uses the existing Prisma database and Shopify application server; it does not require Redis or a separate messaging service.

For a release containing human support, first back up the database and run `npx prisma migrate deploy` against the target `DATABASE_URL`. This applies the human-support and support-quality migrations, including the support tables, AI request lease fields, and separate rate-limit channel. Then deploy the application code and configure the environment variables above. Do not run a Shopify deployment command as part of this database setup. Confirm the daily cron job still calls `/api/cron/chatbot-cleanup` with `CRON_SECRET`.

The web inbox at `/support` is shared by allowlisted agents. Merchant reads and writes stay scoped to their authenticated Shopify shop. See the [Android app setup and phone acceptance checklist](android-support-app/README.md) and the [mobile API contract](docs/MOBILE_SUPPORT_API.md).

### Several apps in one inbox

Other Shopify apps can send their support chats to this inbox. Set `SUPPORT_PROJECTS` as described in [support projects](docs/support-projects.md).

### Mobile support configuration

- `SUPPORT_OIDC_ANDROID_CLIENT_ID` is the public/native client at the existing OIDC issuer. Comma-separated client IDs are supported. Register the exact callback URI and enable PKCE S256.
- `SUPPORT_MOBILE_ACCESS_TTL_SECONDS` defaults to `900` and accepts 1–3600.
- `SUPPORT_MOBILE_REFRESH_TTL_DAYS` defaults to `30` and accepts 1–365. Rotation issues a replacement expiry.
- `FCM_ENABLED` defaults to `false`. Set it to `true` after configuring Firebase.
- `FIREBASE_SERVICE_ACCOUNT_JSON` is raw or base64-encoded service account JSON stored in the server's secret store. The account needs permission to send FCM HTTP v1 messages.
- The cleanup cron also removes expired and revoked mobile refresh records after seven days.

For staging, confirm the Android application ID before registering the app with Firebase and your identity provider. Back up the staging database, run `npx prisma migrate deploy` with the staging connection, deploy the server code, then set the new environment variables and restart. Use the [staging phone checklist](android-support-app/README.md#verify-a-real-staging-phone) after building the configured APK.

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
