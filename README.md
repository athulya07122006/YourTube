# YourTube - Full-Stack YouTube Clone with Subscriptions, Razorpay & Moderation

A production-minded, YouTube-like video-sharing platform with:
- **Subscriptions & Tiers with Razorpay (Test Mode)**: Free, Bronze (₹10/mo), Silver (₹50/mo), and Gold (₹100/mo) with server-authoritative price enforcement.
- **GST-Compliant Tax Invoices & Email Delivery**: Sequential atomic numbering (`YT-INV-YYYYMMDD-0001`), on-the-fly PDF generation with PDFKit, and automatic email delivery with Ethereal/SMTP fallback.
- **Controlled Video Downloads**: Server-tracked download limits (1/day Free, 5/day Bronze, 10/day Silver, 25/day Gold) with signed one-time download tokens and Range header streaming.
- **Premium Video Watch Limits**: Server-side heartbeat accounting (`WatchTime` collection) enforcing preview limits (5 mins Free, 7 mins Bronze, 10 mins Silver, Unlimited Gold).
- **Ad-Free Streaming**: Automatic ad banner suppression for Silver and Gold subscribers.
- **Multilingual Comment System & Intelligent Moderation**: Real-time translation supporting Malayalam, Hindi, Tamil, Telugu, and English with multi-tier abusive/spam content filtering.
- **Firebase Auth & MongoDB Atlas**: Secure token verification via Firebase Admin SDK with MongoDB Atlas persistence.

---

## 1. Project Architecture

```
you_tube_new_project/
└── you_tube2.0-main/
    ├── yourtube/               # Frontend: Next.js (Pages Router), React 19, Tailwind CSS, shadcn/ui
    │   ├── src/
    │   │   ├── components/     # UI Components (Header, Sidebar, VideoPlayer, AdBanner, etc.)
    │   │   ├── pages/
    │   │   │   ├── index.tsx         # Home feed with CategoryTabs, AdBanner & VideoGrid
    │   │   │   ├── premium/          # Plan selection, Razorpay Checkout & comparisons
    │   │   │   ├── billing/          # Active subscription card & PDF invoice history
    │   │   │   ├── downloads/        # User downloaded videos list & offline player
    │   │   │   └── watch/[id]/       # Watch page with Heartbeat tracking & AdBanner
    │   │   └── lib/                  # AuthContext, axiosInstance, videoUrl helpers
    │   └── package.json
    │
    └── server/                 # Backend: Node.js (ES Modules), Express 5, MongoDB Atlas, Mongoose 8
        ├── config/             # DB connection, plans catalog, Razorpay & Firebase config
        ├── controllers/        # Payment, video, auth, comment, and download controllers
        ├── middleware/         # Firebase verifyAuth & optionalAuth middleware
        ├── Modals/             # Mongoose Models (Auth, Video, Payment, InvoiceCounter, WatchTime, etc.)
        ├── routes/             # Express routes for payment, subscription, video, etc.
        ├── services/           # PDFKit invoice generator, Nodemailer service, moderation
        ├── test/               # Integration test suites (MMS in-memory MongoDB)
        └── index.js            # Main Express server entrypoint with raw body webhook mounting
```

---

## 2. Subscription Plans & Feature Matrix

The single source of truth is maintained in `server/config/plans.js` and exposed publicly via `GET /plans`:

| Tier | Price (INR) | Duration | Daily Downloads | Premium Watch Limit | Ad-Free | Tax Invoice | Rank |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Free** | ₹0 | Forever | 1 video / day | 5 minutes / video | ❌ No | — | 0 |
| **Bronze** | ₹10 (1000 paise) | 30 days | 5 videos / day | 7 minutes / video | ❌ No | ✅ PDF + Email | 1 |
| **Silver** | ₹50 (5000 paise) | 30 days | 10 videos / day | 10 minutes / video | ✅ **Ad-Free** | ✅ PDF + Email | 2 |
| **Gold** | ₹100 (10000 paise) | 30 days | 25 videos / day | 🌟 **Unlimited** | ✅ **Ad-Free** | ✅ PDF + Email | 3 |

---

## 3. Razorpay Test Mode Setup & Verification

### 3.1 Backend Configuration (`server/.env`)
Add your Razorpay Test Mode keys to `server/.env`:
```env
# Razorpay Test Mode Credentials
RAZORPAY_KEY_ID=rzp_test_YourKeyIdHere
RAZORPAY_KEY_SECRET=YourKeySecretHere
RAZORPAY_WEBHOOK_SECRET=YourWebhookSecretHere

# Email Delivery (Optional - falls back to Ethereal mock email if omitted)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your_email@gmail.com
SMTP_PASS=your_gmail_app_password
MAIL_FROM="YourTube Billing <billing@yourtube.com>"
```

> **Note on Gmail SMTP**: If using Gmail, generate an **App Password** under your Google Account Security settings (2-Step Verification must be enabled). Do not use your regular account password.
> If SMTP credentials are not configured, the system automatically creates an **Ethereal Email** test account on startup and logs a one-click message preview link to the terminal.

