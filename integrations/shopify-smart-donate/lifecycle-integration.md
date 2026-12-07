# Smart Donate host integration points

This repository intentionally does not contain Smart Donate's broader Shopify
app, database client, app shell, or webhook implementations. Keep those
existing files in the host and make only the chatbot-specific additions below.

## Authenticated app shell

- Render `src/ui/ChatbotSupport.tsx` in the authenticated app shell.
- Pass the shop from the server-verified Shopify admin session.
- Include `src/ui/chatbot.css`.
- Keep the chat component under the existing Shopify embedded-app and React
  Router providers.
- Retain the host's Tawk window type declarations if using the current live-chat
  handoff; `ChatbotSupport` uses `Window.Tawk_API` and `Window.Tawk_LoadStart`.
- The component expects `/api/chatbot` on the same origin. It stores only the
  current conversation ID in session storage, namespaced by shop.

## API route bindings

The route adapters in `routes/` require:

- React Router's `LoaderFunctionArgs` and `ActionFunctionArgs`.
- `authenticate.admin(request)` from the existing Smart Donate
  `shopify.server.ts`.
- The existing Prisma client from `db.server.ts`, with the chatbot models
  merged into the host schema.
- The reusable helpers from `src/core/`.

The source uses `@smart-donate/host/*` import aliases as explicit integration
boundaries. Assuming this repository is checked out beside Smart Donate at
`../ai-chatbot`, add the following paths under `compilerOptions` in the host's
`tsconfig.json`:

```json
{
  "paths": {
    "@smart-donate/host/*": ["./app/*"],
    "@smart-donate/chatbot/*": ["../ai-chatbot/*"]
  }
}
```

With the host's existing `vite-tsconfig-paths` plugin, the three host imports
resolve as follows:

| Import | Host file |
| --- | --- |
| `@smart-donate/host/shopify.server` | `app/shopify.server.ts` |
| `@smart-donate/host/db.server` | `app/db.server.ts` |
| `@smart-donate/host/utils/cron-auth.server` | `app/utils/cron-auth.server.ts` |

If the chatbot checkout is elsewhere, change only the `@smart-donate/chatbot/*`
target to its actual path. Do not add a second Shopify session store or accept
the tenant shop from request JSON.

The host can register the external adapters with small route wrappers:

```ts
// app/routes/api.chatbot.tsx
export { loader, action } from "@smart-donate/chatbot/integrations/shopify-smart-donate/routes/api.chatbot";

// app/routes/api.cron.chatbot-cleanup.tsx
export { loader } from "@smart-donate/chatbot/integrations/shopify-smart-donate/routes/api.cron.chatbot-cleanup";
```

In the existing app shell, import the UI assets from the module alias:

```tsx
import { ChatbotSupport } from "@smart-donate/chatbot/src/ui/ChatbotSupport";
import chatbotStyles from "@smart-donate/chatbot/src/ui/chatbot.css?url";
```

Add `chatbotStyles` to the shell's `links()` result and render
`<ChatbotSupport shop={shop} />`, where `shop` comes from the authenticated
shell loader.

The host's Vite `server.fs.allow` must also include the absolute path to the
chatbot checkout. For this sibling-checkout example, update its existing
`allow` list to include `resolve(process.cwd(), "../ai-chatbot")` (import
`resolve` from `node:path`); Smart Donate currently restricts filesystem access
to `app` and `node_modules`.

## Cron route

The cleanup adapter uses the host Prisma client, the rate-limit window
constant, and the host's shared `isCronAuthorized`/
`unauthorizedCronResponse` helpers resolved above. Keep those shared helpers
shared; do not replace or change authorization for other cron endpoints.

## Existing lifecycle handlers

Add these chatbot-only deletions to the existing host transactions:

```ts
await tx.chatConversation.deleteMany({ where: { shop } });
await tx.chatbotRateLimit.deleteMany({ where: { shop } });
```

The rate-limit events cascade-delete from `ChatbotRateLimit`; conversation
messages cascade-delete from `ChatConversation`. Preserve all existing
donation, session, and compliance cleanup operations in those handlers.
