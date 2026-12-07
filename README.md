# Smart Donate AI Chatbot

This repository contains the chatbot source extracted from the Smart Donate
Shopify app. It is an **integration module**, not a separately installable
Shopify app. The existing Smart Donate app remains the host for Shopify admin
authentication, its Prisma client, the embedded app shell, and the routes the
assistant can open.

No donation application source, Shopify credentials, or `.env` file belongs in
this repository.

## Repository layout

```text
src/
  core/                         Reusable chatbot policy and provider helpers
  ui/                           React Router UI component and CSS
integrations/
  shopify-smart-donate/
    routes/                     Shopify API, support inbox, auth, and cleanup adapters
    lifecycle-integration.md    Host app mount, deletion, and auth contracts
prisma/
  schema.prisma                 Chatbot-only Prisma models
  migrations/                   Chatbot database changes, in order
tests/
  chatbot.test.mjs              AI policy and Gemini behavior tests
  human-support.test.mjs        Handoff, privacy, isolation, auth, and SSE tests
```

### Reusable code

- `src/core/chatbot-actions.ts` defines the action-key allowlist. The page
  labels and `/app/...` paths are Smart Donate-specific and must match the host.
- `src/core/chatbot-knowledge.server.ts` contains the support prompt, public
  help text, and private-detail/prompt-override filters. Update the product
  facts when Smart Donate features or plans change.
- `src/core/chatbot-gemini.server.ts` parses structured Gemini output and
  retries transient errors using fallback models.
- `src/core/chatbot-rate-limit.ts` defines separate per-shop rolling-hour limits for AI and human support.
- `src/ui/ChatbotSupport.tsx` and `src/ui/chatbot.css` implement the chat
  interface. The component expects the host to register `/api/chatbot`, pass
  the authenticated shop identifier, and provide React Router navigation. It
  supports AI and human messaging in one widget. Human messages stay in the
  host's support inbox; no external chat provider is opened.

### Smart Donate host adapters

Files under `integrations/shopify-smart-donate/routes/` use the host's
`authenticate.admin(request)` and Prisma client. They are route adapters, not
standalone handlers: when integrating them, bind their Shopify and database
imports (`@smart-donate/host/*`) to the existing host modules. Do not copy or
replace the host's `shopify.server.ts`, `db.server.ts`, app shell, or existing
webhook handlers.

The exact host TypeScript/Vite aliases, route wrappers, app-shell mount,
stylesheet inclusion, existing Shopify uninstall/shop-redaction hooks, and cron
authorization contract are documented in
[`integrations/shopify-smart-donate/lifecycle-integration.md`](./integrations/shopify-smart-donate/lifecycle-integration.md).

## Dependencies

The host app supplies these runtime dependencies:

- React and React Router (`react`, `react-router`)
- Shopify React Router authentication (`@shopify/shopify-app-react-router`)
- Shopify Prisma session storage (`@shopify/shopify-app-session-storage-prisma`)
- Prisma client and CLI (@prisma/client, prisma)
- openid-client 6.x for optional server-side OIDC agent login

The Gemini REST API uses the server's native fetch; no Google SDK is required.
Agent login uses openid-client on the server. Tests use Node's built-in runner
and TypeScript to exercise policy and support route behavior.

The host app must use a supported Node version (20.19+ or 22.12+) and Prisma
CLI/client versions compatible with the included schema and migrations. See
[`package.json`](./package.json) for the module's peer and test dependencies.

## Environment

Set these values in the **host application's server environment**:

| Variable | Required | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | Yes | Server-only Google AI Studio API key. Never expose it to browser code. |
| `GEMINI_MODEL` | No | Primary model; defaults to `gemini-3.8-flash`. |
| `DATABASE_URL` | Yes, for host Prisma | Existing MySQL database connection used by the host Prisma client. |
| `CRON_SECRET` | Yes, for cleanup | Bearer secret checked by the host cron authorization helper. |
| `SUPPORT_OIDC_ISSUER` | Yes, for agent login | OIDC issuer URL used for discovery. |
| `SUPPORT_OIDC_CLIENT_ID` | Yes, for agent login | Confidential web-client ID. |
| `SUPPORT_OIDC_CLIENT_SECRET` | Yes, for agent login | Server-only confidential web-client secret. |
| `SUPPORT_OIDC_REDIRECT_URI` | Yes, for agent login | Exact HTTPS callback: `https://<app-domain>/api/support/auth/callback`. |
| `SUPPORT_AGENT_EMAILS` | Yes, for agent login | Comma-separated allowlist; OIDC email must be verified. |

`SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SCOPES`, and `SHOPIFY_APP_URL` are
host Shopify app configuration, not chatbot-owned credentials. The chatbot
must use the host's existing authenticated Shopify session rather than
introducing a second session store.

See [`.env.example`](./.env.example) for names only. Do not put real secrets in
Git or copy the Smart Donate `.env` file into this repository.

## Database

The schema contains the four chatbot models plus support agents, agent sessions,
OIDC login states, and per-agent conversation-read cursors. Conversations retain
their authenticated Shopify shop key; agent inbox access is intentionally
cross-store and restricted to approved agents. Messages cascade-delete with
their conversation.

For the Smart Donate integration:

1. Add the chatbot models from `prisma/schema.prisma` to the host's existing
   Prisma schema; retain the host's `Session` and all donation models.
2. Apply all four migration directories in timestamp order. The first two add
   chatbot history and rolling rate limits; the next two add human support and
   support-quality fields.
3. Generate the Prisma client and deploy migrations using the host app's
   existing Prisma workflow.

Do not replace the host schema with this chatbot-only schema.

## Request and privacy behavior

- The API authenticates every request with the host's Shopify admin session.
  The session shop is the tenant key for history, persistence, and rate
  limiting.
- The widget discloses Gemini processing and retention. AI messages are checked
  for common private details and prompt overrides before Gemini is called. Human
  support messages bypass those Gemini-specific filters and are stored for agents.
  Detection is a safeguard, not a guarantee.
- Gemini receives the current question, the static Smart Donate help content,
  and up to 12 recent messages when the history passes the safety checks.
- Chat exchanges are stored for up to 30 days. The UI can clear the current
  conversation. The host must schedule `GET /api/cron/chatbot-cleanup` at least
  daily with `Authorization: Bearer <CRON_SECRET>`.
- AI and human messages have separate per-shop rolling-hour limits (20 and 60
  requests). The route returns explicit validation, provider, rate-limit, and
  storage errors.
- The assistant has no Shopify data tools or function calling. Its suggested
  navigation actions are restricted to the allowlist.
The human handoff keeps customers in the same widget and routes messages to the internal support inbox. Agents use the OIDC-protected /support dashboard. SSE plus periodic reconciliation keeps messages and statuses current.

The current model fallback order is the configured/default model, then
`gemini-3.5-flash-lite`, then `gemini-3.6-flash` for HTTP 503 or transient
request errors.

## Development and tests

```sh
npm install
npm test
```

The suite covers sensitive-input and prompt-override detection, allowlisted
navigation, rolling-window calculations, structured Gemini output parsing,
provider fallback, human handoff, human-message privacy behavior, shop isolation,
auth helpers, SSE event versions, and history cursors. Host-specific Shopify
authentication and database integration still require verification in the host.

## Integration checklist

Before enabling the assistant in a host:

1. Mount `ChatbotSupport` in the authenticated app shell and include
   `chatbot.css`.
2. Register the authenticated `/api/chatbot` loader/action and the protected
   cleanup route.
3. Pass the server-authenticated shop to the component; do not trust a
   browser-supplied shop identifier for authorization.
4. Merge the chatbot Prisma models and apply all four migrations in order.
5. Add chatbot record deletion to the existing uninstall and shop-redaction
   transactions without removing other host cleanup behavior.
6. Configure `GEMINI_API_KEY`, review Google's data terms, and schedule the
   cleanup endpoint with the host's cron secret.
7. Register the OIDC callback with the identity provider and configure the
   approved agent email allowlist.
8. Register the human-support API routes and /support dashboard described in
   the lifecycle integration guide.
9. Verify Smart Donate page actions, in-widget handoff, privacy language, and
   retention policy against the host.
