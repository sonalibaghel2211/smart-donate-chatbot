# Smart Donate host integration

This repository is a reusable chatbot module, not a standalone Shopify app.
The host keeps ownership of Shopify admin authentication, its Prisma client,
the embedded app shell, route registration, and webhooks. Do not copy the wider
Smart Donate app into this module.

## Host aliases

Map the module imports in the host TypeScript/Vite configuration:

- @smart-donate/host/* maps to ./app/*
- @smart-donate/chatbot/* maps to ../ai-chatbot/*

The adapters use the existing host modules app/shopify.server.ts,
app/db.server.ts, and app/utils/cron-auth.server.ts. Do not create another
Shopify session store or accept a shop identifier from request JSON. Add the
module checkout to Vite server.fs.allow if it is outside the host app root.

## Customer widget and route registration

Render src/ui/ChatbotSupport.tsx in the authenticated app shell, pass the shop
from the verified Shopify admin session, and include src/ui/chatbot.css in the
shell stylesheet links. Customers remain in this widget when requesting an
agent.

Add host route wrappers for these module adapters:

- api.chatbot.tsx: loader and action
- api.chatbot.events.tsx: loader
- api.cron.chatbot-cleanup.tsx: loader
- api.support.auth.login.tsx: loader
- api.support.auth.callback.tsx: loader
- api.support.auth.logout.tsx: action
- api.support.conversations.tsx: loader and action
- api.support.conversations.$id.tsx: loader and action
- api.support.events.tsx: loader
- support.tsx: loader, links, and default dashboard component

Each route is under integrations/shopify-smart-donate/routes and can be
re-exported using the @smart-donate/chatbot alias. Keep the customer API
scoped to the authenticated Shopify shop. Approved support agents use a
separate session and can work in the shared cross-store inbox. The widget and
dashboard use SSE with periodic reconciliation.

## Prisma and dependency setup

Merge the models in this repository's prisma/schema.prisma into the host
schema. Retain the host Session and donation models. Apply the four chatbot
migration directories in timestamp order, then generate the host Prisma Client
and deploy migrations through the host's database workflow. The host supplies
Prisma, React, React Router, and Shopify authentication packages. Install
openid-client 6.x on the server to enable OIDC agent login.

Preserve existing uninstall and shop-redaction work. Add only these chatbot
deletions inside the existing host transactions:

    await tx.chatConversation.deleteMany({ where: { shop } });
    await tx.chatbotRateLimit.deleteMany({ where: { shop } });

Messages and rate-limit events cascade-delete through their relations. Keep
the host's donation and session cleanup intact.

## OIDC agent login

Configure these server-side values:

- SUPPORT_OIDC_ISSUER
- SUPPORT_OIDC_CLIENT_ID
- SUPPORT_OIDC_CLIENT_SECRET
- SUPPORT_OIDC_REDIRECT_URI=https://<app-domain>/api/support/auth/callback
- SUPPORT_AGENT_EMAILS as a comma-separated list of approved emails

Register the exact HTTPS redirect URI with the identity provider. Login uses
OIDC authorization code flow with PKCE, nonce, a short-lived HttpOnly/Secure
state cookie, and an eight-hour HttpOnly/Secure session cookie. Never expose
the confidential client secret in browser code. Schedule the cleanup route at
least daily using CRON_SECRET to remove expired conversations, rate events,
agent sessions, and login states.

## Future native clients

A future Android application should use native OIDC authorization-code-with-
PKCE and a documented short-lived bearer-token, refresh, and revocation
contract. Do not embed the confidential web client secret in a native app.
FCM device registration and push notifications are future work and are not
implemented by this module.
