# Roxx Thrift Marketplace

An OLX-style public marketplace website for buying and selling thrifted clothes.

People can create an account, post clothes for sale with a photo, browse and search listings, filter by category/city/size/condition/price, save favourites, mark their own items sold, and delete their own ads.

## What is included

- Public marketplace homepage with search and categories
- User registration and login
- Saved listings in a SQLite database
- Photo uploads (JPG, PNG or WebP, up to 3 MB)
- Search and filters
- Listing detail view
- Optional public phone/WhatsApp contact button
- Favourites
- “My ads” management: mark sold/available and delete
- Report button on every ad (logged-in users, with a reason)
- Admin page: see reported ads, delete bad ads, ban/unban sellers, dismiss reports
- Password hashing and secure session cookies
- Basic rate limiting and input validation
- Docker and Render deployment files
- Automated API tests

There are **no third-party npm dependencies**. You only need Node.js 22 or newer.

## Run it on your computer

```bash
cd roxx-thrift-marketplace
npm start
```

Open:

```text
http://localhost:3000
```

Optional: add sample listings for testing:

```bash
npm run seed
```

Demo login after seeding:

```text
demo@example.com
demo-password-change-me
```

Do not seed demo listings on your real public website unless you want sample ads to appear.

## Become the admin (moderation)

Admins are chosen by email using the `ADMIN_EMAILS` environment variable
(comma-separated, case-insensitive). Anyone who registers/logs in with one of
those emails sees an **🛡 Admin** button with the reported-ads queue: delete a
reported ad, ban or unban its seller, or dismiss the report. Banned sellers
cannot log in or post, and their ads are hidden from the public list.

On Render: open your service → **Environment** tab → add
`ADMIN_EMAILS` = your email (for example `you@example.com`) → save (Render
restarts the service). Then register on the website with that same email.

On your own computer:

```bash
ADMIN_EMAILS="you@example.com" npm start
```

On Windows PowerShell:

```powershell
$env:ADMIN_EMAILS="you@example.com"; npm start
```

## Run the tests

```bash
npm test
```

## Change the website name

Set the `SITE_NAME` environment variable:

```bash
SITE_NAME="Your Shop Name" npm start
```

On Windows PowerShell:

```powershell
$env:SITE_NAME="Your Shop Name"; npm start
```

## Put it online

This code needs a host that can run a Node.js server and keep files between restarts. A static-only host such as GitHub Pages is not enough, because accounts, listings and uploaded photos must be saved.

### Option 1: Render

1. Put this folder in a GitHub repository.
2. In Render, create a new **Blueprint** or **Web Service** from the repository.
3. Render can use the included `render.yaml` and `Dockerfile`.
4. Set `ADMIN_EMAILS` to your email in the Render **Environment** tab, so you
   become the admin (see “Become the admin” above).
5. Deploy, then connect your custom domain in Render if you have one.

The included Render file uses the **free** plan for testing. Free services
sleep when idle (first visit can be slow) and have no persistent disk, so
accounts, listings, reports and photos stored in `DATA_DIR` **may be deleted**
when the service restarts or redeploys. For a real public launch, upgrade to a
paid instance and attach a persistent disk mounted at `/data` (set
`DATA_DIR=/data`). Check Render’s current pricing before deploying.

### Option 2: Docker on a VPS or another container host

```bash
docker build -t roxx-thrift .
docker run -d \
  --name roxx-thrift \
  -p 3000:3000 \
  -e SITE_NAME="Roxx Thrift" \
  -e ADMIN_EMAILS="you@example.com" \
  -e TRUST_PROXY=true \
  -v roxx-thrift-data:/data \
  roxx-thrift
```

Put HTTPS in front of it with your host, Caddy, Nginx or Cloudflare. The site should be public over HTTPS before real users create accounts.

### Option 3: Railway, Fly.io or a similar Node host

Use:

- Start command: `node server.js`
- Node version: 22 or newer
- Persistent volume/folder mounted for `DATA_DIR`
- Environment variables from `.env.example`

## Appear on Google Search

The site already includes `public/robots.txt`, `public/sitemap.xml`, a canonical link, and social-sharing (Open Graph/Twitter) tags for https://roxx-thrift-marketplace.onrender.com/. To help Google find it faster:

1. Open [Google Search Console](https://search.google.com/search-console) and sign in with your Google account.
2. Add a property and choose **URL prefix**. Enter `https://roxx-thrift-marketplace.onrender.com/`.
3. Verify ownership. The **HTML tag** option gives you a `<meta name="google-site-verification" ...>` tag — that tag must be added inside the `<head>` of `public/index.html`, then uploaded to GitHub so Render redeploys, before clicking Verify. (Ask Muse to add the tag for you; never share your Google password.)
4. After verification, open **Sitemaps** in the left menu, enter `sitemap.xml`, and click **Submit**.
5. Open **URL inspection**, paste the homepage URL, and click **Request indexing**.

Google may still take some days to show the site in search results. Sharing the link with people also helps.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | Port supplied by the host. Defaults to `3000`. |
| `NODE_ENV` | Set to `production` online. |
| `SITE_NAME` | Marketplace name shown on the website. |
| `DATA_DIR` | Folder for the SQLite database and uploaded photos. Use persistent storage online. |
| `TRUST_PROXY` | Set to `true` only behind a trusted reverse proxy. |
| `COOKIE_SECURE` | Force secure cookies if needed. Production mode already enables them. |
| `ADMIN_EMAILS` | Comma-separated admin emails. Those accounts get the Admin page (reports queue, delete ads, ban sellers). |

## Data and backups

All accounts, listings, favourites and sessions are stored in:

```text
DATA_DIR/marketplace.db
```

Uploaded photos are stored in:

```text
DATA_DIR/uploads/
```

Back up the whole `DATA_DIR` folder regularly. Without a persistent disk/volume, a host restart can erase listings and photos.

## Important limits before a big public launch

This is a working marketplace foundation, not a complete OLX-sized platform. Before promoting it widely, add:

- Email verification and password reset
- Terms, privacy policy and prohibited-items rules
- Spam and scam prevention
- Image moderation
- Backups and monitoring
- A managed database and object storage if traffic grows
- In-app chat and payments, if you want them

SQLite is a good fit for one server instance. Do not run multiple app instances against the same SQLite file on separate machines.

## Project structure

```text
server.js          Backend, database, accounts, listings and photo uploads
public/index.html  Marketplace page
public/styles.css  Website design
public/app.js      Browser interactions
seed.js            Optional sample listings
test/              Automated tests
Dockerfile         Container deployment
render.yaml        Render deployment configuration
```
