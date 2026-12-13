# TIME PASS — Server setup (public menu + real SMS OTP)

This `server/` folder turns the site from "one browser" into a **real shop**: the menu,
stock, orders and customers live in a database, so whatever you add or change in the
Admin panel shows on **every customer's phone**.

It also sends a **real SMS OTP** when someone signs up.

Everything here has a free tier. You need ~20 minutes.

---

## What you need (all free)

| Service                   | What for                       | Free tier                                |
| ------------------------- | ------------------------------ | ---------------------------------------- |
| **Render**                | Hosts the website + API        | Free web service                         |
| **MongoDB Atlas**         | Stores menu, orders, customers | M0 free cluster (512 MB — plenty)        |
| **Twilio** _or_ **MSG91** | Sends the SMS OTP              | Twilio trial credit / MSG91 free credits |

> India note: Twilio trial SMS to Indian numbers often does not deliver until the account is
> upgraded. **MSG91** is built for Indian DLT-verified OTP and is the smoother option here.

---

## Step 1 — Create the database (MongoDB Atlas)

1. Go to <https://www.mongodb.com/cloud/atlas/register> and create a free account.
2. Create a **free M0 cluster** (any region close to India, e.g. Mumbai).
3. **Database Access** → _Add New Database User_ → username + password (remember them).
4. **Network Access** → _Add IP Address_ → **Allow access from anywhere** `0.0.0.0/0`
   (needed because Render's IP changes).
5. **Clusters → Connect → Drivers** → copy the connection string, it looks like:
   ```
   mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority
   ```
   Replace `USER` and `PASSWORD` with the ones from step 3.

## Step 2 — Get SMS OTP keys

### Option A — MSG91 (recommended in India / J&K)

1. Sign up at <https://msg91.com>.
2. **OTP → Templates**: create an OTP template. The message text must contain `##OTP##`,
   e.g. `##OTP## is your TIME PASS verification code. Valid for 10 minutes.`
   Submit it for DLT approval (MSG91 walks you through this) — approval can take a few hours.
3. Copy your **Auth Key** and the **Template ID**.

### Option B — Twilio

1. Sign up at <https://www.twilio.com>.
2. Get a phone number that can send SMS.
3. Copy **Account SID**, **Auth Token** and the **From** number (e.g. `+12025550123`).

## Step 3 — Deploy on Render

1. Push this repo to GitHub (the HTML and the `server/` folder together).
2. Render → **New → Web Service** → connect the repo.
3. Settings:
   - **Root Directory:** `server`
   - **Build Command:** `npm install`
   - **Start Command:** `node index.js`
4. **Environment** → add these variables:

   | Key                 | Value                                        |
   | ------------------- | -------------------------------------------- |
   | `MONGODB_URI`       | the string from Step 1                       |
   | `ADMIN_PASS`        | your own admin password (e.g. a long phrase) |
   | `OTP_SECRET`        | any long random text                         |
   | `MSG91_AUTH_KEY`    | from Step 2A                                 |
   | `MSG91_TEMPLATE_ID` | from Step 2A                                 |
   | `MSG91_SENDER`      | optional                                     |

   _(or `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` if using Twilio)_

5. Deploy. Open the URL — the site now runs in **Live mode**.

Check it worked: open `https://your-app.onrender.com/api/health` — it should say
`{"ok":true,"store":"mongo","sms":true}`.

## Step 4 — First login

1. Open the site → **Admin Login** (bottom of the Login dialog) → your `ADMIN_PASS`.
2. The Dashboard shows a green **Live mode** banner.
3. Edit a dish or add a new one. Open the site on your phone — it appears there
   (the menu refreshes by itself within a minute, or immediately on reload).

---

## How it works now

- **Menu / prices / sizes / stock** — saved on the server on every edit; every phone
  downloads it on load and re-checks about once a minute.
- **Orders** — saved to the server; they appear in Admin → Orders on any device with
  your password. Delivered/Rejected buttons update the customer's tracking screen.
- **Customers** — stored in the database by phone number.
- **OTP** — 6-digit code sent by SMS, valid 10 minutes, max 5 wrong tries,
  30-second cooldown between sends.
- **WhatsApp** — the order still opens a WhatsApp message to your number as an extra alert.

### Without the backend

If you open the HTML as a plain file (or host on GitHub Pages), the site still works but
falls back to that browser's storage. The admin panel then shows an **Offline mode**
banner so you always know which one you are in.

---

## Common problems

| Symptom                             | Fix                                                                                                |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- |
| `store":"file"` in /api/health      | `MONGODB_URI` missing or wrong; also confirm Atlas IP access allows `0.0.0.0/0`                    |
| SMS not arriving                    | DLT/template not approved (MSG91), or Twilio trial — check the provider's logs                     |
| "Could not load live data" in admin | Server sleeping on Render free tier — wait 30 s and hit **⟳ Refresh**                              |
| Wrong OTP every time                | Server clock/timezone is fine — the code is checked server-side; make sure you type the newest SMS |
| Menu empty on first run             | The server seeds itself from the built-in default menu on first `/api/boot`                        |