### 3.2 Testing Payments in the UI
1. Start the backend (`cd server && npm start`) and frontend (`cd yourtube && npm run dev`).
2. Log in with Google in YourTube.
3. Navigate to **Premium Plans** (`/premium`) from the sidebar or user avatar dropdown.
4. Select **Bronze**, **Silver**, or **Gold**.
5. When the Razorpay Checkout modal appears, use standard Razorpay Test Mode details:
   - **Test Card**: `4111 1111 1111 1111`, any future expiry date (e.g., `12/28`), any 3-digit CVV (`123`), and any OTP (`1234` or `123456`).
   - **Test UPI**: `success@razorpay` (always succeeds) or your test VPA.
   - **Netbanking**: Select any bank and click "Success".
6. Upon payment completion:
   - Payment signature is verified on the backend via HMAC-SHA256 (`crypto.timingSafeEqual`).
   - User plan is upgraded and valid for 30 days.
   - Sequential tax invoice (`YT-INV-YYYYMMDD-0001`) is generated and saved.
   - Invoice PDF is emailed with attachment.
   - User is redirected to `/billing` where they can download the invoice PDF directly or resend the email.

### 3.3 Setting up Webhooks with ngrok (Optional local testing)
Razorpay requires a publicly accessible HTTPS URL to deliver webhooks.
1. Start an ngrok tunnel to your backend port:
   ```bash
   ngrok http 5000
   ```
2. In the Razorpay Dashboard under **Settings > Webhooks**:
   - Webhook URL: `https://<your-ngrok-subdomain>.ngrok-free.app/payment/webhook`
   - Secret: Set identical to `RAZORPAY_WEBHOOK_SECRET` in `server/.env`.
   - Active Events:
     - `payment.captured`
     - `order.paid`
3. The server mounts `/payment/webhook` with `express.raw({ type: "application/json" })` **before** the global JSON parser to ensure bit-for-bit HMAC verification.

---

## 4. Watch Time & Heartbeat Security Controls

- **Premium Videos**: Videos can be flagged with `isPremium: true` during creator upload.
- **Heartbeat Endpoint**: The player calls `POST /video/:id/watch-heartbeat` every 10 seconds of active playback.
- **Server-Side Enforcement**: Accumulated watch time is recorded in MongoDB (`WatchTime` collection). Client-side overrides are ineffective because the backend returns `allowed: false` once `watchedSeconds > limitSeconds`.
- **Playback Lock**: When `allowed: false` is returned, the player pauses immediately and displays a modal overlay with direct links to upgrade to Silver (10 mins) or Gold (Unlimited).

---

## 5. Automated Integration Test Suite

All tests run in isolated in-memory MongoDB databases without polluting production Atlas data or storage:

```bash
cd server
npm test
```

### Test Suites Included:
1. `test/run-tests.js`: Core CRUD, Google auth persistence, video upload, likes, watch later, history.
2. `test/comments-moderation.test.js`: Abusive language detection (English, Hindi, Malayalam), obfuscated profanity, special character spam, duplicate flood protection.
3. `test/download-control.test.js`: Quota tracking per plan tier, daily reset, secure signed download tokens, range-request streaming.
4. `test/subscription-razorpay.test.js`: 14 comprehensive test cases:
   - Public plans catalog (`GET /plans`)
   - Unauthenticated 401 enforcement
   - Server-side price & currency tampering protection
   - Invalid plan rejection (400)
   - Active higher-rank plan protection (downgrade prevention)
   - Invalid HMAC signature rejection (400) and plan isolation
   - Cross-user order verification rejection (404/ownership)
   - Valid signature verification & user upgrade (+30 days)
   - Idempotent fulfillment (safe against duplicate verifications)
   - Renewal stacking (+30 days from existing expiry date)
   - Raw body webhook HMAC verification
   - Owner-only PDF invoice authorization
   - Heartbeat watch limit enforcement (Free vs Gold)

---

## 6. API Reference

### Subscriptions & Payments
| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/plans` | Public | Returns plans catalog and limits |
| `GET` | `/subscription/me` | User | Current active plan, expiration, and remaining days |
| `POST` | `/payment/create-order` | User | Initiates Razorpay order with strict server price |
| `POST` | `/payment/verify` | User | Verifies payment signature and fulfills subscription |
| `POST` | `/payment/webhook` | Raw Body | Backup fulfillment for Razorpay webhook events |
| `GET` | `/payment/history` | User | Transaction history and invoices |
| `GET` | `/payment/invoice/:paymentId`| User | Owner-only PDF tax invoice download |
| `POST` | `/payment/:paymentId/resend-email` | User | Resends invoice PDF to user email |

### Video Playback & Downloads
| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/video/:id/watch-heartbeat` | Optional | Records watch time and enforces plan preview limits |
| `GET` | `/download/status` | User | User's daily quota, used count, and reset time |
| `POST` | `/download/:id` | User | Issues signed one-time download token |
| `GET` | `/download/file/:token` | Public | Streams video file with Range header support |
