'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(ROOT, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PORT = Number(process.env.PORT || 3000);
const SITE_NAME = process.env.SITE_NAME || 'Roxx Thrift';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
// Comma-separated list of admin emails, e.g. ADMIN_EMAILS="you@example.com,helper@example.com"
const ADMIN_EMAILS = new Set(
  String(process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
);

function isAdmin(user) {
  return Boolean(user && ADMIN_EMAILS.has(String(user.email || '').toLowerCase()));
}

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'marketplace.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS listings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    audience TEXT NOT NULL,
    size TEXT NOT NULL,
    condition TEXT NOT NULL,
    brand TEXT NOT NULL DEFAULT '',
    price INTEGER NOT NULL,
    city TEXT NOT NULL,
    area TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL,
    contact TEXT NOT NULL DEFAULT '',
    image_url TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'sold')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS favourites (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, listing_id)
  );

  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    resolved_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_listings_status_created
    ON listings(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_listings_seller
    ON listings(seller_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_sessions_user
    ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_reports_status_created
    ON reports(status, created_at DESC);
  -- One open report per user per listing (dismissed reports do not block re-reporting).
  CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_one_open_per_user
    ON reports(reporter_id, listing_id) WHERE status = 'open';
`);

// Migration for databases created before the ban feature existed.
const userColumns = db.prepare('PRAGMA table_info(users)').all();
if (!userColumns.some((column) => column.name === 'is_banned')) {
  db.exec('ALTER TABLE users ADD COLUMN is_banned INTEGER NOT NULL DEFAULT 0');
}

const CATEGORIES = [
  'Tops', 'Dresses', 'Jeans & Trousers', 'Jackets & Hoodies',
  'Ethnic Wear', 'Shoes', 'Accessories', 'Kids', 'Other'
];
const AUDIENCES = ['Women', 'Men', 'Kids', 'Unisex'];
const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'Free Size', 'Other'];
const CONDITIONS = ['Like New', 'Excellent', 'Good', 'Fair'];

const rateBuckets = new Map();

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"
  );
  if (IS_PRODUCTION) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function clientIp(req) {
  if (process.env.TRUST_PROXY === 'true') {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

function rateLimit(req, key, limit, windowMs) {
  const bucketKey = `${key}:${clientIp(req)}`;
  const now = Date.now();
  const bucket = rateBuckets.get(bucketKey);
  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0) {
      cookies[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return cookies;
}

function sessionCookie(token, maxAgeSeconds) {
  const secure = IS_PRODUCTION || process.env.COOKIE_SECURE === 'true';
  return [
    `session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
    secure ? 'Secure' : ''
  ].filter(Boolean).join('; ');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const maxAge = 60 * 60 * 24 * 30;
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'
  ).run(hashToken(token), userId, Date.now() + maxAge * 1000);
  res.setHeader('Set-Cookie', sessionCookie(token, maxAge));
}

function currentUser(req) {
  const token = parseCookies(req).session;
  if (!token) return null;
  const row = db.prepare(`
    SELECT users.id, users.name, users.email
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
      AND users.is_banned = 0
  `).get(hashToken(token), Date.now());
  return row || null;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, expectedHex] = String(stored).split(':');
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 5 * 1024 * 1024) {
      const error = new Error('Request is too large. Please use a smaller photo.');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('Invalid request data.');
    error.status = 400;
    throw error;
  }
}

function cleanText(value, maxLength) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, maxLength);
}

function cleanLongText(value, maxLength) {
  return String(value ?? '').trim().slice(0, maxLength);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function publicUser(user) {
  return user
    ? { id: user.id, name: user.name, email: user.email, isAdmin: isAdmin(user) }
    : null;
}

function listingRowToJson(row, user) {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    audience: row.audience,
    size: row.size,
    condition: row.condition,
    brand: row.brand,
    price: row.price,
    city: row.city,
    area: row.area,
    description: row.description,
    contact: row.contact,
    imageUrl: row.image_url,
    status: row.status,
    sellerId: row.seller_id,
    sellerName: row.seller_name,
    createdAt: row.created_at,
    isOwner: Boolean(user && user.id === row.seller_id),
    isFavourite: Boolean(row.is_favourite)
  };
}

