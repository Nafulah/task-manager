# Task Manager

A MERN task management application by Adelight Masibo (Nafulah).

- [Public website on Render](https://task-manager-nafulah.onrender.com/login)
- [Frontend on Vercel](https://task-manager-nafulah.vercel.app) (access depends on the project's deployment protection settings)
- [Frontend development notes](Frontend/README.md)

## Features

- Separate login and registration pages. Registration returns to login; login opens the dashboard.
- Create, edit and delete your own tasks.
- Set an optional deadline and a status: Pending, In Progress or Completed.
- Filter tasks by title or status; sort by newest, title, deadline or status. Tasks without deadlines sort last when sorting by deadline.
- Responsive green-themed interface with labeled controls, loading/error messages and keyboard focus support.
- Password hashing, protected API routes and database-backed login sessions with inactivity expiry.

Deadlines and filters are implemented. Tasks due by the end of the current day are highlighted when they are incomplete and within 24 hours. Optional Google Calendar sync and opt-in WhatsApp reminders are available when configured. Separate task categories and dark mode are not implemented.

## Stack and structure

The frontend uses React, Vite and CSS. The backend uses Node.js, Express, Mongoose, MongoDB, bcryptjs and JSON Web Tokens (JWTs). MongoDB Atlas can host the database.

```text
task-manager/
  Backend/
    models/          User, Task and Session schemas
    routes/          Authentication and task API handlers
    middleware/      Token and session verification
    config/db.js     Separate connection helper; server.js connects directly
    server.js        API entry point and built frontend serving
    session.test.js  Backend session and validation tests
  Frontend/
    src/
      components/    Login, Register and Dashboard
      App.jsx        Page selection, navigation and session lifecycle
      main.jsx       React entry point
      session.js     Shared API helper and browser session checks
      session.test.js
      index.css      Active global styles
    vite.config.js   Development API proxy
    README.md        Frontend development notes
  package.json       Root command shortcuts
  vercel.json        Frontend hosting and Render API rewrites
```

## Local setup

You need Node.js, npm and an accessible MongoDB database. The repository does not pin a Node version; use a version compatible with the installed Vite release.

```bash
git clone https://github.com/Nafulah/task-manager.git
cd task-manager
npm install
```

The root `postinstall` installs both backend and frontend dependencies.

Create `Backend/.env` with your private configuration:

| Variable | Purpose |
| --- | --- |
| `MONGO_URI` | Required MongoDB connection string. |
| `JWT_SECRET` | Required secret for signing and verifying JWTs. |
| `PORT` | Optional backend port; defaults to `5000`. |
| `NODE_ENV` | Set to `development` locally or `production` when deployed. Enables Secure OAuth cookies in production. |
| `APP_BASE_URL` | Public frontend URL for the Google OAuth return redirect (for example, your Render or Vercel URL). Required for Google Calendar connection. |
| `INTEGRATION_ENCRYPTION_KEY` | Base64 encoding of a randomly generated 32-byte key. Encrypts Google tokens and WhatsApp phone numbers at rest. Keep stable and secret; losing it means users must reconnect integrations. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth web client credentials. |
| `GOOGLE_REDIRECT_URI` | Exact callback URL on the frontend/API-proxy origin: `https://YOUR_APP/api/integrations/google/callback`. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | Twilio API credentials. Keep the auth token private. |
| `TWILIO_WHATSAPP_FROM` | WhatsApp-enabled Twilio sender, such as `whatsapp:+14155238886`. |
| `TWILIO_WHATSAPP_CONTENT_SID` | SID of an approved Twilio WhatsApp Content template with `{{1}}` for task title and `{{2}}` for due date. |

Do not commit `.env` or secret values. The frontend uses relative `/api` URLs and does not currently require frontend environment variables.

Start the backend from the project root in one terminal:

```bash
npm run dev:backend
```

Start the frontend from the project root in a second terminal:

```bash
npm run dev
```

Open the URL Vite prints. `Frontend/vite.config.js` forwards `/api` to `http://localhost:5000`. Update that proxy if you change the backend port. The backend command runs `node server.js`; restart it manually after backend edits.

If PowerShell blocks `npm.ps1`, use `npm.cmd` in place of `npm`.

## Commands and verification

Run these commands from the repository root:

| Command | Purpose |
| --- | --- |
| `npm test` | Run backend tests, then frontend tests if backend tests pass. |
| `npm run lint` | Run frontend ESLint checks. |
| `npm run build` | Generate `Frontend/dist`. |
| `npm start` | Start the backend, which also serves `Frontend/dist` when built. |
| `npm run preview` | Preview the Vite build locally; no API proxy is explicitly configured for preview. |

To run one test suite:

```bash
npm --prefix Backend test
npm --prefix Frontend test
```

Both suites use Node's built-in test runner. Backend tests exercise session expiry/renewal, logout, validation and ownership checks using mocked model methods and a local HTTP server. Frontend tests use mocked storage/fetch to check session restoration, timeouts and request errors. They do not validate a real database or the complete browser flow.

Before release, manually check registration, login, task creation/editing/deletion, deadlines, filters, sorting, logout and inactivity expiry. Check direct visits and refreshes at `/login`, `/register` and `/dashboard`, plus keyboard and narrow-screen behavior.

For a local check of the built frontend and API together, run `npm run build`, then `npm start`, and visit the backend URL (normally `http://localhost:5000`).

## Authentication and data flow

1. Registration validates the submitted fields and stores a bcrypt password hash. It does not sign the user in.
2. Login creates a MongoDB `Session` record and a JWT containing the user and session IDs. The JWT has a one-hour lifetime.
3. The browser stores the token, display name, email and last activity time in `localStorage`. The shared API helper sends the token in `x-auth-token`.
4. Protected routes verify both the JWT and an unexpired database session. Browser interaction refreshes an active session through `/api/auth/activity`; ordinary task reads do not renew it.
5. Two minutes of inactivity ends the session. MongoDB's TTL index eventually removes expired session records, but middleware checks expiry immediately without waiting for cleanup. Logout clears browser state and requests server-side session deletion.

The frontend checks stored activity on reload and revalidates the profile with the backend. Browser storage alone does not grant API access. A JWT can still expire after one hour even with activity; there is no token refresh endpoint.

All task routes are protected and scope reads/updates/deletes to the authenticated owner. Tasks are stored in MongoDB; filtering and sorting happen in the browser. The dashboard uses `status`; the model's separate `completed` boolean is not synchronized by the dashboard. Review that distinction before adding reporting or migrations.

Implementation: `Frontend/src/session.js`, `Frontend/src/App.jsx`, `Backend/routes/authRoutes.js`, `Backend/middleware/auth.js`, `Backend/routes/taskRoutes.js` and `Backend/models/`.

## Hosting

### Render serves the frontend and API

Configure a Render web service linked to this repository:

- Root directory: `Backend`
- Build command:

  ```bash
  npm install && cd ../Frontend && npm install && npm run build
  ```

- Start command:

  ```bash
  npm start
  ```

- Configure `MONGO_URI`, `JWT_SECRET` and `NODE_ENV=production` privately in Render. The server also respects the platform's `PORT`.

`Backend/server.js` serves `Frontend/dist` and returns `index.html` for client-side page navigation. The same origin handles `/api`. Configure automatic deployment for the intended Git branch in Render; that setting lives in the hosting account rather than this repository.

### Vercel serves the frontend with the API on Render

Import the repository at its root. `vercel.json` defines:

| Setting | Value |
| --- | --- |
| Install command | `npm --prefix Frontend ci` |
| Build command | `npm --prefix Frontend run build` |
| Output directory | `Frontend/dist` |
| API forwarding | `/api/:path*` to `https://task-manager-nafulah.onrender.com/api/:path*` |
| Client-side navigation | Non-API paths rewrite to `/index.html`. |
| API caching | `Cache-Control: private, no-store` |

The backend and its secrets remain on Render; Vercel does not run the Express backend in this arrangement. Keep the frontend lockfile synchronized for `npm ci`, and update the API destination when changing backend hosts. Configure deployment protection to match the intended audience; a successful Vercel deployment can still require Vercel sign-in.

### Configure calendar sync and WhatsApp reminders

Set integration variables on the **backend** (Render for the hosted app, or `Backend/.env` locally). Generate one stable encryption key and store it as a secret:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Set the result as `INTEGRATION_ENCRYPTION_KEY`. Do not rotate or lose it without first disconnecting integrations; encrypted refresh tokens and phone numbers cannot be recovered without the key.

For Google Calendar, create a Google Cloud OAuth client of type **Web application**, configure the OAuth consent screen, and enable the Google Calendar API, add test users while the consent screen is in testing, and add `https://YOUR_APP/api/integrations/google/callback` as an authorized redirect URI. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (the same exact URI), and `APP_BASE_URL` (the frontend's public URL). The `calendar.events` scope grants event access; this app uses it only for its own task events in the primary calendar. Sync is one-way from tasks to Calendar; edits made in Google are not imported. Users connect from Dashboard → Integrations. Tasks with deadlines become all-day events; title, description and status changes update the event, deadline removal removes it, and task deletion removes it. New and existing dated tasks sync after an account is connected. Disconnecting revokes the refresh token where possible and removes the app's events.

For WhatsApp, create/configure a Twilio WhatsApp sender and an approved WhatsApp Content template, for example `Task reminder: {{1}} is due on {{2}}.` Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`, and the template's `TWILIO_WHATSAPP_CONTENT_SID`. Users must check the opt-in box, provide an international E.164 number (for example `+254712345678`), and save. Unchecking and saving opts out. The backend worker checks on startup and hourly and sends at most one template reminder per incomplete task on its UTC due date. Date-only deadlines are interpreted as due by the end of that UTC date. A permanent atomic database claim per task and deadline date prevents multiple server instances from sending the same reminder, including after changing a deadline away and back; a failed or interrupted send is not automatically retried, to avoid duplicate delivery.

OAuth uses a ten-minute signed state, a single-use database nonce and an HttpOnly SameSite=Lax browser cookie. The callback must use the **same origin** as the connect request: for Vercel use its `/api` forwarding URL; locally use `http://localhost:5173/api/integrations/google/callback`. Register that exact URI with Google. Use HTTPS and `NODE_ENV=production` on hosted deployments. Do not cache integration endpoints or log callback query strings. Google tokens and WhatsApp numbers use authenticated AES-256-GCM encryption.

Use **Sync now** to retry calendar writes and see partial failures. Automatic writes are best effort: provider outages can leave stale events, including after deletion/disconnection; manually remove those in Google if necessary. Disconnect attempts event cleanup and token revocation before discarding local credentials. Reconnecting a different Google account requires disconnecting the previous account first.

The reminder worker requires an always-running backend and MongoDB; sleeping hosting plans cannot guarantee timely reminders. It deliberately provides at-most-once send attempts per task/date, not guaranteed delivery. Failed or interrupted attempts may lose a reminder; do not clear stored claims without reconciling provider delivery. Opt-out and completion are checked immediately before sending, but cannot recall a message already submitted. For Twilio Sandbox testing, recipients must join the sandbox; production needs an approved sender and template. No external messages are sent unless a user explicitly saves consent. Existing legacy reminder claims remain honored.

Provider setup references: [Google web-server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server) and [Twilio WhatsApp templates](https://www.twilio.com/docs/whatsapp/tutorial/send-whatsapp-notification-messages-templates).

Keep all OAuth and Twilio credentials on the backend. Do not add these secrets to Vercel frontend environment variables or commit `Backend/.env`.

## Maintenance

- Keep form validation and backend validation aligned; retain server-side ownership checks.
- Coordinate changes to the frontend inactivity constant and backend session timings, including their tests.
- Active styling is in `Frontend/src/index.css` and dashboard inline styles. `Frontend/src/App.css` is unused starter styling in the current import chain.
- No database migration, backup or seed workflow is defined here; plan those separately before changing stored data.

Copyright 2026 Adelight Masibo. All rights reserved.
