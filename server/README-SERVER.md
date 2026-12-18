# Farhan's Restaurant — Server setup (shared menu, orders, Google login)

This folder is the backend. It makes the menu, stock, orders and customers **shared**
(one database for every phone) and handles customer sign-in.

**There is no SMS OTP and no name + mobile login any more.** Customers sign in with
**Google only** (one tap). The delivery mobile is entered at checkout and included in the
WhatsApp message to the restaurant, so the delivery rider can still call. No SMS wallet,
no DLT registration, no per-SMS cost.

| Where                    | Sleeps?                                                                                                                                         | Use it for                              |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| **Vercel** (recommended) | **No** — it is serverless: it is not running when nobody visits, and starts itself on the next request. Nothing to keep awake, nothing to ping. | Your live site                          |
| Render free tier         | **Yes** — spins down after 15 min idle; the next visit takes ~30–50 s                                                                           | Don't use it for the live site any more |

---

## What you need (all free)

| Service             | What for                  | Notes                                     |
| ------------------- | ------------------------- | ----------------------------------------- |
| **Vercel**          | Hosts the site + API      | Free hobby plan                           |
| **MongoDB Atlas**   | Menu / orders / customers | Free M0 cluster (512 MB — plenty)         |
| **Google Cloud**    | Google sign-in button     | Free — just an OAuth client ID, no billing needed for this |

---

## Step 1 — Database (MongoDB Atlas)

1. <https://www.mongodb.com/cloud/atlas/register> → **Create free M0 cluster** (Mumbai).
2. **Database Access** → Add New Database User → pick a username + password.
3. **Network Access** → Add IP Address → **Allow access from anywhere** `0.0.0.0/0`
   (Vercel's IPs change, so this is required).
4. **Clusters → Connect → Drivers** → copy the string and put `/timepass` before the `?`:
   ```
   mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/timepass?retryWrites=true&w=majority
   ```
   Replace `USER` / `PASSWORD`. If the password has `@ : / ? # % &` you must URL-encode it
   (`@` → `%40`, `#` → `%23`, `/` → `%2F`, `?` → `%3F`).

### Is your Mongo user/password "done"?

You can't see it from here — only Atlas knows. Test it: start the server locally
(`server/.env` already has the URI) and open <http://localhost:8080/api/health>.
`"store":"mongo"` means the user and password work. `"store":"file"` means it failed —
check the password encoding, then the Atlas IP allow-list.

---

## Step 2 — Google sign-in (required for customer login)

1. <https://console.cloud.google.com> → create a project (any name).
2. **APIs & Services → OAuth consent screen** → External → fill app name, your email →
   save. You do **not** need Google verification for a restaurant site.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**
   → Application type: **Web application**.
4. Under **Authorised JavaScript origins** add:
   ```
   https://your-project.vercel.app
   http://localhost:8080
   ```
   (No redirect URI, no client secret needed for this flow.)
5. Copy the **Client ID** (ends in `.apps.googleusercontent.com`). It goes in **two** places:
   - Vercel → Settings → Environment Variables → `GOOGLE_CLIENT_ID`
   - `index.html` → `const GOOGLE_CLIENT_ID='...';` (it is public by design)
6. In the site, the Login dialog now shows the official **Sign in with Google** button.
   The server verifies Google's signed token before trusting it.

Customers can only sign in with Google, so this step is required for customers to order
online. Without the client ID the login dialog explains that Google sign-in is not set up.

---

## Step 3 — What goes where (Vercel)

**You never paste the .env file into Vercel.** `server/.env` is only for your laptop.
Add the keys one by one: Vercel → your project → **Settings → Environment Variables**.

| Name               | Value                                                                                                 | Required |
| ------------------ | ----------------------------------------------------------------------------------------------------- | -------- |
| `MONGODB_URI`      | `mongodb+srv://…/timepass?retryWrites=true&w=majority`                                                | ✅       |
| `ADMIN_PASS`       | the password for **Admin Login** — a long phrase; the old `timepass123` is rejected on purpose        | ✅       |
| `OTP_SECRET`       | any long random text — `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`     | ✅       |
| `GOOGLE_CLIENT_ID` | from Google Cloud Console                                                                             | ✅       |

Then **Redeploy** — environment changes only apply to new deployments.

### Deploy steps

1. Push the repo to GitHub (HTML files + `server/` + `api/` + `vercel.json` together).
2. On Vercel: **Add New → Project → Import** that repo.
3. Framework Preset: **Other**. Build Command: empty. Output Directory: empty.
   Root Directory: **`/`** (NOT `server`).
4. Add the variables → **Deploy**.
5. Open `https://your-project.vercel.app/api/health`. You want:
   ```json
   { "ok": true, "store": "mongo", "googleLogin": true, "adminConfigured": true, "platform": "vercel" }
   ```
   - `store:"file"` → `MONGODB_URI` missing/wrong, or Atlas IP access isn't `0.0.0.0/0`.
   - `adminConfigured:false` → `ADMIN_PASS` not set; admin login is blocked until it is.

---

## Step 4 — First login

1. Open the site → **Admin Login** (footer / login dialog) → your `ADMIN_PASS`.
2. The dashboard shows a green **Live mode** banner.
3. Add/edit a dish, then reload on your phone — it's there.

---

## Running locally

```bash
cd server
npm install
node index.js          # http://localhost:8080
```

It reads `server/.env`. Without `MONGODB_URI` it uses `server/data.json` (quick test only).

---

## Common problems

| Symptom | Cause / fix |
| --- | --- |
| Admin says "Admin password not set on the server" | Add `ADMIN_PASS` in your host's environment variables, then redeploy. The public default is blocked. |
| Google button missing / says "not set up" | No `GOOGLE_CLIENT_ID` in `index.html`, or the API isn't reachable. Add it and redeploy. |
| "This Google app ID does not match the server" | `GOOGLE_CLIENT_ID` in `index.html` and in the server env are different. Make them identical. |
| Google popup: "origin not allowed" | Add your exact site URL (https, no trailing slash) under **Authorised JavaScript origins**. |
| `store:"file"` in `/api/health` | `MONGODB_URI` missing or password not URL-encoded; Atlas Network Access must be `0.0.0.0/0`. Redeploy after adding env vars. |
| Vercel `/api/*` returns 404 | `api/index.js` or `vercel.json` not in the repo root, or Root Directory was set to `server`. |
| Render takes 30 s to wake | Render's free tier sleeping. Move to Vercel. |
| Menu empty on first visit | The server seeds it from the built-in menu on the first `/api/boot`. |

---

## How it works now

- **Menu / prices / sizes / stock** — saved in MongoDB on every admin edit; every phone
  downloads it on load and re-checks about once a minute.
- **Orders** — saved to MongoDB with the customer's mobile and email; visible in
  Admin → Orders from any device.
- **Customers** — one record per person, keyed by their Google account.
- **Login** — Google only (server-verified token). No OTP, no name + mobile login.
- **WhatsApp** — placing an order opens a pre-filled message with the order, address and
  mobile number to your restaurant number.
