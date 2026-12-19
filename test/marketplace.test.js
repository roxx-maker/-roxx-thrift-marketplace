'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'roxx-thrift-test-'));

let server;
let sellerCookie = '';
let buyerCookie = '';
let adminCookie = '';
let listingId;

async function createListing(cookie, title) {
  const created = await request('/api/listings', {
    method: 'POST',
    cookie,
    body: {
      title,
      category: 'Tops',
      audience: 'Unisex',
      size: 'M',
      condition: 'Good',
      brand: '',
      price: 299,
      city: 'Kochi',
      area: '',
      description: 'A perfectly fine thrifted item for testing.',
      contact: '',
      imageDataUrl: ''
    }
  });
  assert.equal(created.response.status, 201);
  return created.data.listing.id;
}

async function request(pathname, { method = 'GET', body, cookie = '' } = {}) {
  const response = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

function cookieFrom(response) {
  const setCookie = response.headers.get('set-cookie') || '';
  return setCookie.split(';')[0];
}

test.before(async () => {
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR: dataDir,
      SITE_NAME: 'Test Thrift',
      // Mixed case on purpose: admin matching must be case-insensitive.
      ADMIN_EMAILS: 'Admin@Example.com, helper@example.com'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stderr = '';
  server.stderr.on('data', (chunk) => { stderr += chunk; });

  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${BASE}/healthz`);
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not start. ${stderr}`);
});

test.after(() => {
  if (server) server.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('homepage and config load', async () => {
  const homepage = await fetch(BASE);
  assert.equal(homepage.status, 200);
  assert.match(await homepage.text(), /Good clothes deserve a second story/);

  const { response, data } = await request('/api/config');
  assert.equal(response.status, 200);
  assert.equal(data.siteName, 'Test Thrift');
  assert.ok(data.categories.includes('Dresses'));
});

test('users can register, duplicate emails are rejected, and login works', async () => {
  const registered = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Seller One', email: 'seller@example.com', password: 'password123' }
  });
  assert.equal(registered.response.status, 201);
  sellerCookie = cookieFrom(registered.response);
  assert.match(sellerCookie, /^session=/);

  const duplicate = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Seller Again', email: 'seller@example.com', password: 'password123' }
  });
  assert.equal(duplicate.response.status, 409);

  const wrongLogin = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'seller@example.com', password: 'wrong-password' }
  });
  assert.equal(wrongLogin.response.status, 401);

  const buyer = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Buyer One', email: 'buyer@example.com', password: 'password123' }
  });
  assert.equal(buyer.response.status, 201);
  buyerCookie = cookieFrom(buyer.response);
});

test('posting requires login and saves a listing with a photo', async () => {
  const payload = {
    title: 'Black denim jacket',
    category: 'Jackets & Hoodies',
    audience: 'Unisex',
    size: 'M',
    condition: 'Excellent',
    brand: 'Test Brand',
    price: 799,
    city: 'Kochi',
    area: 'MG Road',
    description: 'Barely used black denim jacket in excellent condition.',
    contact: '+91 9999999999',
    imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII='
  };

  const unauthenticated = await request('/api/listings', {
    method: 'POST',
    body: payload
  });
  assert.equal(unauthenticated.response.status, 401);

  const created = await request('/api/listings', {
    method: 'POST',
    body: payload,
    cookie: sellerCookie
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.data.listing.title, payload.title);
  assert.match(created.data.listing.imageUrl, /^\/uploads\/.+\.png$/);
  listingId = created.data.listing.id;

  const photo = await fetch(`${BASE}${created.data.listing.imageUrl}`);
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get('content-type'), 'image/png');
});

test('listings can be searched, filtered and favourited', async () => {
  const search = await request('/api/listings?q=denim&city=Kochi&size=M&maxPrice=999');
  assert.equal(search.response.status, 200);
  assert.equal(search.data.listings.length, 1);
  assert.equal(search.data.listings[0].id, listingId);

  const favourite = await request(`/api/listings/${listingId}/favourite`, {
    method: 'POST',
    body: {},
    cookie: buyerCookie
  });
  assert.equal(favourite.response.status, 200);
  assert.equal(favourite.data.isFavourite, true);

  const favourites = await request('/api/listings?favourites=1', { cookie: buyerCookie });
  assert.equal(favourites.data.listings.length, 1);
});

