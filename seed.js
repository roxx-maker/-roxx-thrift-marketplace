'use strict';

/*
  Optional demo data for local testing.
  Do not run this on your real public website unless you want sample listings.
*/

const crypto = require('node:crypto');
const { db } = require('./server');

const demoEmail = 'demo@example.com';
const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(demoEmail);
if (existing) {
  console.log('Demo data already exists. Nothing changed.');
  process.exit(0);
}

const salt = crypto.randomBytes(16).toString('hex');
const passwordHash = `${salt}:${crypto.scryptSync('demo-password-change-me', salt, 64).toString('hex')}`;
const user = db.prepare(
  'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)'
).run('Demo Seller', demoEmail, passwordHash);

const listings = [
  ['Black denim jacket — barely used', 'Jackets & Hoodies', 'Unisex', 'M', 'Excellent', '', 799, 'Kochi', 'MG Road', 'Sample listing. Sturdy black denim jacket with all buttons intact. Pickup preferred.'],
  ['Floral summer dress', 'Dresses', 'Women', 'S', 'Like New', '', 549, 'Bengaluru', 'Indiranagar', 'Sample listing. Light floral dress worn once for a photo. No stains or damage.'],
  ['Blue straight-fit jeans', 'Jeans & Trousers', 'Men', 'L', 'Good', '', 449, 'Mumbai', 'Andheri West', 'Sample listing. Comfortable straight-fit jeans with normal signs of use.'],
  ['Embroidered kurta set', 'Ethnic Wear', 'Women', 'M', 'Excellent', '', 999, 'Delhi', 'Lajpat Nagar', 'Sample listing. Festive kurta set, freshly washed and ready to wear.'],
  ['White sneakers', 'Shoes', 'Unisex', 'Other', 'Good', '', 699, 'Chennai', 'Anna Nagar', 'Sample listing. Clean white sneakers. Please confirm shoe size with the seller.'],
  ['Oversized graphic tee', 'Tops', 'Unisex', 'XL', 'Good', '', 299, 'Hyderabad', 'Hitech City', 'Sample listing. Soft oversized tee with a vintage-style graphic print.']
];

const insert = db.prepare(`
  INSERT INTO listings (
    seller_id, title, category, audience, size, condition, brand,
    price, city, area, description, contact, image_url
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '')
`);

for (const listing of listings) {
  insert.run(Number(user.lastInsertRowid), ...listing);
}

console.log(`Added ${listings.length} sample listings.`);
console.log('Demo login: demo@example.com / demo-password-change-me');
