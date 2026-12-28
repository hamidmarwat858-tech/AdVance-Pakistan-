# EdVance Pakistan — Production Configuration Checklist

Before deploying EdVance Pakistan (`NODE_ENV=production`), configure the following environment variables in your hosting secret manager (never commit real secrets to Git).

> **Important:** In production mode, EdVance Pakistan **fails safely** if required infrastructure (`MONGODB_URI` or `REDIS_URL`) is missing instead of silently falling back to SQLite or an in-process timer.

---

## 1. Core Security & Server
- [ ] `NODE_ENV=production`
- [ ] `SESSION_SECRET=` (generate with `openssl rand -hex 32`)
- [ ] `DEVELOPER_ADMIN_EMAIL=` (initial Super Admin email)
- [ ] `DEVELOPER_ADMIN_PASSWORD=` (strong password, min. 12 chars)
- [ ] HTTPS enabled with reverse proxy forwarding `X-Forwarded-Proto` and `X-Forwarded-Host`

## 2. MongoDB (Required in Production)
- [ ] `MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/edvance?retryWrites=true&w=majority`
- [ ] Replica Set enabled (Atlas / managed replica set) so atomic multi-collection class rename transactions run inside MongoDB sessions.
- [ ] Confirm unique indexes built automatically on boot:
  - `schools`: `{ id }`, `{ schoolCode }`, `{ slug }`
  - `school_users`: `{ schoolId, email }`, partial unique `{ schoolId, username }` (when non-empty)
  - `students`: `{ schoolId, rollNumber }`, `{ schoolId, classId, sectionId }`
  - `attendance`: `{ schoolId, studentId, date }`
  - `invoices`: partial unique `{ schoolId, month }` (where `status != 'voided'`)
- [ ] Verify `/api/system/status` reports `database.activeBackend === "mongodb"`.
- [ ] *Do NOT set `ALLOW_SQLITE_FALLBACK=true` in multi-instance production.*

## 3. Redis & BullMQ Background Queue (Required in Production)
- [ ] `REDIS_URL=redis://<host>:<port>` (or `rediss://` TLS for managed Redis)
- [ ] Verify `/api/system/status` reports `queue.mode === "bullmq"` and `queue.connected === true`.
- [ ] Confirm repeatable schedulers registered: `cleanup-sessions`, `overdue-check`, `catchup-billing`, `orphan-media-cleanup`.
- [ ] *Do NOT set `ALLOW_LOCAL_TIMER_FALLBACK=true` in multi-instance production.*

## 4. Object Storage — AWS S3 or Cloudflare R2 (Recommended / Required for Private CNIC & Agreements)
- [ ] `REQUIRE_CLOUD_STORAGE=true`
- [ ] `S3_BUCKET=`
- [ ] `S3_REGION=` (use `auto` for Cloudflare R2)
- [ ] `S3_ENDPOINT=` (e.g., `https://<accountid>.r2.cloudflarestorage.com`)
- [ ] `S3_ACCESS_KEY_ID=`
- [ ] `S3_SECRET_ACCESS_KEY=`
- [ ] `S3_PRIVATE_PREFIX=private/`
- [ ] `S3_FORCE_PATH_STYLE=true` (if required by provider)
- [ ] Keep bucket private; private CNICs and signed agreements are served only via short-lived signed URLs.

## 5. SMTP or Transactional Email API
Configure **either** SMTP or HTTP Email API:
- [ ] SMTP:
  - `SMTP_HOST=`
  - `SMTP_PORT=587`
  - `SMTP_USER=`
  - `SMTP_PASS=`
  - `SMTP_FROM=noreply@yourdomain.pk`
- [ ] Or HTTP Email API:
  - `EMAIL_HTTP_API_URL=`
  - `EMAIL_HTTP_API_KEY=`
- [ ] End-to-end test: trigger **Forgot Password** with both username and email and verify delivery of the single-use 30-minute reset token.

## 6. WhatsApp Business API Provider
- [ ] `WHATSAPP_API_URL=`
- [ ] `WHATSAPP_API_TOKEN=`
- [ ] End-to-end test: send a subscription reminder from Developer Dashboard and confirm `reminder_logs` records provider delivery ID (not `queued_missing_provider`).

## 7. SMS Gateway Provider
- [ ] `SMS_API_URL=`
- [ ] `SMS_API_KEY=`
- [ ] End-to-end test: send an SMS reminder and confirm real gateway acceptance.

## 8. Payment Gateway & Verified Webhooks
- [ ] `PAYMENT_GATEWAY_PROVIDER=` (e.g., `jazzcash`, `easypaisa`, `payfast`, `stripe`)
- [ ] `PAYMENT_GATEWAY_SECRET=`
- [ ] `PAYMENT_WEBHOOK_SECRET=`
- [ ] Configure provider webhook endpoint to POST signed callbacks over HTTPS.
- [ ] End-to-end test: run a sandbox payment and verify signature validation, idempotent ledger update, and invoice settlement.

## 9. Post-Deployment Verification
- [ ] Verify `/api/system/status` shows zero unconfigured required integrations.
- [ ] Confirm automated MongoDB backups + point-in-time recovery are enabled.
- [ ] Confirm orphan-media cleanup job runs cleanly without deleting active assets.
- [ ] Test two isolated schools (School + College) to confirm zero cross-tenant leakage.
