'use strict';

const state = {
  user: null,
  config: null,
  category: '',
  view: 'all', // all | mine | favourites
  listings: [],
  photoDataUrl: '',
  reportListingId: null
};

const $ = (selector) => document.querySelector(selector);
const grid = $('#listingsGrid');
const emptyState = $('#emptyState');
const toast = $('#toast');

const categoryIcons = {
  Tops: '👕',
  Dresses: '👗',
  'Jeans & Trousers': '👖',
  'Jackets & Hoodies': '🧥',
  'Ethnic Wear': '🥻',
  Shoes: '👟',
  Accessories: '👜',
  Kids: '🧒',
  Other: '♻️'
};

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function formatPrice(price) {
  return `₹${Number(price).toLocaleString('en-IN')}`;
}

function formatDate(value) {
  const date = new Date(`${value.replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return '';
  const days = Math.floor((Date.now() - date.getTime()) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days} days ago`;
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

let toastTimer;
function showToast(message) {
  toast.textContent = message;
  toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 3200);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function fillSelect(select, values, includeBlankLabel) {
  select.innerHTML = '';
  if (includeBlankLabel) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = includeBlankLabel;
    select.append(option);
  }
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    select.append(option);
  }
}

function updateAuthButton() {
  $('#authBtn').textContent = state.user ? `Logout (${state.user.name.split(' ')[0]})` : 'Login';
  $('#adminBtn').classList.toggle('hidden', !(state.user && state.user.isAdmin));
}

function openAuth(tab = 'login') {
  const dialog = $('#authDialog');
  const isLogin = tab === 'login';
  $('#loginForm').classList.toggle('hidden', !isLogin);
  $('#registerForm').classList.toggle('hidden', isLogin);
  $('#loginTab').classList.toggle('active', isLogin);
  $('#registerTab').classList.toggle('active', !isLogin);
  if (!dialog.open) dialog.showModal();
}

function requireLogin(action) {
  if (state.user) return true;
  showToast(`Please log in to ${action}.`);
  openAuth('login');
  return false;
}

function openSell() {
  if (!requireLogin('post an ad')) return;
  const dialog = $('#sellDialog');
  if (!dialog.open) dialog.showModal();
}

function currentFilters() {
  const params = new URLSearchParams();
  const query = $('#searchInput').value.trim();
  const city = $('#cityFilter').value.trim();
  const size = $('#sizeFilter').value;
  const condition = $('#conditionFilter').value;
  const maxPrice = $('#priceFilter').value;
  const sort = $('#sortFilter').value;

  if (query) params.set('q', query);
  if (state.category) params.set('category', state.category);
  if (city) params.set('city', city);
  if (size) params.set('size', size);
  if (condition) params.set('condition', condition);
  if (maxPrice) params.set('maxPrice', maxPrice);
  if (sort) params.set('sort', sort);
  if (state.view === 'mine') params.set('mine', '1');
  if (state.view === 'favourites') params.set('favourites', '1');
  return params;
}

function renderListings() {
  grid.innerHTML = state.listings.map((listing) => `
    <article class="card" data-id="${listing.id}" tabindex="0" aria-label="${escapeHtml(listing.title)}">
      ${listing.status === 'sold' ? '<span class="sold-badge">Sold</span>' : ''}
      <button class="favourite ${listing.isFavourite ? 'active' : ''}"
        data-favourite="${listing.id}" type="button"
        aria-label="${listing.isFavourite ? 'Remove from favourites' : 'Save to favourites'}">
        ${listing.isFavourite ? '♥' : '♡'}
      </button>
      <div class="card-media">
        ${listing.imageUrl
          ? `<img src="${escapeHtml(listing.imageUrl)}" alt="${escapeHtml(listing.title)}" loading="lazy">`
          : `<span aria-hidden="true">${categoryIcons[listing.category] || '👕'}</span>`}
      </div>
      <div class="card-body">
        <div class="price">${formatPrice(listing.price)}</div>
        <h3>${escapeHtml(listing.title)}</h3>
        <div class="meta">
          <span class="pill">Size ${escapeHtml(listing.size)}</span>
          <span class="pill">${escapeHtml(listing.condition)}</span>
          ${listing.brand ? `<span class="pill">${escapeHtml(listing.brand)}</span>` : ''}
        </div>
        <div class="location">
          <span>${escapeHtml([listing.area, listing.city].filter(Boolean).join(', '))}</span>
          <span>${formatDate(listing.createdAt)}</span>
        </div>
      </div>
    </article>
  `).join('');

  emptyState.classList.toggle('hidden', state.listings.length > 0);
  grid.classList.toggle('hidden', state.listings.length === 0);
  $('#resultsCount').textContent = state.listings.length === 1
    ? '1 listing found'
    : `${state.listings.length} listings found`;
}

