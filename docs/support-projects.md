# Several Shopify apps in one support inbox

Every conversation belongs to a project. A project is one of your Shopify apps, with a name and a color. The web inbox and the Android app show both, and agents can filter by project. Alerts use the project's name as their title. All approved agents see all projects.

Smart Donate is built in, and older conversations belong to it.

## Add another app

1. Run `npm run support:project -- "Review Rocket" "#1F6FEB"`. It prints an entry and a secret key.
2. Add the entry to `SUPPORT_PROJECTS` on the support server, then restart it. The value is a JSON list:

   ```json
   [{ "id": "review-rocket", "name": "Review Rocket", "color": "#1F6FEB", "keyHash": "..." }]
   ```

3. Save the key in the other app's **server** settings. Never put it in browser or theme code.

To replace a key, run the command again and swap the `keyHash`. Keep the `id` the same, because conversations are stored under it. To change Smart Donate's name or color, add an entry with the id `smart-donate`.

## Calls the other app makes

All calls go from the other app's server with `Authorization: Bearer spk_...`. The app must check for itself which store the merchant belongs to, and send that store as `shop`. A key only reaches its own project's conversations.

| Call | Request | Result |
| --- | --- | --- |
| `POST /api/support/connect/conversations` | `{ "shop": "store.myshopify.com", "message": "..." }` | `201` with `conversationId`. Starts a conversation and alerts the agents. |
| Same | Add `"conversationId"` | `200`. Adds a message. `409` means it is closed or expired, so start a new one. |
| `GET /api/support/connect/conversations/{id}?shop=...` | None | Status, agent name and the newest 50 messages, oldest first. Pass `nextCursor` as `before` for older ones. |
| `DELETE /api/support/connect/conversations` | `{ "shop": "..." }` | Deletes that store's conversations. Call it from the app's uninstall and `shop/redact` webhooks. |

Messages can have up to 1000 characters. Conversations are deleted 30 days after the merchant's last message. Check for replies every few seconds while the chat is open. The limit is 600 calls a minute for each project and server address.

Suggested replies come from the Smart Donate help library, so they are only offered in Smart Donate conversations.
