# Farhan's Restaurant — Restaurant Website

Online ordering site for **Farhan's Restaurant**, Haigam, Sopore, Baramulla (J&K).
Single-page app: `index.html` (+ menu photos) and a built-in **admin panel** for the owner.

Live site: `https://<your-github-username>.github.io/timepass/`
Admin: `https://<your-github-username>.github.io/timepass/#admin` (or the **Admin Login** link at the bottom of the Login dialog)

---

## Features

**Customer side**

- 32 dishes across 8 categories, search, Veg-only filter, sorting
- **Serving sizes** — Half / Full, Quarter / Half / Full, Plate / Full, Medium / Large, etc.
- Per-size price and stock; "Only N left" / "Sold out today" shown automatically
- Cart with sizes kept separate, free-delivery threshold, COD checkout
- **25 KM delivery-zone check** using the customer's GPS
- Order goes to the restaurant WhatsApp as a formatted message
- Customer login: **Sign in with Google only** (one tap) — no SMS OTP to pay for
- Mobile number captured at checkout (and included in the WhatsApp order message to the restaurant)

**Admin side** (`Admin Login`)

- **Dashboard** — orders, today's revenue, pending, delivered, low stock
- **Orders** — filter by status, one-tap status buttons, ✓ **Delivered** confirmation (with timestamp), full receipt popup, reject (returns stock)
- **Menu & Stock** — add / edit / delete dishes, upload photos from the device, choose sizes, per-size price and stock, availability toggle
- **Customers** — Google email, delivery mobile, order count and lifetime spend
- **Settings** — phone, WhatsApp, map pin + delivery radius, fees, Razorpay Key ID (optional — online payment stays hidden until added), open/closed switch (admin password is `ADMIN_PASS` on the server)
- **Lock** = re-ask password · **Logout** = leave the panel and return to the shop

---

## Run locally

**Option A — full live mode (shared menu + Google login):**

```bash
cd server
npm install
node index.js
# then open http://localhost:8080
```

Without `MONGODB_URI` the server stores data in `server/data.json` (perfect for testing).

**Option B — just look at the design:** open `index.html` in a browser. Everything works,
but menu/orders stay in that browser only (the admin panel shows an **Offline mode** banner).
In this offline preview an admin password typed into Settings is stored in that browser
only; on the live site the only password is `ADMIN_PASS` on the server.

## Deploy (public site: shared menu for every phone + Google login)

This needs the small backend in `server/`, run on **Vercel** (unlike Render's free tier it
never sleeps waiting to spin up — it is serverless). Full step-by-step guide:
**→ [`server/README-SERVER.md`](server/README-SERVER.md)**

Short version:
1. Create a free **MongoDB Atlas** cluster and copy the connection string.
2. (Optional) Create a **Google OAuth client ID** so the "Sign in with Google" button works.
3. On **Vercel**: Import the repo (Root Directory `/`), add `MONGODB_URI`, `ADMIN_PASS`,
   `OTP_SECRET` (and `GOOGLE_CLIENT_ID`), then Deploy. `vercel.json` + `api/index.js` wire
   up `/api/*`.
4. Open `https://<your-app>.vercel.app/api/health` → expect `"store":"mongo"`. Then Admin
   Login shows a green **Live mode** banner.

GitHub Pages alone cannot do this (it has no server), so use Vercel for the live site.

---

## Important — how data is stored (read before going live)

This build saves menu changes, stock, orders and customers in the **browser's `localStorage`** (`tp_menu`, `tp_orders`, `tp_users`, `tp_settings` …) **only when it is opened as a plain file without the backend**. That means:

- Admin changes are saved **only on the device/browser where you made them**.
- Orders placed by customers land in **their** browser and are sent to you **only as a WhatsApp message**.
- Clearing browser data resets the site to the built-in defaults.

### To use it for real customers (multi-device)

Run the small backend in `server/` (deployed as a Vercel function via `api/index.js`).
Once it is reachable at `/api/*`, the site switches to **Live mode** by itself and:

- Menu / stock / orders / customers live in MongoDB — shared by every phone.
- Customers sign in with Google only.

When the backend is unreachable, the page falls back to `localStorage` and the admin
panel shows an **Offline mode** banner so you always know which one you are in.

| Need                          | What this project already uses        |
| ----------------------------- | ------------------------------------- |
| Menu / stock / orders storage | MongoDB Atlas + `server/index.js`     |
| Customer login                | Google sign-in only                   |
| Online payment                | Hidden until Razorpay keys are added (COD only for now) |
| WhatsApp order alert          | `wa.me` link (no token needed)        |

### Before sharing the link publicly

1. **Set `ADMIN_PASS` on the server** — the old default `timepass123` is public and is rejected.
2. Check the phone number, WhatsApp number, address and **map pin** in Settings.
3. Verify every price and serving size in **Menu & Stock** (the starter prices are placeholders).
4. Set the delivery fee, free-delivery threshold and radius.
5. Upload your real dish photos for any item that is still using a placeholder.

> Note: the admin password is checked only on the server. It is never stored in
> `index.html`, and the old public default `timepass123` is refused.

---

## Files

```
index.html           main site (entry point)
timepass.html        identical copy kept for old links
*.jpg                menu and gallery photos
api/index.js         Vercel serverless entry (wraps server/index.js at /api/*)
vercel.json          tells Vercel to send /api/* to that function
server/              backend: shared menu, orders, sign-in
  index.js           the whole API + static file server (also runs on Render / locally)
  .env.example       every env variable, commented, with what to paste where
  package.json
  README-SERVER.md   step-by-step Vercel + Google sign-in guide
README.md
.gitignore
```

## Push to GitHub

```bash
git init
git add .
git commit -m "Farhan's Restaurant site with admin panel"
git branch -M main
git remote add origin https://github.com/<your-username>/<repo-name>.git
git push -u origin main
```