async function loadListings() {
  $('#resultsCount').textContent = 'Loading listings…';
  try {
    const data = await api(`/api/listings?${currentFilters().toString()}`);
    state.listings = data.listings;
    renderListings();
  } catch (error) {
    state.listings = [];
    renderListings();
    showToast(error.message);
  }
}

function setView(view, title) {
  state.view = view;
  $('#resultsTitle').textContent = title;
  loadListings();
  $('#marketplace').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function contactLink(contact) {
  const digits = contact.replace(/\D/g, '');
  if (digits.length < 10) return '';
  const international = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${international}?text=${encodeURIComponent('Hi, I saw your clothing listing and I am interested.')}`;
}

function openDetail(listing) {
  const whatsapp = listing.contact ? contactLink(listing.contact) : '';
  $('#detailContent').innerHTML = `
    <div class="detail">
      <div class="detail-media">
        ${listing.imageUrl
          ? `<img src="${escapeHtml(listing.imageUrl)}" alt="${escapeHtml(listing.title)}">`
          : `<span aria-hidden="true">${categoryIcons[listing.category] || '👕'}</span>`}
      </div>
      <div>
        <div class="price">${formatPrice(listing.price)}</div>
        <h2>${escapeHtml(listing.title)}</h2>
        <div class="meta">
          <span class="pill">${escapeHtml(listing.category)}</span>
          <span class="pill">${escapeHtml(listing.audience)}</span>
          <span class="pill">Size ${escapeHtml(listing.size)}</span>
          <span class="pill">${escapeHtml(listing.condition)}</span>
          ${listing.brand ? `<span class="pill">${escapeHtml(listing.brand)}</span>` : ''}
          ${listing.status === 'sold' ? '<span class="pill">Sold</span>' : ''}
        </div>
        <p class="location">
          <span>📍 ${escapeHtml([listing.area, listing.city].filter(Boolean).join(', '))}</span>
          <span>${formatDate(listing.createdAt)}</span>
        </p>
        <p class="detail-description">${escapeHtml(listing.description)}</p>

        <div class="seller-box">
          <strong>Seller: ${escapeHtml(listing.sellerName)}</strong>
          <p>${listing.contact
            ? `Contact: ${escapeHtml(listing.contact)}`
            : 'The seller has not shared a public phone number.'}</p>
          <p>Meet in a public place and inspect the item before paying.</p>
        </div>

        <div class="detail-actions">
          ${whatsapp && listing.status === 'active'
            ? `<a class="primary-btn contact-link" href="${whatsapp}" target="_blank" rel="noopener">Chat on WhatsApp</a>`
            : ''}
          <button class="secondary-btn" data-detail-favourite="${listing.id}" type="button">
            ${listing.isFavourite ? '♥ Saved' : '♡ Save'}
          </button>
          ${listing.isOwner ? `
            <button class="secondary-btn" data-toggle-sold="${listing.id}" data-status="${listing.status}" type="button">
              ${listing.status === 'sold' ? 'Mark available' : 'Mark sold'}
            </button>
            <button class="danger-btn" data-delete-listing="${listing.id}" type="button">Delete ad</button>
          ` : `
            <button class="secondary-btn" data-report-listing="${listing.id}" type="button">⚠ Report ad</button>
          `}
          ${state.user && state.user.isAdmin && !listing.isOwner ? `
            <button class="danger-btn" data-admin-delete-listing="${listing.id}" type="button">🛡 Admin: delete ad</button>
          ` : ''}
        </div>
      </div>
    </div>
  `;
  const dialog = $('#detailDialog');
  if (!dialog.open) dialog.showModal();
}

async function toggleFavourite(id) {
  if (!requireLogin('save favourites')) return;
  try {
    const data = await api(`/api/listings/${id}/favourite`, { method: 'POST', body: '{}' });
    const listing = state.listings.find((item) => item.id === id);
    if (listing) listing.isFavourite = data.isFavourite;
    if (state.view === 'favourites' && !data.isFavourite) {
      state.listings = state.listings.filter((item) => item.id !== id);
    }
    renderListings();
    showToast(data.isFavourite ? 'Saved to favourites.' : 'Removed from favourites.');
    return data.isFavourite;
  } catch (error) {
    showToast(error.message);
    return null;
  }
}

function openReport(listingId) {
  if (!requireLogin('report an ad')) return;
  state.reportListingId = listingId;
  $('#reportForm').reset();
  $('#reportError').textContent = '';
  const dialog = $('#reportDialog');
  if (!dialog.open) dialog.showModal();
}

async function loadAdminReports() {
  const content = $('#adminContent');
  content.innerHTML = '<p class="hint">Loading reports…</p>';
  try {
    const data = await api('/api/admin/reports');
    if (!data.reports.length) {
      content.innerHTML = '<p class="hint">🎉 No open reports. All ads look fine.</p>';
      return;
    }
    content.innerHTML = `<div class="report-list">${data.reports.map((report) => `
      <article class="report-card">
        <div class="report-head">
          <strong>${escapeHtml(report.listingTitle)}</strong>
          <span class="price">${formatPrice(report.listingPrice)}</span>
        </div>
        <p class="report-reason">“${escapeHtml(report.reason)}”</p>
        <p class="report-meta">
          Reported by ${escapeHtml(report.reporterName)} (${escapeHtml(report.reporterEmail)})
          · ${formatDate(report.createdAt)}<br>
          Seller: ${escapeHtml(report.sellerName)} (${escapeHtml(report.sellerEmail)})
          ${report.sellerBanned ? '· <strong>banned</strong>' : ''}
          ${report.listingStatus === 'sold' ? '· marked sold' : ''}
        </p>
        <div class="detail-actions">
          <button class="danger-btn" data-admin-delete-listing="${report.listingId}" type="button">Delete ad</button>
          ${report.sellerBanned
            ? `<button class="secondary-btn" data-admin-unban-seller="${report.sellerId}" type="button">Unban seller</button>`
            : `<button class="secondary-btn" data-admin-ban-seller="${report.sellerId}" type="button">Ban seller</button>`}
          <button class="secondary-btn" data-admin-dismiss="${report.id}" type="button">Dismiss report</button>
        </div>
      </article>
    `).join('')}</div>`;
  } catch (error) {
    content.innerHTML = `<p class="form-error">${escapeHtml(error.message)}</p>`;
  }
}

function openAdmin() {
  const dialog = $('#adminDialog');
  if (!dialog.open) dialog.showModal();
  loadAdminReports();
}

async function handleAuth(form, path, errorElement) {
  errorElement.textContent = '';
  const values = Object.fromEntries(new FormData(form).entries());
  try {
    const data = await api(path, { method: 'POST', body: JSON.stringify(values) });
    state.user = data.user;
    updateAuthButton();
    $('#authDialog').close();
    form.reset();
    showToast(`Welcome, ${state.user.name.split(' ')[0]}!`);
    await loadListings();
  } catch (error) {
    errorElement.textContent = error.message;
  }
}

function resetPhoto() {
  state.photoDataUrl = '';
  $('#photoInput').value = '';
  $('#photoPreview').src = '';
  $('#photoPreview').classList.add('hidden');
  $('#photoLabel').textContent = '📷 Add a photo (JPG, PNG or WebP, under 3 MB)';
}

async function init() {
  const [config, me] = await Promise.all([
    api('/api/config'),
    api('/api/me')
  ]);
  state.config = config;
  state.user = me.user;
  document.title = `${config.siteName} — Buy & Sell Pre-loved Clothes`;
  $('#siteName').textContent = config.siteName;
  $('#footerSiteName').textContent = config.siteName;

  fillSelect($('#categorySelect'), config.categories);
  fillSelect($('#audienceSelect'), config.audiences);
  fillSelect($('#sizeSelect'), config.sizes);
  fillSelect($('#conditionSelect'), config.conditions);
  fillSelect($('#sizeFilter'), config.sizes, 'All sizes');
  fillSelect($('#conditionFilter'), config.conditions, 'Any condition');

  updateAuthButton();
  await loadListings();
}

$('#searchForm').addEventListener('submit', (event) => {
  event.preventDefault();
  state.view = 'all';
  $('#resultsTitle').textContent = 'Search results';
  loadListings();
  $('#marketplace').scrollIntoView({ behavior: 'smooth' });
});

document.querySelectorAll('.category').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.category').forEach((item) => item.classList.remove('active'));
    button.classList.add('active');
    state.category = button.dataset.category;
    state.view = 'all';
    $('#resultsTitle').textContent = state.category || 'Fresh recommendations';
    loadListings();
  });
});

for (const id of ['cityFilter', 'sizeFilter', 'conditionFilter', 'priceFilter', 'sortFilter']) {
  $(`#${id}`).addEventListener('change', loadListings);
}
let cityTimer;
$('#cityFilter').addEventListener('input', () => {
  clearTimeout(cityTimer);
  cityTimer = setTimeout(loadListings, 450);
});

$('#clearFiltersBtn').addEventListener('click', () => {
  $('#searchInput').value = '';
  $('#cityFilter').value = '';
  $('#sizeFilter').value = '';
  $('#conditionFilter').value = '';
  $('#priceFilter').value = '';
  $('#sortFilter').value = 'newest';
  state.category = '';
  state.view = 'all';
  document.querySelectorAll('.category').forEach((item) => {
    item.classList.toggle('active', item.dataset.category === '');
  });
  $('#resultsTitle').textContent = 'Fresh recommendations';
  loadListings();
});

$('#homeLink').addEventListener('click', (event) => {
  event.preventDefault();
  $('#clearFiltersBtn').click();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
$('#browseBtn').addEventListener('click', () => {
  $('#marketplace').scrollIntoView({ behavior: 'smooth' });
});
for (const id of ['sellBtn', 'heroSellBtn', 'emptySellBtn']) {
  $(`#${id}`).addEventListener('click', openSell);
}
$('#favouritesBtn').addEventListener('click', () => {
  if (requireLogin('see favourites')) setView('favourites', 'Your favourites');
});
$('#myListingsBtn').addEventListener('click', () => {
  if (requireLogin('see your ads')) setView('mine', 'Your ads');
});
$('#adminBtn').addEventListener('click', openAdmin);

$('#reportForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const reason = String(new FormData(form).get('reason') || '').trim();
  $('#reportError').textContent = '';
  try {
    const data = await api(`/api/listings/${state.reportListingId}/report`, {
      method: 'POST',
      body: JSON.stringify({ reason })
    });
    $('#reportDialog').close();
    form.reset();
    showToast(data.alreadyReported
      ? 'You already reported this ad. The admin will check it.'
      : 'Thanks! Report sent to the admin.');
  } catch (error) {
    $('#reportError').textContent = error.message;
  }
});

$('#adminContent').addEventListener('click', async (event) => {
  const deleteButton = event.target.closest('[data-admin-delete-listing]');
  const dismissButton = event.target.closest('[data-admin-dismiss]');
  const banButton = event.target.closest('[data-admin-ban-seller]');
  const unbanButton = event.target.closest('[data-admin-unban-seller]');
  try {
    if (deleteButton) {
      if (!window.confirm('Delete this reported ad permanently?')) return;
      await api(`/api/admin/listings/${deleteButton.dataset.adminDeleteListing}`, {
        method: 'DELETE', body: '{}'
      });
      showToast('Ad deleted.');
    } else if (dismissButton) {
      await api(`/api/admin/reports/${dismissButton.dataset.adminDismiss}/dismiss`, {
        method: 'POST', body: '{}'
      });
      showToast('Report dismissed.');
    } else if (banButton) {
      if (!window.confirm('Ban this seller? They will not be able to log in or post ads.')) return;
      await api(`/api/admin/users/${banButton.dataset.adminBanSeller}/ban`, {
        method: 'POST', body: JSON.stringify({ banned: true })
      });
      showToast('Seller banned.');
    } else if (unbanButton) {
      await api(`/api/admin/users/${unbanButton.dataset.adminUnbanSeller}/ban`, {
        method: 'POST', body: JSON.stringify({ banned: false })
      });
      showToast('Seller unbanned.');
    } else {
      return;
    }
    await loadAdminReports();
    await loadListings();
  } catch (error) {
    showToast(error.message);
  }
});

$('#authBtn').addEventListener('click', async () => {
  if (!state.user) return openAuth('login');
  try {
    await api('/api/auth/logout', { method: 'POST', body: '{}' });
    state.user = null;
    state.view = 'all';
    updateAuthButton();
    $('#resultsTitle').textContent = 'Fresh recommendations';
    showToast('Logged out.');
    await loadListings();
  } catch (error) {
    showToast(error.message);
  }
});
$('#loginTab').addEventListener('click', () => openAuth('login'));
$('#registerTab').addEventListener('click', () => openAuth('register'));
$('#loginForm').addEventListener('submit', (event) => {
  event.preventDefault();
  handleAuth(event.currentTarget, '/api/auth/login', $('#loginError'));
});
$('#registerForm').addEventListener('submit', (event) => {
  event.preventDefault();
  handleAuth(event.currentTarget, '/api/auth/register', $('#registerError'));
});

$('#photoInput').addEventListener('change', (event) => {
  const file = event.target.files[0];
  if (!file) return resetPhoto();
  if (file.size > 3 * 1024 * 1024) {
    showToast('Photo must be smaller than 3 MB.');
    return resetPhoto();
  }
  const reader = new FileReader();
  reader.onload = () => {
    state.photoDataUrl = String(reader.result || '');
    $('#photoPreview').src = state.photoDataUrl;
    $('#photoPreview').classList.remove('hidden');
    $('#photoLabel').textContent = `📷 ${file.name}`;
  };
  reader.readAsDataURL(file);
});

$('#sellForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const values = Object.fromEntries(new FormData(form).entries());
  values.price = Number(values.price);
  values.imageDataUrl = state.photoDataUrl;
  $('#sellError').textContent = '';
  button.disabled = true;
  button.textContent = 'Publishing…';
  try {
    await api('/api/listings', { method: 'POST', body: JSON.stringify(values) });
    form.reset();
    resetPhoto();
    $('#sellDialog').close();
    state.view = 'mine';
    $('#resultsTitle').textContent = 'Your ads';
    showToast('Your ad is live!');
    await loadListings();
    $('#marketplace').scrollIntoView({ behavior: 'smooth' });
  } catch (error) {
    $('#sellError').textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = 'Publish ad';
  }
});

grid.addEventListener('click', async (event) => {
  const favouriteButton = event.target.closest('[data-favourite]');
  if (favouriteButton) {
    event.stopPropagation();
    await toggleFavourite(Number(favouriteButton.dataset.favourite));
    return;
  }
  const card = event.target.closest('.card');
  if (!card) return;
  const listing = state.listings.find((item) => item.id === Number(card.dataset.id));
  if (listing) openDetail(listing);
});

grid.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const card = event.target.closest('.card');
  if (!card) return;
  event.preventDefault();
  const listing = state.listings.find((item) => item.id === Number(card.dataset.id));
  if (listing) openDetail(listing);
});

