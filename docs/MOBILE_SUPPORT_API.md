# Smart Donate mobile support API

Use the HTTPS origin of the Smart Donate server. Send UTF-8 JSON. Dates are UTC ISO 8601 strings. All mobile routes return `Cache-Control: no-store`. The maximum mobile request body size is 16,000 bytes.

## Mobile authentication and devices

Use the public/native OIDC client for authorization code with PKCE S256, scopes `openid email profile`, and a fresh nonce. The web client's secret belongs on the server.

| Method / path | Authentication | JSON request | Success |
| --- | --- | --- | --- |
| `POST /api/support/mobile/auth/exchange` | Signed ID token in body | `{ "idToken": "...", "nonce": "...", "deviceName": "Optional" }` | `200` session |
| `POST /api/support/mobile/auth/refresh` | Refresh token in body | `{ "refreshToken": "..." }` | `200` replacement session |
| `POST /api/support/mobile/auth/logout` | Mobile bearer | `{}` or `{ "fcmToken": "..." }` | `204` |
| `PUT /api/support/mobile/devices` | Mobile bearer | `{ "fcmToken": "...", "appVersion": "Optional", "deviceName": "Optional" }` | `204` |
| `DELETE /api/support/mobile/devices` | Mobile bearer | `{ "fcmToken": "..." }` | `204` |

Mobile bearer uses `Authorization: Bearer <accessToken>`. Web cookies grant no access to the mobile routes. Exchange validates the signature, issuer, Android audience, expiry, age, nonce, and verified allowlisted email. The signed issuer/subject/nonce can be redeemed once. Maximum field lengths for ID token, nonce, device name, and app version are 12,000, 256, 191, and 32. FCM tokens contain 1–512 printable non-space ASCII characters and are case-sensitive.

```json
{
  "accessToken": "opaque-token",
  "accessTokenExpiresAt": "2026-12-18T09:15:00.000Z",
  "refreshToken": "opaque-token",
  "refreshTokenExpiresAt": "2027-01-17T09:00:00.000Z",
  "agent": { "id": "uuid", "name": "Agent Name", "email": "agent@example.test" }
}
```

Serialize refresh requests and replace the refresh token after each success. Reuse of a used or revoked refresh token deletes that login family's access sessions and device registrations and revokes its refresh tokens. Refresh checks the current allowlist. Logout revokes the bearer session's family and removes its devices even when no FCM token is supplied. Registration of an existing FCM token moves it to the current login. A prior login cannot remove the moved device.

A refused exchange also returns `code` and `reference`. The same reference is written to the server log. An unapproved account also returns its own `email`.

| Status | `code` | Meaning |
| --- | --- | --- |
| `401` | `token_rejected` | The ID token could not be verified |
| `401` | `already_used` | This sign-in was already exchanged |
| `403` | `email_not_verified` | The provider has not verified the email |
| `403` | `account_not_approved` | The email is not in `SUPPORT_AGENT_EMAILS` |
| `503` | `not_configured` | The server has no issuer or Android client ID |

An approved email is one agent, whichever sign-in method it uses.

Errors use `{ "error": "..." }`. Invalid input returns `400`, authentication failures return `401`, unsupported methods return `405` with `Allow`, and oversized bodies return `413`. Exchange and refresh permit 30 calls per IP per minute per server instance and return `429` with `Retry-After` in seconds. The ingress must supply trustworthy client IP headers for the shared rate limiter.

## Existing inbox and live feeds

Use the mobile bearer for these paths.

| Method / path | Request JSON | Success |
| --- | --- | --- |
| `GET /api/support/conversations` | None | `{ projects, conversations: InboxItem[], agents: Agent[] }`. Filter with `?project=<id>` |
| `POST /api/support/conversations` | `{ action, conversationId, agentId?, status? }` | `{ status, assignedAgentId }` |
| `GET /api/support/conversations/{id}?before=<cursor>` | None | `{ conversation: Conversation }` |
| `POST /api/support/conversations/{id}` | `{ message }` | `{ message: ChatMessage }` |
| `GET /api/support/events` | None | SSE data `{"conversationIds":["uuid"]}`, comment `: keepalive` every 15 seconds |

```ts
type Status = "WAITING_FOR_AGENT" | "ACTIVE_HUMAN_SUPPORT" | "CLOSED";
type Agent = { id: string; name: string; email: string };
type Project = { id: string; name: string; color: string }; // `projects` items also have `waiting: number`
type Preview = { role: string; text: string; createdAt: string };
type ChatMessage = Preview & { id: string; senderName: string | null };
type InboxItem = {
  id: string; shop: string; project: Project; status: Status; assignedAgent: Agent | null;
  updatedAt: string; lastMessage: Preview | null; unread: boolean;
};
type Conversation = {
  id: string; shop: string; project: Project; priority: string; status: Status; assignedAgent: Pick<Agent, "id" | "name"> | null;
  hasMore: boolean; nextCursor: string | null; messages: ChatMessage[];
};
```

Use `action: "join"` to join, `action: "status"` with a status to change it, and `action: "assign"` to assign. Omitting `agentId` on assignment assigns to yourself. A null assignee clears the assignment. The returned `assignedAgentId` is a string or null. Replies are trimmed and limited to 1–1000 characters. Opening a conversation marks it read. Pages are oldest first. Omit `before` for the newest messages and use `nextCursor` unchanged for older pages. An unavailable conversation returns `404`. Lost assignment and concurrent changes can return `409`.

## Push contract

The channel is `support_messages`. Every notification has the project name as its title, body “New support message”, and data containing only `type: "support_message"`, `conversationId`, and `kind` (`new_request`, `customer_message`, or `assigned`). The app reads conversation details over the API after sign-in. New requests go to all approved agents with devices. Follow-ups go to the assignee or all approved agents when unassigned. Assignment alerts go to the new assignee when another agent made the change. Throttling is best effort, per conversation and agent, for 30 seconds. The displayed Android notification tag is the conversation ID.
