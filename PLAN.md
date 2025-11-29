# Project Plan: skripsi frontend + backend

## Overview
- Frontend: Next.js app at skripsi-abdul.
- Backend: Express + Prisma + PostgreSQL at skripsi-backend.
- Goal: replace mock/local Next API routes with real backend + Postgres.

## 1) Setup & Config
- Ensure Postgres running and set DATABASE_URL in skripsi-backend/.env.
- Add JWT_SECRET (strong random) to skripsi-backend/.env.
- Install backend deps: npm install (backend). Install Prisma client: npm install @prisma/client.

## 2) Data Model (Prisma)
- Define models: User, Project, Attachment.
  - User: id(uuid), email(unique), passwordHash, role, createdAt.
  - Project: id(string e.g., PRJ-1024), name, owner, status(enum ON_PROGRESS|COMPLETED), defectType(enum KOLUM|BALOK|PLAT), floor(int), zone, asDetail, progress(int), createdAt, updatedAt, timerHours(int?), photoBeforeUrl, photoAfterUrl.
  - Attachment: id, projectId (fk), url, type(enum BEFORE|AFTER), withTimestamp(bool), tsFormat, tsPosition, atISO.
- Run: npx prisma migrate dev --name init && npx prisma generate.
- Optional: seed an admin user.

## 3) Backend API (Express)
- Middleware: cors({ origin: http://localhost:3000, credentials: true }), express.json().
- Auth: POST /auth/login (verify user, issue JWT), POST /auth/logout (clear token/refresh), protect routes with JWT middleware.
- Projects: GET /projects (list with filters), POST /projects (create), PUT /projects/:id (update status/fields), optional DELETE.
- Attachments: POST /attachments (projectId, type before/after, url + metadata) and update project photoBeforeUrl/photoAfterUrl.
- Upload: POST /upload (data URL or multipart) -> save to public/uploads or object storage; return { url }.
- Error handling: validation (zod/express-validator), centralized error middleware.
- Start: PORT from env or 3001.

## 4) Frontend Wiring (Next.js)
- Add env: NEXT_PUBLIC_API_URL=http://localhost:3001.
- Replace Next API routes with backend:
  - /api/reports -> backend GET/POST/PUT /projects.
  - /api/upload -> backend POST /upload.
  - /api/attach -> backend POST /attachments.
  - /api/login/logout -> backend /auth endpoints; store JWT and set Authorization header on fetches.
- Remove local JSON/file persistence; optionally keep localStorage cache.
- Handle auth state from backend responses instead of demo cookie.

## 5) Testing
- Backend: run npm start (backend) after migrations; hit /health and auth/projects routes.
- Frontend: npm run dev (frontend) and exercise login, create/update project, upload image, attach before/after, mark completed.
- Verify DB rows change; check uploaded file URLs resolve.

## 6) Deployment Notes
- Set production DATABASE_URL, JWT_SECRET, CORS origins, and upload storage (S3 or server path).
- Run migrations on deploy; ensure HTTPS; set frontend API URL accordingly.