function getListing(id, user) {
  const row = db.prepare(`
    SELECT listings.*, users.name AS seller_name,
      CASE WHEN favourites.user_id IS NULL THEN 0 ELSE 1 END AS is_favourite
    FROM listings
    JOIN users ON users.id = listings.seller_id
    LEFT JOIN favourites
      ON favourites.listing_id = listings.id AND favourites.user_id = ?
    WHERE listings.id = ?
  `).get(user ? user.id : 0, id);
  return row ? listingRowToJson(row, user) : null;
}

function saveImage(dataUrl) {
  if (!dataUrl) return '';
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) {
    const error = new Error('Photo must be a JPG, PNG or WebP image.');
    error.status = 400;
    throw error;
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > 3 * 1024 * 1024) {
    const error = new Error('Photo must be smaller than 3 MB.');
    error.status = 400;
    throw error;
  }

  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
  const isPng = buffer.subarray(0, 8).equals(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  );
  const isWebp = buffer.subarray(0, 4).toString() === 'RIFF'
    && buffer.subarray(8, 12).toString() === 'WEBP';
  const typeMatches = (match[1] === 'jpeg' && isJpeg)
    || (match[1] === 'png' && isPng)
    || (match[1] === 'webp' && isWebp);
  if (!typeMatches) {
    const error = new Error('That photo file does not look valid.');
    error.status = 400;
    throw error;
  }

  const extension = match[1] === 'jpeg' ? 'jpg' : match[1];
  const filename = `${Date.now()}-${crypto.randomBytes(12).toString('hex')}.${extension}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buffer);
  return `/uploads/${filename}`;
}

function deleteUploadedImage(imageUrl) {
  if (!imageUrl || !imageUrl.startsWith('/uploads/')) return;
  const filename = path.basename(imageUrl);
  const filePath = path.join(UPLOAD_DIR, filename);
  if (filePath.startsWith(UPLOAD_DIR)) {
    fs.rmSync(filePath, { force: true });
  }
}

function validateListingInput(body) {
  const listing = {
    title: cleanText(body.title, 90),
    category: cleanText(body.category, 40),
    audience: cleanText(body.audience, 20),
    size: cleanText(body.size, 20),
    condition: cleanText(body.condition, 20),
    brand: cleanText(body.brand, 50),
    price: Number(body.price),
    city: cleanText(body.city, 60),
    area: cleanText(body.area, 60),
    description: cleanLongText(body.description, 1200),
    contact: cleanText(body.contact, 30)
  };

  if (listing.title.length < 3) return { error: 'Please enter a clear title.' };
  if (!CATEGORIES.includes(listing.category)) return { error: 'Please choose a category.' };
  if (!AUDIENCES.includes(listing.audience)) return { error: 'Please choose who it is for.' };
  if (!SIZES.includes(listing.size)) return { error: 'Please choose a size.' };
  if (!CONDITIONS.includes(listing.condition)) return { error: 'Please choose the condition.' };
  if (!Number.isInteger(listing.price) || listing.price < 1 || listing.price > 1000000) {
    return { error: 'Price must be between ₹1 and ₹10,00,000.' };
  }
  if (listing.city.length < 2) return { error: 'Please enter your city.' };
  if (listing.description.length < 10) {
    return { error: 'Please add a short description (at least 10 characters).' };
  }
  if (listing.contact && !/^[+()\-\s\d]{7,20}$/.test(listing.contact)) {
    return { error: 'Please enter a valid phone or WhatsApp number, or leave it blank.' };
  }
  return { listing };
}

function requireUser(req, res) {
  const user = currentUser(req);
  if (!user) {
    sendError(res, 401, 'Please log in first.');
    return null;
  }
  return user;
}

function requireAdmin(req, res) {
  const user = requireUser(req, res);
  if (!user) return null;
  if (!isAdmin(user)) {
    sendError(res, 403, 'Admins only.');
    return null;
  }
  return user;
}

function checkOrigin(req, res) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    if (new URL(origin).host === req.headers.host) return true;
  } catch {
    // Fall through to the error below.
  }
  sendError(res, 403, 'Request blocked.');
  return false;
}

async function handleApi(req, res, url) {
  const user = currentUser(req);

  if (req.method === 'GET' && url.pathname === '/api/config') {
    return sendJson(res, 200, {
      siteName: SITE_NAME,
      categories: CATEGORIES,
      audiences: AUDIENCES,
      sizes: SIZES,
      conditions: CONDITIONS
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/me') {
    return sendJson(res, 200, { user: publicUser(user) });
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/register') {
    if (!rateLimit(req, 'register', 10, 60 * 60 * 1000)) {
      return sendError(res, 429, 'Too many attempts. Please try again later.');
    }
    const body = await readJson(req);
    const name = cleanText(body.name, 60);
    const email = cleanText(body.email, 254).toLowerCase();
    const password = String(body.password || '');
    if (name.length < 2) return sendError(res, 400, 'Please enter your name.');
    if (!isValidEmail(email)) return sendError(res, 400, 'Please enter a valid email.');
    if (password.length < 8) {
      return sendError(res, 400, 'Password must be at least 8 characters.');
    }
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) return sendError(res, 409, 'An account with this email already exists.');

    const result = db.prepare(
      'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)'
    ).run(name, email, hashPassword(password));
    const newUser = { id: Number(result.lastInsertRowid), name, email };
    createSession(res, newUser.id);
    return sendJson(res, 201, { user: publicUser(newUser) });
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/login') {
    if (!rateLimit(req, 'login', 20, 15 * 60 * 1000)) {
      return sendError(res, 429, 'Too many attempts. Please try again later.');
    }
    const body = await readJson(req);
    const email = cleanText(body.email, 254).toLowerCase();
    const password = String(body.password || '');
    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!row || !verifyPassword(password, row.password_hash)) {
      return sendError(res, 401, 'Email or password is incorrect.');
    }
    if (row.is_banned) {
      return sendError(res, 403, 'This account has been banned by the admin.');
    }
    createSession(res, row.id);
    return sendJson(res, 200, { user: publicUser(row) });
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
    const token = parseCookies(req).session;
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
    res.setHeader('Set-Cookie', sessionCookie('', 0));
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET' && url.pathname === '/api/listings') {
    const mine = url.searchParams.get('mine') === '1';
    const favouritesOnly = url.searchParams.get('favourites') === '1';
    if ((mine || favouritesOnly) && !user) {
      return sendError(res, 401, 'Please log in first.');
    }

    const where = [];
    const params = [user ? user.id : 0];

    if (mine) {
      where.push('listings.seller_id = ?');
      params.push(user.id);
    } else {
      where.push("listings.status = 'active'");
      where.push('users.is_banned = 0');
    }
    if (favouritesOnly) where.push('favourites.user_id IS NOT NULL');

    const query = cleanText(url.searchParams.get('q'), 80);
    if (query) {
      const escaped = query.replace(/[\\%_]/g, '\\$&');
      where.push(`(
        listings.title LIKE ? ESCAPE '\\'
        OR listings.brand LIKE ? ESCAPE '\\'
        OR listings.category LIKE ? ESCAPE '\\'
        OR listings.city LIKE ? ESCAPE '\\'
        OR listings.description LIKE ? ESCAPE '\\'
      )`);
      const pattern = `%${escaped}%`;
      params.push(pattern, pattern, pattern, pattern, pattern);
    }

    for (const [param, column, allowed] of [
      ['category', 'category', CATEGORIES],
      ['audience', 'audience', AUDIENCES],
      ['size', 'size', SIZES],
      ['condition', 'condition', CONDITIONS]
    ]) {
      const value = url.searchParams.get(param);
      if (value && allowed.includes(value)) {
        where.push(`listings.${column} = ?`);
        params.push(value);
      }
    }

    const city = cleanText(url.searchParams.get('city'), 60);
    if (city) {
      where.push('listings.city LIKE ?');
      params.push(`%${city.replace(/[\\%_]/g, '\\$&')}%`);
    }

    const maxPrice = Number(url.searchParams.get('maxPrice'));
    if (Number.isFinite(maxPrice) && maxPrice > 0) {
      where.push('listings.price <= ?');
      params.push(Math.floor(maxPrice));
    }

    const sort = url.searchParams.get('sort');
    const orderBy = sort === 'price_asc'
      ? 'listings.price ASC, listings.created_at DESC'
      : sort === 'price_desc'
        ? 'listings.price DESC, listings.created_at DESC'
        : 'listings.created_at DESC, listings.id DESC';

    const rows = db.prepare(`
      SELECT listings.*, users.name AS seller_name,
        CASE WHEN favourites.user_id IS NULL THEN 0 ELSE 1 END AS is_favourite
      FROM listings
      JOIN users ON users.id = listings.seller_id
      LEFT JOIN favourites
        ON favourites.listing_id = listings.id AND favourites.user_id = ?
      WHERE ${where.join(' AND ')}
      ORDER BY ${orderBy}
      LIMIT 100
    `).all(...params);

    return sendJson(res, 200, {
      listings: rows.map((row) => listingRowToJson(row, user))
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/listings') {
    const seller = requireUser(req, res);
    if (!seller) return;
    if (!rateLimit(req, 'post-listing', 30, 60 * 60 * 1000)) {
      return sendError(res, 429, 'Too many listings posted. Please try again later.');
    }
    const body = await readJson(req);
    const { listing, error } = validateListingInput(body);
    if (error) return sendError(res, 400, error);

    let imageUrl = '';
    try {
      imageUrl = saveImage(body.imageDataUrl || '');
      const result = db.prepare(`
        INSERT INTO listings (
          seller_id, title, category, audience, size, condition, brand,
          price, city, area, description, contact, image_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        seller.id, listing.title, listing.category, listing.audience,
        listing.size, listing.condition, listing.brand, listing.price,
        listing.city, listing.area, listing.description, listing.contact, imageUrl
      );
      return sendJson(res, 201, {
        listing: getListing(Number(result.lastInsertRowid), seller)
      });
    } catch (caught) {
      deleteUploadedImage(imageUrl);
      throw caught;
    }
  }

  const listingMatch = /^\/api\/listings\/(\d+)$/.exec(url.pathname);
  if (listingMatch) {
    const id = Number(listingMatch[1]);

    if (req.method === 'GET') {
      const listing = getListing(id, user);
      if (!listing) return sendError(res, 404, 'Listing not found.');
      return sendJson(res, 200, { listing });
    }

    if (req.method === 'PATCH' || req.method === 'DELETE') {
      const owner = requireUser(req, res);
      if (!owner) return;
      const row = db.prepare('SELECT * FROM listings WHERE id = ?').get(id);
      if (!row) return sendError(res, 404, 'Listing not found.');
      if (row.seller_id !== owner.id) {
        return sendError(res, 403, 'You can only change your own listings.');
      }

      if (req.method === 'DELETE') {
        db.prepare('DELETE FROM listings WHERE id = ?').run(id);
        deleteUploadedImage(row.image_url);
        return sendJson(res, 200, { ok: true });
      }

      const body = await readJson(req);
      if (!['active', 'sold'].includes(body.status)) {
        return sendError(res, 400, 'Status must be active or sold.');
      }
      db.prepare(
        "UPDATE listings SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).run(body.status, id);
      return sendJson(res, 200, { listing: getListing(id, owner) });
    }
  }

  const favouriteMatch = /^\/api\/listings\/(\d+)\/favourite$/.exec(url.pathname);
  if (favouriteMatch && req.method === 'POST') {
    const account = requireUser(req, res);
    if (!account) return;
    const id = Number(favouriteMatch[1]);
    const exists = db.prepare('SELECT id FROM listings WHERE id = ?').get(id);
    if (!exists) return sendError(res, 404, 'Listing not found.');

    const already = db.prepare(
      'SELECT 1 FROM favourites WHERE user_id = ? AND listing_id = ?'
    ).get(account.id, id);
    if (already) {
      db.prepare(
        'DELETE FROM favourites WHERE user_id = ? AND listing_id = ?'
      ).run(account.id, id);
      return sendJson(res, 200, { isFavourite: false });
    }
    db.prepare(
      'INSERT INTO favourites (user_id, listing_id) VALUES (?, ?)'
    ).run(account.id, id);
    return sendJson(res, 200, { isFavourite: true });
  }

  const reportMatch = /^\/api\/listings\/(\d+)\/report$/.exec(url.pathname);
  if (reportMatch && req.method === 'POST') {
    const reporter = requireUser(req, res);
    if (!reporter) return;
    if (!rateLimit(req, 'report-listing', 20, 60 * 60 * 1000)) {
      return sendError(res, 429, 'Too many reports. Please try again later.');
    }
    const id = Number(reportMatch[1]);
    const listing = db.prepare('SELECT id, seller_id FROM listings WHERE id = ?').get(id);
    if (!listing) return sendError(res, 404, 'Listing not found.');
    if (listing.seller_id === reporter.id) {
      return sendError(res, 400, 'You cannot report your own ad.');
    }
    const body = await readJson(req);
    const reason = String(body.reason ?? '').trim();
    if (reason.length < 5 || reason.length > 500) {
      return sendError(res, 400, 'Please give a short reason (5 to 500 characters).');
    }
    const existing = db.prepare(
      "SELECT id FROM reports WHERE reporter_id = ? AND listing_id = ? AND status = 'open'"
    ).get(reporter.id, id);
    if (existing) {
      return sendJson(res, 200, { ok: true, alreadyReported: true, reportId: existing.id });
    }
    const result = db.prepare(
      'INSERT INTO reports (listing_id, reporter_id, reason) VALUES (?, ?, ?)'
    ).run(id, reporter.id, reason);
    return sendJson(res, 201, {
      ok: true,
      alreadyReported: false,
      reportId: Number(result.lastInsertRowid)
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/reports') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const rows = db.prepare(`
      SELECT reports.id, reports.reason, reports.created_at,
        listings.id AS listing_id, listings.title AS listing_title,
        listings.price AS listing_price, listings.status AS listing_status,
        seller.id AS seller_id, seller.name AS seller_name, seller.email AS seller_email,
        seller.is_banned AS seller_banned,
        reporter.name AS reporter_name, reporter.email AS reporter_email
      FROM reports
      JOIN listings ON listings.id = reports.listing_id
      JOIN users AS seller ON seller.id = listings.seller_id
      JOIN users AS reporter ON reporter.id = reports.reporter_id
      WHERE reports.status = 'open'
      ORDER BY reports.created_at DESC, reports.id DESC
      LIMIT 200
    `).all();
    return sendJson(res, 200, {
      reports: rows.map((row) => ({
        id: row.id,
        reason: row.reason,
        createdAt: row.created_at,
        listingId: row.listing_id,
        listingTitle: row.listing_title,
        listingPrice: row.listing_price,
        listingStatus: row.listing_status,
        sellerId: row.seller_id,
        sellerName: row.seller_name,
        sellerEmail: row.seller_email,
        sellerBanned: Boolean(row.seller_banned),
        reporterName: row.reporter_name,
        reporterEmail: row.reporter_email
      }))
    });
  }

  const dismissMatch = /^\/api\/admin\/reports\/(\d+)\/dismiss$/.exec(url.pathname);
  if (dismissMatch && req.method === 'POST') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const result = db.prepare(`
      UPDATE reports
      SET status = 'dismissed', resolved_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'open'
    `).run(Number(dismissMatch[1]));
    if (!result.changes) return sendError(res, 404, 'Open report not found.');
    return sendJson(res, 200, { ok: true });
  }

  const adminDeleteMatch = /^\/api\/admin\/listings\/(\d+)$/.exec(url.pathname);
  if (adminDeleteMatch && req.method === 'DELETE') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const id = Number(adminDeleteMatch[1]);
    const row = db.prepare('SELECT image_url FROM listings WHERE id = ?').get(id);
    if (!row) return sendError(res, 404, 'Listing not found.');
    // Reports and favourites for this listing are removed by ON DELETE CASCADE.
    db.prepare('DELETE FROM listings WHERE id = ?').run(id);
    deleteUploadedImage(row.image_url);
    return sendJson(res, 200, { ok: true });
  }

  const banMatch = /^\/api\/admin\/users\/(\d+)\/ban$/.exec(url.pathname);
  if (banMatch && req.method === 'POST') {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const id = Number(banMatch[1]);
    const body = await readJson(req);
    const banned = body.banned !== false;
    const target = db.prepare('SELECT id, email FROM users WHERE id = ?').get(id);
    if (!target) return sendError(res, 404, 'User not found.');
    if (target.id === admin.id) {
      return sendError(res, 400, 'You cannot ban yourself.');
    }
    if (banned && isAdmin(target)) {
      return sendError(res, 400, 'You cannot ban another admin.');
    }
    db.prepare('UPDATE users SET is_banned = ? WHERE id = ?').run(banned ? 1 : 0, id);
    if (banned) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }
    return sendJson(res, 200, { ok: true, banned });
  }

  return sendError(res, 404, 'Not found.');
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8'
};

function serveFile(res, filePath, cacheControl = 'public, max-age=3600') {
  const extension = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[extension] || 'application/octet-stream',
    'Cache-Control': cacheControl
  });
  fs.createReadStream(filePath).pipe(res);
}

function serveStatic(req, res, url) {
  if (url.pathname.startsWith('/uploads/')) {
    const filename = path.basename(decodeURIComponent(url.pathname));
    const filePath = path.join(UPLOAD_DIR, filename);
    if (!filePath.startsWith(UPLOAD_DIR) || !fs.existsSync(filePath)) {
      return sendError(res, 404, 'Photo not found.');
    }
    return serveFile(res, filePath, 'public, max-age=31536000, immutable');
  }

  const requested = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  const filePath = path.normalize(path.join(PUBLIC_DIR, requested));
  if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath)
      && fs.statSync(filePath).isFile()) {
    return serveFile(res, filePath, requested === '/index.html' ? 'no-cache' : undefined);
  }

  // Single-page app fallback for clean URLs.
  return serveFile(res, path.join(PUBLIC_DIR, 'index.html'), 'no-cache');
}

const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (url.pathname === '/healthz') {
      return sendJson(res, 200, { ok: true, siteName: SITE_NAME });
    }

    if (url.pathname.startsWith('/api/')) {
      if (!['GET', 'HEAD'].includes(req.method) && !checkOrigin(req, res)) return;
      return await handleApi(req, res, url);
    }

    if (!['GET', 'HEAD'].includes(req.method)) {
      return sendError(res, 405, 'Method not allowed.');
    }
    return serveStatic(req, res, url);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) {
      return sendError(res, error.status || 500, error.status ? error.message : 'Something went wrong.');
    }
    res.end();
  }
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`${SITE_NAME} is running at http://localhost:${PORT}`);
    console.log(`Data folder: ${DATA_DIR}`);
  });
}

module.exports = { server, db };
