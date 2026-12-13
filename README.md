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

Just open `index.html`, or serve the folder (recommended, so geolocation and images behave like production):

```bash
python -m http.server 8000
# then open http://localhost:8000
```

## Deploy on GitHub Pages

1. Push this folder to a GitHub repo (see commands below).
2. Repo → **Settings → Pages** → Source: **Deploy from a branch** → Branch: `main`, folder: `/ (root)` → Save.
3. Wait ~1 minute; the site is at `https://<username>.github.io/<repo>/`.

`index.html` is the entry point. `timepass.html` is kept as an identical copy so older bookmarks still work.

## Deploy on Render (optional)

Render serves this as a static site / tiny web server:

- **New → Static Site** (or Web Service with the Node command below)
- Build command: _(none)_ — Publish directory: `.`
- Or **Web Service** → Build: `npm install` (none needed) → Start: `npx serve -s . -l $PORT`

There is no server code and no secrets, so either option works.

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
index.html        main site (also the GitHub Pages entry point)
timepass.html     identical copy kept for old links
*.jpg             menu and gallery photos (referenced by name from the menu data)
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
