(() => {
  'use strict';

  const CART_KEY = 'wk_shoes_cart_v1';
  const state = {
    settings: {},
    categories: [],
    products: [],
    districts: [],
    cart: loadCart(),
    filters: {
      categoryId: 'ALL',
      search: '',
      size: '',
      maxPrice: '',
      sort: 'featured'
    },
    selectedSizes: {} // productId -> chosen size
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatRs(amount) {
    const n = Number(amount) || 0;
    return 'Rs. ' + n.toLocaleString('en-US');
  }

  function showToast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2800);
  }

  function loadCart() {
    try {
      const raw = localStorage.getItem(CART_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveCart() {
    localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
    renderCart();
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  async function loadStore() {
    try {
      const data = await api('/api/store');
      state.settings = data.settings || {};
      state.categories = data.categories || [];
      state.products = data.products || [];
      state.districts = data.districts || [];
      syncCartWithStock();
      hydrateBranding();
      populateSizeFilter();
      renderCategories();
      renderProducts();
      renderCart();
    } catch (err) {
      console.error(err);
      $('#productGrid').innerHTML = `<div class="empty-state">Could not load WK Shoes store catalog. ${esc(err.message)}</div>`;
    }
  }

  function syncCartWithStock() {
    const byId = new Map(state.products.map(p => [p.id, p]));
    let changed = false;
    const cleaned = [];
    for (const item of state.cart) {
      const prod = byId.get(item.productId);
      if (!prod) {
        changed = true;
        continue;
      }
      const avail = Number((prod.sizes || {})[item.size] || 0);
      if (avail <= 0) {
        changed = true;
        continue;
      }
      const clampedQty = Math.min(item.qty, avail);
      if (clampedQty !== item.qty) changed = true;
      cleaned.push({ ...item, qty: clampedQty });
    }
    state.cart = cleaned;
    if (changed) {
      localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
    }
  }

  function hydrateBranding() {
    const s = state.settings;
    const waLocal = s.whatsappLocal || '0767462070';
    const waIntl = s.whatsappIntl || '94767462070';
    const waBase = `https://wa.me/${waIntl}`;

    $('#topbarWhatsapp').textContent = waLocal;
    $('#heroWaNum').textContent = waLocal;
    $('#bannerWaNumber').textContent = waLocal;
    $('#footerWaNum').textContent = waLocal;
    $('#footerWaBottom').textContent = waLocal;
    $('#footerEmail').textContent = s.email || 'orders@wkshoes.lk';
    $('#footerAddress').textContent = s.address || 'Colombo, Sri Lanka';
    $('#footerTagline').textContent = s.tagline || 'Quality footwear delivered across Sri Lanka.';

    $('#heroWaLink').href = `${waBase}?text=${encodeURIComponent('Hello WK Shoes! I would like to inquire about ordering shoes.')}`;
    $('#bannerWaLink').href = `${waBase}?text=${encodeURIComponent('Hello WK Shoes! Can you help me pick the right shoe size?')}`;
    $('#floatingWaBtn').href = `${waBase}?text=${encodeURIComponent('Hello WK Shoes! I have a question about your shoes.')}`;

    if (s.heroHeadline) {
      const words = s.heroHeadline.split(' ');
      if (words.length >= 4) {
        const mid = Math.floor(words.length / 2);
        $('#heroHeadline').innerHTML = `${esc(words.slice(0, mid).join(' '))} <span class="accent">${esc(words[mid])}</span> ${esc(words.slice(mid + 1).join(' '))}`;
      } else {
        $('#heroHeadline').textContent = s.heroHeadline;
      }
    }
    if (s.heroSubheadline) {
      $('#heroSubheadline').textContent = s.heroSubheadline;
    }

    const colFee = Number(s.colomboDeliveryFee ?? 350);
    const outFee = Number(s.outstationDeliveryFee ?? 500);
    const freeTh = Number(s.freeDeliveryThreshold ?? 0);
    $('#deliverySummaryTrust').textContent =
      `Colombo ${formatRs(colFee)} • Islandwide ${formatRs(outFee)}` + (freeTh > 0 ? ` • Free > ${formatRs(freeTh)}` : '');
    $('#cartDeliveryHint').textContent = `${formatRs(colFee)} – ${formatRs(outFee)}`;

    // Featured hero showcase
    const feat = state.products.find(p => p.featured && p.totalStock > 0) || state.products[0];
    if (feat) {
      const img = (feat.images && feat.images[0]) || '/assets/products/sneaker-black-gold.jpg';
      $('#heroFeatureImg').src = img;
      $('#heroFeatureImg').alt = feat.name;
      $('#heroFeatureName').textContent = feat.name;
      $('#heroFeaturePrice').textContent = formatRs(feat.sellingPrice);
      $('#heroFeatureBadge').textContent = feat.featured ? 'Featured Drop' : 'Best Seller';
      $('#heroFeatureBtn').onclick = () => openProductDetail(feat.id);
    }

    // Footer categories
    $('#footerCategories').innerHTML = state.categories
      .map(c => `<li><a href="#shop" data-footer-cat="${esc(c.id)}">${esc(c.name)}</a></li>`)
      .join('');
    $$('[data-footer-cat]').forEach(a => {
      a.addEventListener('click', () => {
        state.filters.categoryId = a.dataset.footerCat;
        renderCategories();
        renderProducts();
      });
    });
  }

  function populateSizeFilter() {
    const sizeSet = new Set();
    for (const p of state.products) {
      for (const [sz, qty] of Object.entries(p.sizes || {})) {
        if (Number(qty) > 0) sizeSet.add(sz);
      }
    }
    const sorted = Array.from(sizeSet).sort((a, b) => {
      const na = parseFloat(a), nb = parseFloat(b);
      if (!isNaN(na) && !isNaN(nb)) return na - nb;
      return a.localeCompare(b);
    });
    const sel = $('#sizeFilter');
    const prev = state.filters.size;
    sel.innerHTML = `<option value="">All Sizes</option>` +
      sorted.map(sz => `<option value="${esc(sz)}">Size ${esc(sz)}</option>`).join('');
    sel.value = prev;
  }

  function renderCategories() {
    const counts = {};
    for (const p of state.products) {
      counts[p.categoryId] = (counts[p.categoryId] || 0) + 1;
    }
    const pills = [
      `<button type="button" class="cat-pill ${state.filters.categoryId === 'ALL' ? 'active' : ''}" data-cat="ALL">
        All Footwear <span class="count">${state.products.length}</span>
      </button>`
    ];
    for (const c of state.categories) {
      const cnt = counts[c.id] || 0;
      pills.push(`
        <button type="button" class="cat-pill ${state.filters.categoryId === c.id ? 'active' : ''}" data-cat="${esc(c.id)}">
          ${esc(c.name)} <span class="count">${cnt}</span>
        </button>
      `);
    }
    const strip = $('#categoryStrip');
    strip.innerHTML = pills.join('');
    $$('.cat-pill', strip).forEach(btn => {
      btn.addEventListener('click', () => {
        state.filters.categoryId = btn.dataset.cat;
        renderCategories();
        renderProducts();
      });
    });
  }

  function getFilteredProducts() {
    const f = state.filters;
    const q = f.search.trim().toLowerCase();
    const maxP = f.maxPrice ? Number(f.maxPrice) : null;

    const list = state.products.filter(p => {
      if (f.categoryId !== 'ALL' && p.categoryId !== f.categoryId) return false;
      if (q) {
        const hay = `${p.name} ${p.brand} ${p.color} ${p.sku} ${p.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (f.size) {
        const qty = Number((p.sizes || {})[f.size] || 0);
        if (qty <= 0) return false;
      }
      if (maxP !== null && Number(p.sellingPrice) > maxP) return false;
      return true;
    });

    if (f.sort === 'price-asc') {
      list.sort((a, b) => Number(a.sellingPrice) - Number(b.sellingPrice));
    } else if (f.sort === 'price-desc') {
      list.sort((a, b) => Number(b.sellingPrice) - Number(a.sellingPrice));
    } else if (f.sort === 'newest') {
      list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    } else {
      list.sort((a, b) => {
        if (Boolean(b.featured) !== Boolean(a.featured)) return b.featured ? 1 : -1;
        return Number(b.totalStock > 0) - Number(a.totalStock > 0);
      });
    }
    return list;
  }

  function renderProducts() {
    const catMap = new Map(state.categories.map(c => [c.id, c.name]));
    const items = getFilteredProducts();
    $('#catalogCountLabel').textContent = `${items.length} style${items.length === 1 ? '' : 's'} shown`;

    const grid = $('#productGrid');
    if (items.length === 0) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">
        <h3>No matching footwear found</h3>
        <p>Try clearing your search or choosing another size/category.</p>
      </div>`;
      return;
    }

    grid.innerHTML = items.map(p => {
      const img = (p.images && p.images[0]) || '/assets/products/sneaker-black-gold.jpg';
      const compare = Number(p.compareAtPrice || 0);
      const price = Number(p.sellingPrice || 0);
      const discountPct = compare > price ? Math.round(((compare - price) / compare) * 100) : 0;
      const sizeEntries = Object.entries(p.sizes || {});

      // Default selected size to first in-stock size if not set or out of stock
      let chosenSize = state.selectedSizes[p.id];
      if (!chosenSize || Number((p.sizes || {})[chosenSize] || 0) <= 0) {
        const firstInStock = sizeEntries.find(([, qty]) => Number(qty) > 0);
        chosenSize = firstInStock ? firstInStock[0] : '';
        if (chosenSize) state.selectedSizes[p.id] = chosenSize;
      }

      const stockBadge = p.stockStatus === 'OUT_OF_STOCK'
        ? `<span class="badge badge-out">Out of Stock</span>`
        : (p.stockStatus === 'LOW_STOCK' ? `<span class="badge badge-low">Only ${p.totalStock} left</span>` : '');

      const leftBadge = discountPct > 0
        ? `<span class="badge badge-discount">-${discountPct}%</span>`
        : (p.featured ? `<span class="badge badge-featured">Featured</span>` : '<span></span>');

      return `
        <article class="product-card" data-pid="${esc(p.id)}">
          <div class="product-media" data-open-detail="${esc(p.id)}">
            <img src="${esc(img)}" alt="${esc(p.name)}" loading="lazy">
            <div class="badges-top">
              ${leftBadge}
              ${stockBadge}
            </div>
          </div>
          <div class="product-body">
            <div class="product-meta">
              <span>${esc(catMap.get(p.categoryId) || 'Footwear')}</span>
              <span>${esc(p.brand || 'WK Shoes')}</span>
            </div>
            <h3 class="product-title" data-open-detail="${esc(p.id)}">${esc(p.name)}</h3>
            <div class="product-color">${esc(p.color || '')}</div>
            <div class="price-row">
              <span class="price-current">${formatRs(price)}</span>
              ${compare > price ? `<span class="price-compare">${formatRs(compare)}</span>` : ''}
            </div>
            <div class="quick-sizes" aria-label="Available sizes">
              ${sizeEntries.map(([sz, qty]) => {
                const disabled = Number(qty) <= 0;
                const active = !disabled && sz === chosenSize;
                return `<button type="button" class="size-chip ${active ? 'selected' : ''}"
                  data-pick-size="${esc(sz)}" data-pid="${esc(p.id)}" ${disabled ? 'disabled' : ''}>${esc(sz)}</button>`;
              }).join('')}
            </div>
            <div class="card-actions">
              <button type="button" class="btn btn-dark btn-sm" data-quick-add="${esc(p.id)}" ${p.totalStock <= 0 ? 'disabled' : ''}>
                ${p.totalStock <= 0 ? 'Sold Out' : 'Add to Cart'}
              </button>
              <button type="button" class="btn btn-outline btn-sm" data-open-detail="${esc(p.id)}">Details</button>
            </div>
          </div>
        </article>
      `;
    }).join('');

    $$('[data-open-detail]', grid).forEach(el => {
      el.addEventListener('click', () => openProductDetail(el.dataset.openDetail));
    });
    $$('[data-pick-size]', grid).forEach(btn => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.pid;
        state.selectedSizes[pid] = btn.dataset.pickSize;
        const card = btn.closest('.product-card');
        $$('.size-chip', card).forEach(c => c.classList.remove('selected'));
        btn.classList.add('selected');
      });
    });
    $$('[data-quick-add]', grid).forEach(btn => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.quickAdd;
        const size = state.selectedSizes[pid];
        if (!size) {
          showToast('Please select an available size.');
          return;
        }
        addToCart(pid, size, 1);
      });
    });
  }

  function addToCart(productId, size, qty = 1, openDrawerAfter = true) {
    const prod = state.products.find(p => p.id === productId);
    if (!prod) return;
    const avail = Number((prod.sizes || {})[size] || 0);
    if (avail <= 0) {
      showToast(`Size ${size} is out of stock.`);
      return;
    }

    const existing = state.cart.find(it => it.productId === productId && it.size === size);
    const currentQty = existing ? existing.qty : 0;
    if (currentQty + qty > avail) {
      showToast(`Only ${avail} pair(s) available in Size ${size}.`);
      return;
    }
    if (existing) {
      existing.qty += qty;
    } else {
      state.cart.push({ productId, size, qty });
    }
    saveCart();
    showToast(`Added ${prod.name} (Size ${size}) to cart.`);
    if (openDrawerAfter) openCart();
  }

  function openProductDetail(productId) {
    const prod = state.products.find(p => p.id === productId);
    if (!prod) return;
    const catMap = new Map(state.categories.map(c => [c.id, c.name]));
    const imgs = (prod.images && prod.images.length) ? prod.images : ['/assets/products/sneaker-black-gold.jpg'];
    const entries = Object.entries(prod.sizes || {});
    let activeSize = state.selectedSizes[prod.id];
    if (!activeSize || Number((prod.sizes || {})[activeSize] || 0) <= 0) {
      const first = entries.find(([, q]) => Number(q) > 0);
      activeSize = first ? first[0] : '';
    }
    let qty = 1;

    const compare = Number(prod.compareAtPrice || 0);
    const price = Number(prod.sellingPrice || 0);

    $('#detailModalTitle').textContent = prod.name;
    const body = $('#detailModalBody');
    body.innerHTML = `
      <div class="detail-grid">
        <div>
          <img src="${esc(imgs[0])}" alt="${esc(prod.name)}" class="detail-main-img" id="detailMainImg">
          ${imgs.length > 1 ? `
            <div class="detail-thumbs">
              ${imgs.map((src, i) => `<img src="${esc(src)}" alt="" class="detail-thumb ${i === 0 ? 'active' : ''}" data-thumb="${esc(src)}">`).join('')}
            </div>
          ` : ''}
        </div>
        <div style="display:flex; flex-direction:column; gap:14px;">
          <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
            <span class="badge badge-featured">${esc(catMap.get(prod.categoryId) || 'Footwear')}</span>
            <span style="font-size:0.8rem; color:var(--text-muted);">SKU: ${esc(prod.sku)} &bull; ${esc(prod.brand)}</span>
          </div>
          <h2 style="margin:0; font-family:var(--font-display);">${esc(prod.name)}</h2>
          <div style="color:var(--text-muted); font-size:0.92rem;">Colorway: <strong>${esc(prod.color || 'Classic')}</strong></div>
          <div class="price-row">
            <span class="price-current" style="font-size:1.55rem;">${formatRs(price)}</span>
            ${compare > price ? `<span class="price-compare">${formatRs(compare)}</span>` : ''}
          </div>
          <p style="margin:0; font-size:0.93rem; color:#374151;">${esc(prod.description || '')}</p>

          <div>
            <div style="display:flex; justify-content:space-between; margin-bottom:8px; font-size:0.85rem;">
              <strong>Select Shoe Size</strong>
              <span id="detailSizeStock" style="color:var(--text-muted);"></span>
            </div>
            <div class="quick-sizes" id="detailSizePicker">
              ${entries.map(([sz, q]) => {
                const disabled = Number(q) <= 0;
                return `<button type="button" class="size-chip ${sz === activeSize && !disabled ? 'selected' : ''}"
                  data-dsz="${esc(sz)}" ${disabled ? 'disabled' : ''} style="padding:7px 14px; font-size:0.88rem;">
                  Size ${esc(sz)}
                </button>`;
              }).join('')}
            </div>
          </div>

          <div style="display:flex; align-items:center; gap:12px;">
            <strong style="font-size:0.86rem;">Quantity:</strong>
            <div class="qty-control">
              <button type="button" id="detailQtyDec">-</button>
              <span id="detailQtyVal">1</span>
              <button type="button" id="detailQtyInc">+</button>
            </div>
          </div>

          <div style="display:grid; gap:10px; margin-top:6px;">
            <button type="button" class="btn btn-dark" id="detailAddCartBtn" ${prod.totalStock <= 0 ? 'disabled' : ''}>
              ${prod.totalStock <= 0 ? 'Currently Out of Stock' : 'Add to Shopping Bag'}
            </button>
            <button type="button" class="btn btn-whatsapp" id="detailBuyWhatsappBtn" ${prod.totalStock <= 0 ? 'disabled' : ''}>
              Buy Now &amp; Send Order to WhatsApp
            </button>
          </div>
        </div>
      </div>
    `;

    function updateSizeStockText() {
      const avail = activeSize ? Number((prod.sizes || {})[activeSize] || 0) : 0;
      qty = Math.min(Math.max(1, qty), Math.max(1, avail));
      $('#detailQtyVal').textContent = String(qty);
      $('#detailSizeStock').textContent = activeSize
        ? (avail > 0 ? `${avail} pair(s) in stock` : 'Out of stock')
        : 'Out of stock';
    }
    updateSizeStockText();

    $$('[data-thumb]', body).forEach(th => {
      th.addEventListener('click', () => {
        $('#detailMainImg').src = th.dataset.thumb;
        $$('.detail-thumb', body).forEach(x => x.classList.remove('active'));
        th.classList.add('active');
      });
    });

    $$('[data-dsz]', body).forEach(btn => {
      btn.addEventListener('click', () => {
        activeSize = btn.dataset.dsz;
        state.selectedSizes[prod.id] = activeSize;
        $$('[data-dsz]', body).forEach(x => x.classList.remove('selected'));
        btn.classList.add('selected');
        updateSizeStockText();
      });
    });

    $('#detailQtyDec').onclick = () => {
      if (qty > 1) {
        qty--;
        $('#detailQtyVal').textContent = String(qty);
      }
    };
    $('#detailQtyInc').onclick = () => {
      const avail = activeSize ? Number((prod.sizes || {})[activeSize] || 0) : 0;
      if (qty < avail) {
        qty++;
        $('#detailQtyVal').textContent = String(qty);
      } else {
        showToast(`Maximum ${avail} pair(s) available in Size ${activeSize}.`);
      }
    };

    $('#detailAddCartBtn').onclick = () => {
      if (!activeSize) return;
      closeModal('productModal');
      addToCart(prod.id, activeSize, qty, true);
    };

    $('#detailBuyWhatsappBtn').onclick = () => {
      if (!activeSize) return;
      closeModal('productModal');
      addToCart(prod.id, activeSize, qty, false);
      openCheckoutModal();
    };

    openModal('productModal');
  }

  function renderCart() {
    const byId = new Map(state.products.map(p => [p.id, p]));
    let totalQty = 0;
    let subtotal = 0;

    const rows = state.cart.map((item, idx) => {
      const prod = byId.get(item.productId);
      if (!prod) return '';
      const unitPrice = Number(prod.sellingPrice || 0);
      const lineTotal = unitPrice * item.qty;
      const avail = Number((prod.sizes || {})[item.size] || 0);
      const img = (prod.images && prod.images[0]) || '/assets/products/sneaker-black-gold.jpg';
      totalQty += item.qty;
      subtotal += lineTotal;

      return `
        <div class="cart-item">
          <img src="${esc(img)}" alt="${esc(prod.name)}">
          <div>
            <div style="display:flex; justify-content:space-between; gap:8px;">
              <strong style="font-size:0.93rem;">${esc(prod.name)}</strong>
              <button type="button" data-remove-idx="${idx}" style="background:none;border:none;color:var(--danger);cursor:pointer;font-size:0.8rem;font-weight:600;">Remove</button>
            </div>
            <div style="font-size:0.8rem; color:var(--text-muted); margin:3px 0 8px;">
              Size ${esc(item.size)} &bull; ${formatRs(unitPrice)} each
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div class="qty-control">
                <button type="button" data-dec-idx="${idx}">-</button>
                <span>${item.qty}</span>
                <button type="button" data-inc-idx="${idx}" data-max="${avail}">+</button>
              </div>
              <strong>${formatRs(lineTotal)}</strong>
            </div>
          </div>
        </div>
      `;
    }).filter(Boolean);

    $('#cartCountBadge').textContent = String(totalQty);
    $('#cartSubtotalDisplay').textContent = formatRs(subtotal);
    $('#proceedCheckoutBtn').disabled = rows.length === 0;

    const freeTh = Number(state.settings.freeDeliveryThreshold || 0);
    let freeBarHtml = '';
    if (freeTh > 0 && rows.length > 0) {
      const pct = Math.min(100, Math.round((subtotal / freeTh) * 100));
      const rem = Math.max(0, freeTh - subtotal);
      freeBarHtml = `
        <div class="free-ship-bar">
          ${rem === 0
            ? '<strong>Unlocked!</strong> You qualify for <strong>FREE islandwide delivery</strong>.'
            : `Add <strong>${formatRs(rem)}</strong> more for <strong>FREE delivery</strong> anywhere in Sri Lanka.`}
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>
      `;
    }

    const container = $('#cartItemsContainer');
    if (rows.length === 0) {
      container.innerHTML = `<div class="empty-state" style="margin-top:20px;">
        <strong>Your shopping bag is empty</strong>
        <p style="margin:6px 0 0; font-size:0.86rem;">Select your shoe size from the collection to get started.</p>
      </div>`;
    } else {
      container.innerHTML = freeBarHtml + rows.join('');
    }

    $$('[data-remove-idx]', container).forEach(b => {
      b.onclick = () => {
        state.cart.splice(Number(b.dataset.removeIdx), 1);
        saveCart();
      };
    });
    $$('[data-dec-idx]', container).forEach(b => {
      b.onclick = () => {
        const i = Number(b.dataset.decIdx);
        if (state.cart[i].qty > 1) {
          state.cart[i].qty--;
        } else {
          state.cart.splice(i, 1);
        }
        saveCart();
      };
    });
    $$('[data-inc-idx]', container).forEach(b => {
      b.onclick = () => {
        const i = Number(b.dataset.incIdx);
        const max = Number(b.dataset.max || 1);
        if (state.cart[i].qty < max) {
          state.cart[i].qty++;
          saveCart();
        } else {
          showToast(`Maximum ${max} pair(s) in stock.`);
        }
      };
    });
  }

  function calcDelivery(district, subtotal) {
    const freeTh = Number(state.settings.freeDeliveryThreshold || 0);
    if (freeTh > 0 && subtotal >= freeTh) return 0;
    const d = (district || '').trim().toLowerCase();
    if (d === 'colombo' || d === 'gampaha') {
      return Number(state.settings.colomboDeliveryFee ?? 350);
    }
    return Number(state.settings.outstationDeliveryFee ?? 500);
  }

  function openCheckoutModal() {
    if (state.cart.length === 0) {
      showToast('Your cart is empty.');
      return;
    }
    closeCart();
    const byId = new Map(state.products.map(p => [p.id, p]));
    let subtotal = 0;
    const summaryRows = state.cart.map(it => {
      const p = byId.get(it.productId);
      if (!p) return '';
      const lt = Number(p.sellingPrice) * it.qty;
      subtotal += lt;
      return `<div class="summary-line" style="font-size:0.86rem;">
        <span>${esc(p.name)} (Sz ${esc(it.size)} &times; ${it.qty})</span>
        <strong>${formatRs(lt)}</strong>
      </div>`;
    }).join('');

    const defaultDistrict = state.districts[0] || 'Colombo';
    const waLocal = state.settings.whatsappLocal || '0767462070';

    $('#checkoutModalTitle').textContent = 'Checkout & Connect to WhatsApp';
    const body = $('#checkoutModalBody');
    body.innerHTML = `
      <form id="checkoutForm" class="checkout-grid">
        <div class="form-grid">
          <div class="form-group full">
            <label for="coName">Full Name *</label>
            <input id="coName" class="input-field" type="text" placeholder="e.g. Kasun Perera" required>
          </div>
          <div class="form-group">
            <label for="coPhone">Mobile / WhatsApp Number *</label>
            <input id="coPhone" class="input-field" type="tel" placeholder="07XXXXXXXX" required>
          </div>
          <div class="form-group">
            <label for="coDistrict">Delivery District (Sri Lanka) *</label>
            <select id="coDistrict" class="input-field" required>
              ${state.districts.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="coCity">City / Town *</label>
            <input id="coCity" class="input-field" type="text" placeholder="e.g. Nugegoda / Kandy" required>
          </div>
          <div class="form-group">
            <label for="coAddress">Street Address / House No. *</label>
            <input id="coAddress" class="input-field" type="text" placeholder="No. 24, High Level Road" required>
          </div>

          <div class="form-group full">
            <label>Payment Method *</label>
            <div class="payment-options" id="paymentMethodGroup">
              <label class="payment-option active">
                <input type="radio" name="paymentMethod" value="COD" checked>
                <div>
                  <strong>Cash on Delivery (COD)</strong>
                  <div style="font-size:0.8rem; color:var(--text-muted);">Pay in cash when your order arrives at your doorstep.</div>
                </div>
              </label>
              <label class="payment-option">
                <input type="radio" name="paymentMethod" value="BANK_TRANSFER">
                <div>
                  <strong>Bank Transfer</strong>
                  <div style="font-size:0.8rem; color:var(--text-muted);">Deposit to WK Shoes bank account &amp; send slip on WhatsApp (${esc(waLocal)}).</div>
                </div>
              </label>
              <label class="payment-option">
                <input type="radio" name="paymentMethod" value="WHATSAPP_PAY">
                <div>
                  <strong>Confirm Payment Details on WhatsApp</strong>
                  <div style="font-size:0.8rem; color:var(--text-muted);">Finalize payment arrangement directly with our WhatsApp desk.</div>
                </div>
              </label>
            </div>
            <div class="bank-box" id="bankDetailsPreview" style="display:none;">
              <strong>Bank Transfer Details:</strong><br>
              ${esc(state.settings.bankDetails || '')}
            </div>
          </div>

          <div class="form-group full">
            <label for="coNotes">Delivery Notes (Optional)</label>
            <textarea id="coNotes" class="input-field" rows="2" placeholder="Landmark, preferred delivery time, or size fit notes..."></textarea>
          </div>
        </div>

        <div class="order-summary-box">
          <h4 style="margin:0 0 12px; font-family:var(--font-display);">Order Summary</h4>
          <div style="display:flex; flex-direction:column; gap:8px; margin-bottom:14px;">
            ${summaryRows}
          </div>
          <div style="border-top:1px solid var(--border); padding-top:10px; display:flex; flex-direction:column; gap:8px;">
            <div class="summary-line"><span>Subtotal</span><strong>${formatRs(subtotal)}</strong></div>
            <div class="summary-line"><span>Delivery (<span id="coDistrictLabel">${esc(defaultDistrict)}</span>)</span><strong id="coDeliveryDisplay"></strong></div>
            <div class="summary-line total"><span>Total Payable</span><span id="coTotalDisplay"></span></div>
          </div>
          <p style="font-size:0.78rem; color:var(--text-muted); margin:12px 0;">
            Placing your order reserves your stock immediately and prepares your order receipt for WhatsApp (${esc(waLocal)}).
          </p>
          <button type="submit" class="btn btn-whatsapp" id="placeOrderSubmitBtn" style="width:100%;">
            Place Order &amp; Send to WhatsApp
          </button>
        </div>
      </form>
    `;

    function updateTotals() {
      const dist = $('#coDistrict').value;
      const fee = calcDelivery(dist, subtotal);
      $('#coDistrictLabel').textContent = dist;
      $('#coDeliveryDisplay').textContent = fee === 0 ? 'FREE' : formatRs(fee);
      $('#coTotalDisplay').textContent = formatRs(subtotal + fee);
    }
    updateTotals();

    $('#coDistrict').addEventListener('change', updateTotals);
    $$('input[name="paymentMethod"]', body).forEach(radio => {
      radio.addEventListener('change', () => {
        $$('.payment-option', body).forEach(lbl => lbl.classList.remove('active'));
        radio.closest('.payment-option').classList.add('active');
        $('#bankDetailsPreview').style.display = radio.value === 'BANK_TRANSFER' ? 'block' : 'none';
      });
    });

    $('#checkoutForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('#placeOrderSubmitBtn');
      btn.disabled = true;
      btn.textContent = 'Confirming Order...';

      const payload = {
        customerName: $('#coName').value.trim(),
        customerPhone: $('#coPhone').value.trim(),
        district: $('#coDistrict').value,
        city: $('#coCity').value.trim(),
        address: $('#coAddress').value.trim(),
        paymentMethod: $('input[name="paymentMethod"]:checked', body).value,
        notes: $('#coNotes').value.trim(),
        items: state.cart
      };

      try {
        const res = await api('/api/orders', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        state.cart = [];
        saveCart();
        await loadStore();
        renderOrderConfirmation(res);
      } catch (err) {
        showToast(err.message);
        btn.disabled = false;
        btn.textContent = 'Place Order & Send to WhatsApp';
      }
    });

    openModal('checkoutModal');
  }

  function renderOrderConfirmation(res) {
    const o = res.order;
    const waLocal = state.settings.whatsappLocal || '0767462070';
    $('#checkoutModalTitle').textContent = 'Order Confirmed!';
    const body = $('#checkoutModalBody');
    body.innerHTML = `
      <div class="confirmation-box">
        <div style="display:inline-flex; width:56px; height:56px; border-radius:50%; background:#dcfce7; color:#166534; align-items:center; justify-content:center; font-size:1.8rem; margin-bottom:10px;">&#10003;</div>
        <h2 style="margin:0 0 6px; font-family:var(--font-display);">Thank You, ${esc(o.customerName)}!</h2>
        <p style="margin:0 0 14px; color:var(--text-muted);">
          Your order <strong>${esc(o.orderNumber)}</strong> has been recorded. Send the confirmation message below to WK Shoes WhatsApp (<strong>${esc(waLocal)}</strong>) to finalize dispatch.
        </p>

        <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
          <a href="${esc(res.whatsappUrl)}" target="_blank" rel="noopener" class="btn btn-whatsapp" id="sendOrderWaBtn">
            Send Order on WhatsApp (${esc(waLocal)})
          </a>
          <button type="button" class="btn btn-outline" id="copyWaMsgBtn">Copy Order Details</button>
        </div>

        ${o.paymentMethod === 'BANK_TRANSFER' && res.bankDetails ? `
          <div class="bank-box" style="text-align:left; margin-top:16px;">
            <strong>Bank Transfer Instructions:</strong><br>
            ${esc(res.bankDetails)}<br>
            <small>Please attach your payment receipt on WhatsApp along with Order ID <strong>${esc(o.orderNumber)}</strong>.</small>
          </div>
        ` : ''}

        <div class="wa-preview">${esc(res.whatsappMessage)}</div>

        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; border-top:1px solid var(--border); padding-top:14px;">
          <span style="font-size:0.88rem;">Total Payable: <strong>${formatRs(o.total)}</strong> (${esc(o.paymentMethod)})</span>
          <button type="button" class="btn btn-dark btn-sm" id="doneCheckoutBtn">Continue Shopping</button>
        </div>
      </div>
    `;

    $('#copyWaMsgBtn').onclick = async () => {
      try {
        await navigator.clipboard.writeText(res.whatsappMessage);
        showToast('Order summary copied to clipboard!');
      } catch {
        showToast('Select and copy the message box above.');
      }
    };
    $('#doneCheckoutBtn').onclick = () => closeModal('checkoutModal');

    // Attempt automatic WhatsApp tab open on direct user submit gesture
    try {
      window.open(res.whatsappUrl, '_blank', 'noopener');
    } catch {
      // User still has the prominent button right on screen.
    }
  }

  async function handleTrackOrder(e) {
    e.preventDefault();
    const orderNumber = $('#trackOrderNumber').value.trim();
    const phone = $('#trackPhone').value.trim();
    const box = $('#trackResultContainer');
    box.innerHTML = `<div class="track-result">Checking order status...</div>`;

    try {
      const res = await api(`/api/orders/track?orderNumber=${encodeURIComponent(orderNumber)}&phone=${encodeURIComponent(phone)}`);
      const o = res.order;
      const steps = ['PENDING', 'CONFIRMED', 'PACKED', 'DISPATCHED', 'DELIVERED'];
      const curIdx = steps.indexOf(o.status);

      const stepper = o.status === 'CANCELLED'
        ? `<div class="status-stepper"><span class="step-pill cancelled">CANCELLED</span></div>`
        : `<div class="status-stepper">
            ${steps.map((st, idx) => {
              const cls = idx < curIdx ? 'done' : (idx === curIdx ? 'current' : '');
              return `<span class="step-pill ${cls}">${st}</span>`;
            }).join('')}
          </div>`;

      box.innerHTML = `
        <div class="track-result">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:10px;">
            <div>
              <strong style="font-size:1.05rem;">Order ${esc(o.orderNumber)}</strong>
              <div style="font-size:0.84rem; color:var(--text-muted);">
                ${esc(o.customerName)} &bull; ${esc(o.city)}, ${esc(o.district)}
              </div>
            </div>
            <a href="${esc(res.whatsappUrl)}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-sm">Ask on WhatsApp</a>
          </div>
          ${stepper}
          ${o.trackingNote ? `<p style="font-size:0.86rem; margin:6px 0;"><strong>Courier / Update Note:</strong> ${esc(o.trackingNote)}</p>` : ''}
          <div style="font-size:0.86rem; margin-top:8px;">
            ${(o.items || []).map(it => `${esc(it.productName)} (Size ${esc(it.size)} &times; ${it.qty}) &mdash; ${formatRs(it.lineTotal)}`).join('<br>')}
          </div>
          <div style="margin-top:10px; font-weight:700;">Total: ${formatRs(o.total)} (${esc(o.paymentMethod)} &bull; ${esc(o.paymentStatus)})</div>
        </div>
      `;
    } catch (err) {
      box.innerHTML = `<div class="track-result" style="border-color:#fca5a5; color:#991b1b;">${esc(err.message)}</div>`;
    }
  }

  function openCart() {
    $('#cartBackdrop').classList.add('open');
    $('#cartDrawer').classList.add('open');
  }

  function closeCart() {
    $('#cartBackdrop').classList.remove('open');
    $('#cartDrawer').classList.remove('open');
  }

  function openModal(id) {
    const el = $('#' + id);
    if (el) el.classList.add('open');
  }

  function closeModal(id) {
    const el = $('#' + id);
    if (el) el.classList.remove('open');
  }

  // Event Wiring
  function bindEvents() {
    $('#openCartBtn').addEventListener('click', openCart);
    $('#closeCartBtn').addEventListener('click', closeCart);
    $('#cartBackdrop').addEventListener('click', closeCart);
    $('#proceedCheckoutBtn').addEventListener('click', openCheckoutModal);

    $('#mobileMenuBtn').addEventListener('click', () => {
      $('#mainNav').classList.toggle('open');
    });
    $$('#mainNav a').forEach(a => a.addEventListener('click', () => $('#mainNav').classList.remove('open')));

    $$('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    $$('.modal-backdrop').forEach(bd => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd) bd.classList.remove('open');
      });
    });

    const syncSearch = (val) => {
      state.filters.search = val;
      if ($('#headerSearch').value !== val) $('#headerSearch').value = val;
      if ($('#catalogSearch').value !== val) $('#catalogSearch').value = val;
      renderProducts();
    };
    $('#headerSearch').addEventListener('input', (e) => syncSearch(e.target.value));
    $('#catalogSearch').addEventListener('input', (e) => syncSearch(e.target.value));

    $('#sizeFilter').addEventListener('change', (e) => {
      state.filters.size = e.target.value;
      renderProducts();
    });
    $('#priceFilter').addEventListener('change', (e) => {
      state.filters.maxPrice = e.target.value;
      renderProducts();
    });
    $('#sortFilter').addEventListener('change', (e) => {
      state.filters.sort = e.target.value;
      renderProducts();
    });
    $('#resetFiltersBtn').addEventListener('click', () => {
      state.filters = { categoryId: 'ALL', search: '', size: '', maxPrice: '', sort: 'featured' };
      $('#headerSearch').value = '';
      $('#catalogSearch').value = '';
      $('#sizeFilter').value = '';
      $('#priceFilter').value = '';
      $('#sortFilter').value = 'featured';
      renderCategories();
      renderProducts();
    });

    $('#trackForm').addEventListener('submit', handleTrackOrder);
    $('#yearSpan').textContent = String(new Date().getFullYear());
  }

  bindEvents();
  loadStore();
})();
