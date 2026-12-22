# Support workspace

The web and Android support inboxes provide search, status and priority filters, and conversation priority controls.

High and Urgent changes notify eligible agents. Unanswered conversations receive a push after 15 minutes when the alert scheduler is configured.

## Deployment

1. Back up the database and deploy the backend with `npm run docker-start`, or run `npx prisma migrate deploy` before starting the server.
2. Configure `FCM_ENABLED=true`, a valid `FIREBASE_SERVICE_ACCOUNT_JSON`, the agent allowlist and a strong `CRON_SECRET`.
3. Schedule an authenticated GET to `/api/cron/support-alerts` every five minutes, sending `Authorization: Bearer <CRON_SECRET>`.
4. Install the updated Android staging APK and test priority changes and push delivery.

The earlier saved replies, private notes and customer history controls are disabled. The removal migration drops the retired saved-reply and private-note tables. Conversation read state remains in use.
