# Support workspace

The web inbox and Android staging app share the support workspace API.

- Search by Shopify store domain or customer message. Status and priority filters are available.
- Customer details show the store and up to 20 accessible prior support conversations. The system currently identifies customers by store; it does not collect a separate customer profile.
- Saved replies belong to the agent who created them.
- Internal notes are stored separately from customer messages and are available only through authenticated agent endpoints.
- Priorities are Urgent, High, Normal and Low. Changing an open conversation to High or Urgent sends a push to its assigned agent, or to eligible agents if unassigned.

## Deployment

1. Back up the database. Deploy the backend with `npm run docker-start` or run `npx prisma migrate deploy` against the intended database before starting the new server. The migration adds the priority column and private workspace tables.
2. Set `FCM_ENABLED=true`, a valid `FIREBASE_SERVICE_ACCOUNT_JSON`, the existing agent allowlist, and a strong `CRON_SECRET` in the server environment.
3. Schedule an authenticated GET to `/api/cron/support-alerts` every five minutes using your scheduler. Send `Authorization: Bearer <CRON_SECRET>`. The endpoint sends one push per unanswered customer turn after 15 minutes. It retries when delivery fails. No scheduler is created by the application.
4. Install the updated Android staging APK and sign in. Check a test conversation, private notes, saved replies, priority changes and push delivery. Verify the customer cannot see private notes.

Use staging first. Existing conversations default to Normal. Customer history follows the existing retention policy. The current inbox limits results to 100; search and status filters are applied on the server before that limit.
