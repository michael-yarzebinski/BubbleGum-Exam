# Briefly

Briefly is a chatbot that answers questions about one uploaded spreadsheet and sends a message at a time you choose. The same bot runs on the website and in a Microsoft Teams one-to-one chat.

Production: https://bubble-gum-exam.vercel.app/

## What it does

- Upload a `.csv` or `.xlsx` file. The site keeps that workbook and shows a short preview.
- Ask questions in the chat. The model looks up the sheet through a tool, then answers with the sheet name and data row numbers.
- Schedule a reminder from the side panel or by asking in chat. Times are Eastern (`America/New_York`).
- A reminder created on the website is delivered in the website chat. A reminder created in the Teams chat is delivered back to that Teams conversation.

Uploads are limited to 2 MB, 8 sheets, 2,000 rows, and 40 columns. Row 1 is the first data row under the header.

## Design

One agent serves both channels. The website and Teams each call the same instructions and tools. The channel is passed in so a scheduled message is stored for the place the user is talking.

The spreadsheet and the reminders are separate records. A reminder is text plus a time. It does not belong to a row in the file. The sidebar lists both so you can see what is loaded and what is waiting.

The sheet is not pasted into the prompt. The model gets the file name, sheet names, and columns, then calls `query_sheet` to filter, sort, or aggregate. The tool returns the matching row numbers so the answer can cite them.

Storage depends on where the app is running. With no `DATABASE_URL`, it uses a local SQLite file at `data/briefly.sqlite`. On Vercel that file cannot persist, so production uses Neon through `DATABASE_URL`.

Nothing on the server watches the clock by itself. While the website is open, the page calls `POST /api/dispatch` on load and every 15 seconds, and that is what actually delivers a reminder on time.

I also added a Vercel cron job that calls the same route. It is not very helpful unless the app is open. On Vercel's Hobby plan the schedule can run only every 15 minutes, and it can start late inside that window, so a reminder can sit for a long time after the time you asked for. The open page already checks every 15 seconds, which is the path that matters for the website. The same job could be configured to send a text message when a reminder is due, which would make a background schedule useful even when Briefly is closed.

Teams traffic comes through the Bot Framework, not Microsoft Graph. Teams posts activities to `/api/messages`. The first accepted message stores the conversation, and later turns keep the last 12 messages. Proactive reminders use that stored conversation.

The model is `openai/gpt-4.1-mini`, routed through the Vercel AI Gateway when `AI_GATEWAY_API_KEY` is set.

## Run it locally

Requires Node 22.

```bash
npm install
npm run dev
```

Open http://localhost:3000.

Create a `.env` file in the project root. The AI Gateway key is required for chat:

```bash
AI_GATEWAY_API_KEY=
```

Leave `DATABASE_URL` unset to use SQLite. Set it to a Neon connection string to use the hosted database instead.

Teams chat also needs the bot registration values:

```bash
MICROSOFT_APP_ID=
MICROSOFT_APP_PASSWORD=
MICROSOFT_APP_TENANT_ID=
MICROSOFT_APP_TYPE=SingleTenant
```

`/api/messages` returns 503 until the app id and password are set, and 401 when the caller sends no authorization header.

The 15-minute Vercel schedule sends `Authorization: Bearer $CRON_SECRET`. Set `CRON_SECRET` on the Vercel project (at least 16 characters) before that schedule can deliver reminders. The open website does not need the secret.

## Teams

Register the bot in the Teams Developer Portal, set the messaging endpoint to `https://<your-domain>/api/messages`, and install the Teams app with the Personal scope. Sideloading steps and the app package fields are in [TEAMS_SETUP.md](TEAMS_SETUP.md).

## Scripts

```bash
npm run dev
npm run build
npm run start
npm run lint
```