test('only the owner can mark sold or delete a listing', async () => {
  const buyerPatch = await request(`/api/listings/${listingId}`, {
    method: 'PATCH',
    body: { status: 'sold' },
    cookie: buyerCookie
  });
  assert.equal(buyerPatch.response.status, 403);

  const sold = await request(`/api/listings/${listingId}`, {
    method: 'PATCH',
    body: { status: 'sold' },
    cookie: sellerCookie
  });
  assert.equal(sold.response.status, 200);
  assert.equal(sold.data.listing.status, 'sold');

  const publicList = await request('/api/listings');
  assert.equal(publicList.data.listings.length, 0);

  const mine = await request('/api/listings?mine=1', { cookie: sellerCookie });
  assert.equal(mine.data.listings.length, 1);

  const deleted = await request(`/api/listings/${listingId}`, {
    method: 'DELETE',
    body: {},
    cookie: sellerCookie
  });
  assert.equal(deleted.response.status, 200);

  const missing = await request(`/api/listings/${listingId}`);
  assert.equal(missing.response.status, 404);
});

test('admin emails get isAdmin, other users do not', async () => {
  const admin = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Admin One', email: 'admin@example.com', password: 'password123' }
  });
  assert.equal(admin.response.status, 201);
  assert.equal(admin.data.user.isAdmin, true);
  adminCookie = cookieFrom(admin.response);

  const adminMe = await request('/api/me', { cookie: adminCookie });
  assert.equal(adminMe.data.user.isAdmin, true);

  const buyerMe = await request('/api/me', { cookie: buyerCookie });
  assert.equal(buyerMe.data.user.isAdmin, false);
});

test('users can report a listing once, with validation', async () => {
  listingId = await createListing(sellerCookie, 'Suspicious cheap jacket');

  const unauthenticated = await request(`/api/listings/${listingId}/report`, {
    method: 'POST',
    body: { reason: 'This looks like a scam ad.' }
  });
  assert.equal(unauthenticated.response.status, 401);

  const ownListing = await request(`/api/listings/${listingId}/report`, {
    method: 'POST',
    cookie: sellerCookie,
    body: { reason: 'Reporting my own ad.' }
  });
  assert.equal(ownListing.response.status, 400);

  const shortReason = await request(`/api/listings/${listingId}/report`, {
    method: 'POST',
    cookie: buyerCookie,
    body: { reason: 'bad' }
  });
  assert.equal(shortReason.response.status, 400);

  const reported = await request(`/api/listings/${listingId}/report`, {
    method: 'POST',
    cookie: buyerCookie,
    body: { reason: 'Fake photos, this looks like a scam.' }
  });
  assert.equal(reported.response.status, 201);
  assert.equal(reported.data.alreadyReported, false);

  const duplicate = await request(`/api/listings/${listingId}/report`, {
    method: 'POST',
    cookie: buyerCookie,
    body: { reason: 'Reporting the same ad again.' }
  });
  assert.equal(duplicate.response.status, 200);
  assert.equal(duplicate.data.alreadyReported, true);
  assert.equal(duplicate.data.reportId, reported.data.reportId);
});

test('only admins can see and act on reports', async () => {
  const unauthenticated = await request('/api/admin/reports');
  assert.equal(unauthenticated.response.status, 401);

  const nonAdmin = await request('/api/admin/reports', { cookie: buyerCookie });
  assert.equal(nonAdmin.response.status, 403);

  const nonAdminDelete = await request(`/api/admin/listings/${listingId}`, {
    method: 'DELETE',
    body: {},
    cookie: buyerCookie
  });
  assert.equal(nonAdminDelete.response.status, 403);

  const adminView = await request('/api/admin/reports', { cookie: adminCookie });
  assert.equal(adminView.response.status, 200);
  assert.equal(adminView.data.reports.length, 1);
  const [report] = adminView.data.reports;
  assert.equal(report.listingId, listingId);
  assert.equal(report.listingTitle, 'Suspicious cheap jacket');
  assert.equal(report.reason, 'Fake photos, this looks like a scam.');
  assert.equal(report.reporterEmail, 'buyer@example.com');
  assert.equal(report.sellerEmail, 'seller@example.com');
  assert.ok(report.createdAt);

  const nonAdminDismiss = await request(`/api/admin/reports/${report.id}/dismiss`, {
    method: 'POST',
    body: {},
    cookie: buyerCookie
  });
  assert.equal(nonAdminDismiss.response.status, 403);
});

