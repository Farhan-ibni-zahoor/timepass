# TIME PASS — Restaurant Website

Online ordering site for **TIME PASS Restaurant**, Singhpora Pattan, Baramulla (J&K).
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
- Customer login (demo OTP), profile, saved addresses, order tracking timeline, reorder

**Admin side** (`Admin Login`)

- **Dashboard** — orders, today's revenue, pending, delivered, low stock
- **Orders** — filter by status, one-tap status buttons, ✓ **Delivered** confirmation (with timestamp), full receipt popup, reject (returns stock)
- **Menu & Stock** — add / edit / delete dishes, upload photos from the device, choose sizes, per-size price and stock, availability toggle
- **Customers** — order count and lifetime spend
- **Settings** — phone, WhatsApp, map pin + delivery radius, fees, admin password, open/closed switch
- **Lock** = re-ask password · **Logout** = leave the panel and return to the shop

---

## Run locally

**Option A — full live mode (shared menu + real OTP):**

```bash
cd server
npm install
# Windows PowerShell:
$env:ADMIN_PASS="timepass123"; $env:OTP_SECRET="dev-secret"; node index.js
# then open http://localhost:8080
```

Without `MONGODB_URI` the server stores data in `server/data.json` (perfect for testing).

**Option B — just look at the design:** open `index.html` in a browser. Everything works,
but menu/orders stay in that browser only (the admin panel shows an **Offline mode** banner).

## Deploy (public site: shared menu for every phone + real SMS OTP)

This needs the small backend in `server/`. Full step-by-step guide:
**→ [`server/README-SERVER.md`](server/README-SERVER.md)**

Short version:
1. Create a free **MongoDB Atlas** cluster and copy the connection string.
2. Get **MSG91** (India) or **Twilio** SMS keys.
3. On **Render**: New → Web Service → Root Directory `server` → Build `npm install` →
   Start `node index.js` → add the environment variables from the guide.
4. Open your Render URL → Admin Login → the Dashboard shows a green **Live mode** banner.

GitHub Pages alone cannot do this (it has no server), so use Render for the live site.

---

## Important — how data is stored (read before going live)

This build saves menu changes, stock, orders and customers in the **browser's `localStorage`**
(`tp_menu`, `tp_orders`, `tp_users`, `tp_settings` …). That means:

- Admin changes are saved **only on the device/browser where you made them**.
- Orders placed by customers land in **their** browser and are sent to you **only as a WhatsApp message**.
- Clearing browser data resets the site to the built-in defaults.

### To use it for real customers (multi-device)

You need a small backend so all devices share one database. Suggested minimal stack:

| Need                          | Free option                      |
| ----------------------------- | -------------------------------- |
| Menu / stock / orders storage | Supabase or Firebase (Firestore) |
| Real OTP SMS                  | Firebase Phone Auth              |
| Online payment                | Razorpay                         |
| Auto WhatsApp to restaurant   | WhatsApp Cloud API token         |

The code is already structured for this: every read/write goes through one place —
the `DB.get` / `DB.set` helpers and the `save()` function — so replacing those with API calls
migrates the whole app. The Admin → Settings → _Integrations_ card lists the same list.

### Before sharing the link publicly

1. **Change the admin password** — Admin → Settings → Admin Password (default `timepass123`).
2. Check the phone number, WhatsApp number, address and **map pin** in Settings.
3. Verify every price and serving size in **Menu & Stock** (the starter prices are placeholders).
4. Set the delivery fee, free-delivery threshold and radius.
5. Upload your real dish photos for any item that is still using a placeholder.

> Note: the admin password in a pure static site is not truly secret (anyone can read the
> JavaScript). For a public production site, move admin/auth behind the backend above.

---

## Files

```
index.html           main site (entry point)
timepass.html        identical copy kept for old links
*.jpg                menu and gallery photos
server/              backend: shared menu, orders, SMS OTP
  index.js           the whole API + static file server
  package.json
  README-SERVER.md   step-by-step deployment guide
README.md
.gitignore
```

## Push to GitHub

```bash
git init
git add .
git commit -m "TIME PASS restaurant site with admin panel"
git branch -M main
git remote add origin https://github.com/<your-username>/<repo-name>.git
git push -u origin main
```