$('#detailContent').addEventListener('click', async (event) => {
  const favouriteButton = event.target.closest('[data-detail-favourite]');
  if (favouriteButton) {
    const id = Number(favouriteButton.dataset.detailFavourite);
    const result = await toggleFavourite(id);
    if (result !== null) {
      favouriteButton.textContent = result ? '♥ Saved' : '♡ Save';
    }
    return;
  }

  const soldButton = event.target.closest('[data-toggle-sold]');
  if (soldButton) {
    const id = Number(soldButton.dataset.toggleSold);
    const nextStatus = soldButton.dataset.status === 'sold' ? 'active' : 'sold';
    try {
      await api(`/api/listings/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus })
      });
      $('#detailDialog').close();
      showToast(nextStatus === 'sold' ? 'Marked as sold.' : 'Listing is available again.');
      await loadListings();
    } catch (error) {
      showToast(error.message);
    }
    return;
  }

  const deleteButton = event.target.closest('[data-delete-listing]');
  if (deleteButton) {
    const id = Number(deleteButton.dataset.deleteListing);
    if (!window.confirm('Delete this ad permanently?')) return;
    try {
      await api(`/api/listings/${id}`, { method: 'DELETE', body: '{}' });
      $('#detailDialog').close();
      showToast('Ad deleted.');
      await loadListings();
    } catch (error) {
      showToast(error.message);
    }
    return;
  }

  const reportButton = event.target.closest('[data-report-listing]');
  if (reportButton) {
    openReport(Number(reportButton.dataset.reportListing));
    return;
  }

  const adminDeleteButton = event.target.closest('[data-admin-delete-listing]');
  if (adminDeleteButton) {
    const id = Number(adminDeleteButton.dataset.adminDeleteListing);
    if (!window.confirm('Admin: delete this ad permanently?')) return;
    try {
      await api(`/api/admin/listings/${id}`, { method: 'DELETE', body: '{}' });
      $('#detailDialog').close();
      showToast('Ad deleted by admin.');
      await loadListings();
    } catch (error) {
      showToast(error.message);
    }
  }
});

init().catch((error) => {
  $('#resultsCount').textContent = 'Could not load the marketplace.';
  showToast(error.message);
});