test('admin can dismiss a report and the ad can be reported again', async () => {
  const before = await request('/api/admin/reports', { cookie: adminCookie });
  const [report] = before.data.reports;

  const dismissed = await request(`/api/admin/reports/${report.id}/dismiss`, {
    method: 'POST',
    body: {},
    cookie: adminCookie
  });
  assert.equal(dismissed.response.status, 200);

  const after = await request('/api/admin/reports', { cookie: adminCookie });
  assert.equal(after.data.reports.length, 0);

  const dismissAgain = await request(`/api/admin/reports/${report.id}/dismiss`, {
    method: 'POST',
    body: {},
    cookie: adminCookie
  });
  assert.equal(dismissAgain.response.status, 404);

  const reportedAgain = await request(`/api/listings/${listingId}/report`, {
    method: 'POST',
    cookie: buyerCookie,
    body: { reason: 'Still a scam, reporting again after dismissal.' }
  });
  assert.equal(reportedAgain.response.status, 201);
  assert.equal(reportedAgain.data.alreadyReported, false);
});

test('admin can delete a reported listing', async () => {
  const deleted = await request(`/api/admin/listings/${listingId}`, {
    method: 'DELETE',
    body: {},
    cookie: adminCookie
  });
  assert.equal(deleted.response.status, 200);

  const missing = await request(`/api/listings/${listingId}`);
  assert.equal(missing.response.status, 404);

  // The open report is removed with the listing.
  const reports = await request('/api/admin/reports', { cookie: adminCookie });
  assert.equal(reports.data.reports.length, 0);
});

test('admin can ban and unban a seller', async () => {
  listingId = await createListing(sellerCookie, 'Another suspicious top');

  const sellerMe = await request('/api/me', { cookie: sellerCookie });
  const sellerId = sellerMe.data.user.id;
  const adminMe = await request('/api/me', { cookie: adminCookie });

  const nonAdminBan = await request(`/api/admin/users/${sellerId}/ban`, {
    method: 'POST',
    body: { banned: true },
    cookie: buyerCookie
  });
  assert.equal(nonAdminBan.response.status, 403);

  const banSelf = await request(`/api/admin/users/${adminMe.data.user.id}/ban`, {
    method: 'POST',
    body: { banned: true },
    cookie: adminCookie
  });
  assert.equal(banSelf.response.status, 400);

  const banned = await request(`/api/admin/users/${sellerId}/ban`, {
    method: 'POST',
    body: { banned: true },
    cookie: adminCookie
  });
  assert.equal(banned.response.status, 200);
  assert.equal(banned.data.banned, true);

  // Existing session is killed and login is blocked.
  const bannedMe = await request('/api/me', { cookie: sellerCookie });
  assert.equal(bannedMe.data.user, null);

  const bannedLogin = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'seller@example.com', password: 'password123' }
  });
  assert.equal(bannedLogin.response.status, 403);

  // Banned seller's ads are hidden from the public list.
  const publicList = await request('/api/listings');
  assert.equal(
    publicList.data.listings.some((listing) => listing.id === listingId),
    false
  );

  const unbanned = await request(`/api/admin/users/${sellerId}/ban`, {
    method: 'POST',
    body: { banned: false },
    cookie: adminCookie
  });
  assert.equal(unbanned.response.status, 200);
  assert.equal(unbanned.data.banned, false);

  const loginAgain = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'seller@example.com', password: 'password123' }
  });
  assert.equal(loginAgain.response.status, 200);
  sellerCookie = cookieFrom(loginAgain.response);
});

test('SEO files and homepage meta tags are served', async () => {
  const robots = await fetch(`${BASE}/robots.txt`);
  assert.equal(robots.status, 200);
  assert.match(robots.headers.get('content-type'), /text\/plain/);
  const robotsBody = await robots.text();
  assert.match(robotsBody, /User-agent: \*/);
  assert.match(robotsBody, /Disallow: \/api\//);
  assert.match(robotsBody, /Sitemap: https:\/\/roxx-thrift-marketplace\.onrender\.com\/sitemap\.xml/);

  const sitemap = await fetch(`${BASE}/sitemap.xml`);
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.headers.get('content-type'), /application\/xml/);
  const sitemapBody = await sitemap.text();
  assert.match(sitemapBody, /<urlset/);
  assert.match(sitemapBody, /<loc>https:\/\/roxx-thrift-marketplace\.onrender\.com\/<\/loc>/);

  const homepage = await fetch(BASE);
  const html = await homepage.text();
  assert.match(html, /rel="canonical" href="https:\/\/roxx-thrift-marketplace\.onrender\.com\/"/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /property="og:url"/);
  assert.match(html, /name="twitter:card"/);
  assert.match(html, /application\/ld\+json/);
});
