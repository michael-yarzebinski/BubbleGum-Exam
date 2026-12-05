# Teams setup

The sideloaded Teams app only installs Briefly in your chat list. Message delivery needs a Bot Framework registration.

Set these environment variables:

- `MICROSOFT_APP_ID`
- `MICROSOFT_APP_PASSWORD`
- `MICROSOFT_APP_TENANT_ID` for a single-tenant bot
- `MICROSOFT_APP_TYPE` as `SingleTenant` or `MultiTenant`

A tenant id selects `SingleTenant` when `MICROSOFT_APP_TYPE` is unset.

Point the Azure Bot messaging endpoint at:

`https://<your-vercel-domain>/api/messages`

`/api/messages` rejects calls until the app id and password are set, and it rejects calls with no Authorization header. The first accepted Teams message stores the conversation. Later turns keep the last 12 messages in that chat. Scheduled messages created there are sent back to that conversation when `/api/dispatch` runs.
