# SkillSwap Campus: backend

A zero-dependency Node.js (18+) server. It serves the frontend from `public/` and the JSON API under `/api`.

## Run locally

```bash
cd skillswap-backend
mkdir -p public && cp ../skillswap-campus/index.html public/
npm start          # http://localhost:3000
```

## API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | /api/auth/register | no | `{email,password,name,college,bio,teach[],learn[]}` → `{token,user}` |
| POST | /api/auth/login | no | `{email,password}` → `{token,user}` |
| POST | /api/auth/logout | yes | End the session |
| GET | /api/me | yes | Your profile and rating |
| PUT | /api/me | yes | Update name, college, bio, teach[], learn[] |
| GET | /api/users | yes | Other students, ranked by match score |
| GET | /api/users/:id/ratings | yes | A student's average rating and reviews |
| GET | /api/messages?with=ID | yes | Chat history with one student |
| POST | /api/messages | yes | `{to,text,kind:"text"|"session"}` |
| POST | /api/ratings | yes | `{to,stars:1-5}`. Only allowed after you have chatted with that student |

Send the token as `Authorization: Bearer <token>`.

## Matching logic

For each student, `give` is the skills you can teach that they want, and `get` is the skills they can teach that you want. A **perfect swap** (score 100 + counts) requires both directions. A one-way match scores by count only.

## Deploy for free (Render)

1. Create a GitHub repo containing `skillswap-backend/` (with `public/index.html` copied in).
2. On render.com, create a **New → Web Service** from the repo. Render reads `render.yaml`, or set Build `npm install` (no deps, so this is a no-op) and Start `npm start`. Choose the **Free** plan.
3. Open the URL Render gives you. The API and frontend share one origin, so no CORS setup is needed.

## Important limits of free hosting

- **Data is not durable.** `data.json` lives on the instance's disk. Free instances sleep after idle time and the disk resets on redeploy, so accounts and chats can disappear. For real use, move storage to a free managed Postgres (Neon or Supabase). Only the `persist()` / `db` section of `server.js` needs to change.
- **Cold starts.** The first request after sleeping can take 30 to 60 seconds.
- Free-tier terms change. Check the current limits on the host's pricing page.

## Security notes before going public

- Passwords are hashed with scrypt. Tokens are random 256-bit values stored server-side.
- Add rate limiting on `/api/auth/*` (e.g. via a reverse proxy) before opening registration to the public.
- Serve over HTTPS (Render provides this automatically).