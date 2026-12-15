(() => {
  'use strict';

  const state = {
    user: null,
    activeTab: 'dashboard',
    selectedMonth: '',
    categories: [],
    products: [],
    orders: [],
    expenses: [],
    settings: {},
    analytics: null,
    orderFilters: { status: 'ALL', month: 'ALL', search: '' },
    productFilters: { categoryId: 'ALL', search: '' },
    inventoryFilter: 'ALL',
    inventorySearch: ''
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

  function formatRs(n) {
    const val = Number(n) || 0;
    const sign = val < 0 ? '-' : '';
    return sign + 'Rs. ' + Math.abs(val).toLocaleString('en-US');
  }

  function showToast(msg) {
    const t = $('#adminToast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => t.classList.remove('show'), 2800);
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    if (res.status === 401 && !url.endsWith('/login')) {
      showLogin();
      throw new Error('Session expired. Please log in again.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function showLogin() {
    state.user = null;
    $('#adminApp').style.display = 'none';
    $('#loginView').style.display = 'flex';
  }

  function showApp() {
    $('#loginView').style.display = 'none';
    $('#adminApp').style.display = 'grid';
    $('#adminUserLabel').textContent = state.user.username || 'admin';
    $('#defaultPassBanner').style.display = state.user.mustChangePassword ? 'flex' : 'none';
  }

  async function initSession() {
    try {
      const me = await api('/api/admin/me');
      state.user = me;
      showApp();
      await refreshAllData();
      applyHashTab();
    } catch {
      showLogin();
    }
  }

  function applyHashTab() {
    const h = window.location.hash.replace('#', '').trim();
    const valid = ['dashboard', 'orders', 'products', 'categories', 'inventory', 'settings'];
    if (h === 'analytics') {
      switchTab('dashboard');
    } else if (valid.includes(h)) {
      switchTab(h);
    } else {
      renderCurrentTab();
    }
  }

  async function refreshAllData() {
    const monthParam = state.selectedMonth ? `?month=${encodeURIComponent(state.selectedMonth)}` : '';
    const [catsRes, prodsRes, ordersRes, analyticsRes, expRes, settingsRes] = await Promise.all([
      api('/api/admin/categories'),
      api('/api/admin/products'),
      api('/api/admin/orders'),
      api('/api/admin/analytics' + monthParam),
      api('/api/admin/expenses'),
      api('/api/admin/settings')
    ]);
    state.categories = catsRes.categories || [];
    state.products = prodsRes.products || [];
    state.orders = ordersRes.orders || [];
    state.analytics = analyticsRes;
    if (!state.selectedMonth) {
      state.selectedMonth = analyticsRes.selectedMonth || 'ALL';
    }
    state.expenses = expRes.expenses || [];
    state.settings = settingsRes || {};

    const invStats = (state.analytics && state.analytics.inventoryStats) || {};
    $('#pendingOrdersPill').textContent = String(invStats.pendingOrdersCount ?? 0);
    $('#lowStockPill').textContent = String((invStats.lowStockCount ?? 0) + (invStats.outOfStockCount ?? 0));
  }

  function switchTab(tab) {
    state.activeTab = tab;
    $$('.side-link').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    const titles = {
      dashboard: 'Dashboard & Monthly Income Summary',
      orders: 'Orders & WhatsApp Management',
      products: 'Products Catalog',
      categories: 'Category Management',
      inventory: 'Inventory & Size Stock',
      settings: 'Store Settings & Admin Security'
    };
    $('#pageTitle').textContent = titles[tab] || 'WK Shoes Admin';
    $('#sidebar').classList.remove('open');
    renderCurrentTab();
  }

  function renderCurrentTab() {
    const root = $('#tabContent');
    if (!state.analytics) {
      root.innerHTML = `<div class="panel">Loading store data...</div>`;
      return;
    }
    switch (state.activeTab) {
      case 'dashboard': renderDashboard(root); break;
      case 'orders': renderOrdersTab(root); break;
      case 'products': renderProductsTab(root); break;
      case 'categories': renderCategoriesTab(root); break;
      case 'inventory': renderInventoryTab(root); break;
      case 'settings': renderSettingsTab(root); break;
      default: renderDashboard(root);
    }
  }

  // ---------- 1. DASHBOARD & MONTHLY INCOME SUMMARY ----------

  function renderDashboard(root) {
    const a = state.analytics;
    const sum = a.summary || {};
    const inv = a.inventoryStats || {};
    const months = a.availableMonths || [];
    const selMonth = state.selectedMonth || a.selectedMonth;
    const monthExpenses = state.expenses.filter(e => selMonth === 'ALL' || e.monthKey === selMonth);

    root.innerHTML = `
      <div class="panel">
        <div class="panel-header" style="margin-bottom:0;">
          <div>
            <h3 class="panel-title">Monthly Income Summary</h3>
            <div style="font-size:0.84rem; color:var(--muted);">
              Tracks sales revenue, product cost (COGS), operating expenses &amp; net profit (excluding cancelled orders).
            </div>
          </div>
          <div class="toolbar">
            <select id="analyticsMonthSel" class="select">
              <option value="ALL" ${selMonth === 'ALL' ? 'selected' : ''}>All Months Combined</option>
              ${months.slice().reverse().map(m => `<option value="${esc(m)}" ${selMonth === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}
            </select>
            <a href="/api/admin/reports/monthly.csv?month=${encodeURIComponent(selMonth)}" class="btn btn-dark btn-xs">
              Export CSV Report
            </a>
          </div>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">Gross Revenue (${esc(selMonth)})</span>
          <span class="kpi-value">${formatRs(sum.grossRevenue)}</span>
          <span class="kpi-sub">Shoes: ${formatRs(sum.productRevenue)} &bull; Delivery: ${formatRs(sum.deliveryRevenue)}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Product Cost (COGS)</span>
          <span class="kpi-value">${formatRs(sum.cogs)}</span>
          <span class="kpi-sub">Gross Profit before expenses: ${formatRs(sum.grossProfit)}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Operating Expenses</span>
          <span class="kpi-value">${formatRs(sum.expenses)}</span>
          <span class="kpi-sub">${monthExpenses.length} expense item(s) logged</span>
        </div>
        <div class="kpi-card highlight">
          <span class="kpi-label">Net Monthly Income / Profit</span>
          <span class="kpi-value">${formatRs(sum.netProfit)}</span>
          <span class="kpi-sub">Net Margin: ${Number(sum.profitMarginPct || 0).toFixed(1)}%</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Orders &amp; Units Sold</span>
          <span class="kpi-value">${sum.ordersCount || 0} Orders</span>
          <span class="kpi-sub">${sum.unitsSold || 0} pairs sold &bull; ${sum.deliveredOrders || 0} delivered</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Stock Value (Retail / Cost)</span>
          <span class="kpi-value">${inv.totalUnitsInStock || 0} Pairs</span>
          <span class="kpi-sub">Retail: ${formatRs(inv.totalRetailValue)} &bull; Cost: ${formatRs(inv.totalCostValue)}</span>
        </div>
      </div>

      <div class="two-col">
        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">Monthly Revenue vs Cost vs Net Profit</h3>
          </div>
          <div class="chart-wrap">${buildMonthlyChartSvg(a.monthlyHistory || [])}</div>
          <div class="chart-legend">
            <span><i class="legend-dot" style="background:#181a1f;"></i>Gross Revenue</span>
            <span><i class="legend-dot" style="background:#9ca3af;"></i>Product Cost (COGS)</span>
            <span><i class="legend-dot" style="background:#e09f3e;"></i>Net Profit</span>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">Sales by Category (${esc(selMonth)})</h3>
          </div>
          ${renderCategoryBreakdown(a.categoryBreakdown || [])}
        </div>
      </div>

      <div class="equal-col">
        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">Top Selling Footwear (${esc(selMonth)})</h3>
          </div>
          ${(a.topProducts || []).length === 0
            ? `<p style="color:var(--muted); font-size:0.88rem;">No sales recorded in this period yet.</p>`
            : `<div class="table-wrap"><table>
                <thead><tr><th>Product</th><th>Pairs</th><th>Revenue</th><th>Profit</th></tr></thead>
                <tbody>
                  ${a.topProducts.map(tp => `
                    <tr>
                      <td><strong>${esc(tp.productName)}</strong></td>
                      <td>${tp.units}</td>
                      <td>${formatRs(tp.revenue)}</td>
                      <td style="color:var(--green); font-weight:700;">${formatRs(tp.profit)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table></div>`}
        </div>

        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">Operating Expenses (${esc(selMonth)})</h3>
            <button type="button" class="btn btn-dark btn-xs" id="addExpenseBtn">+ Add Expense</button>
          </div>
          ${monthExpenses.length === 0
            ? `<p style="color:var(--muted); font-size:0.88rem;">No operating expenses logged for this period.</p>`
            : `<div class="table-wrap"><table>
                <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Amount</th><th></th></tr></thead>
                <tbody>
                  ${monthExpenses.map(ex => `
                    <tr>
                      <td>${esc(ex.date)}</td>
                      <td>${esc(ex.category)}</td>
                      <td>${esc(ex.description)}</td>
                      <td><strong>${formatRs(ex.amount)}</strong></td>
                      <td><button type="button" class="btn btn-danger btn-xs" data-del-exp="${esc(ex.id)}">Del</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table></div>`}
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <h3 class="panel-title">All Months Income Comparison</h3>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Month</th>
                <th>Orders</th>
                <th>Pairs Sold</th>
                <th>Gross Revenue</th>
                <th>Product Cost</th>
                <th>Expenses</th>
                <th>Net Profit</th>
                <th>Margin</th>
              </tr>
            </thead>
            <tbody>
              ${(a.monthlyHistory || []).slice().reverse().map(m => `
                <tr>
                  <td><strong>${esc(m.month)}</strong></td>
                  <td>${m.ordersCount}</td>
                  <td>${m.unitsSold}</td>
                  <td>${formatRs(m.grossRevenue)}</td>
                  <td>${formatRs(m.cogs)}</td>
                  <td>${formatRs(m.expenses)}</td>
                  <td style="font-weight:800; color:${m.netProfit >= 0 ? 'var(--green)' : 'var(--red)'};">${formatRs(m.netProfit)}</td>
                  <td>${Number(m.profitMarginPct || 0).toFixed(1)}%</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $('#analyticsMonthSel').addEventListener('change', async (e) => {
      state.selectedMonth = e.target.value;
      await refreshAllData();
      renderCurrentTab();
    });

    $('#addExpenseBtn').addEventListener('click', openAddExpenseModal);
    $$('[data-del-exp]', root).forEach(b => {
      b.addEventListener('click', async () => {
        if (!confirm('Delete this expense entry?')) return;
        try {
          await api('/api/admin/expenses/' + encodeURIComponent(b.dataset.delExp), { method: 'DELETE' });
          await refreshAllData();
          renderCurrentTab();
          showToast('Expense deleted.');
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  }

  function buildMonthlyChartSvg(history) {
    if (!history.length) return `<p style="color:var(--muted);">No monthly data available yet.</p>`;
    const items = history.slice(-8);
    const maxVal = Math.max(1000, ...items.map(m => Math.max(m.grossRevenue || 0, m.cogs || 0, Math.abs(m.netProfit || 0))));
    const barGroupW = 86;
    const padL = 56;
    const padB = 34;
    const padT = 18;
    const chartH = 190;
    const width = Math.max(460, padL + items.length * barGroupW + 20);
    const height = chartH + padT + padB;

    const bars = items.map((m, idx) => {
      const gx = padL + idx * barGroupW + 12;
      const revH = Math.round(((m.grossRevenue || 0) / maxVal) * chartH);
      const cogH = Math.round(((m.cogs || 0) / maxVal) * chartH);
      const profH = Math.round((Math.max(0, m.netProfit || 0) / maxVal) * chartH);
      return `
        <g>
          <rect x="${gx}" y="${padT + chartH - revH}" width="18" height="${revH}" rx="4" fill="#181a1f">
            <title>${esc(m.month)} Revenue: ${formatRs(m.grossRevenue)}</title>
          </rect>
          <rect x="${gx + 21}" y="${padT + chartH - cogH}" width="18" height="${cogH}" rx="4" fill="#9ca3af">
            <title>${esc(m.month)} Cost: ${formatRs(m.cogs)}</title>
          </rect>
          <rect x="${gx + 42}" y="${padT + chartH - profH}" width="18" height="${profH}" rx="4" fill="#e09f3e">
            <title>${esc(m.month)} Net Profit: ${formatRs(m.netProfit)}</title>
          </rect>
          <text x="${gx + 30}" y="${height - 10}" text-anchor="middle" font-size="11" fill="#4b5563" font-weight="600">${esc(m.month)}</text>
        </g>
      `;
    }).join('');

    const gridLines = [0, 0.5, 1].map(f => {
      const y = Math.round(padT + chartH * (1 - f));
      const label = Math.round((maxVal * f) / 1000) + 'k';
      return `
        <line x1="${padL - 8}" y1="${y}" x2="${width - 10}" y2="${y}" stroke="#e5e7eb" stroke-dasharray="3 3"/>
        <text x="${padL - 12}" y="${y + 4}" text-anchor="end" font-size="10" fill="#6b7280">${label}</text>
      `;
    }).join('');

    return `<svg viewBox="0 0 ${width} ${height}" style="width:100%; max-height:250px;">${gridLines}${bars}</svg>`;
  }

  function renderCategoryBreakdown(list) {
    if (!list.length) return `<p style="color:var(--muted); font-size:0.88rem;">No category sales in this month yet.</p>`;
    const maxRev = Math.max(1, ...list.map(c => Number(c.revenue || 0)));
    return `<div style="display:flex; flex-direction:column; gap:12px;">
      ${list.map(c => {
        const pct = Math.round((Number(c.revenue || 0) / maxRev) * 100);
        return `<div>
          <div style="display:flex; justify-content:space-between; font-size:0.86rem;">
            <strong>${esc(c.categoryName)} <span style="color:var(--muted); font-weight:400;">(${c.units} pairs)</span></strong>
            <span>${formatRs(c.revenue)} &bull; <strong style="color:var(--green);">+${formatRs(c.profit)}</strong></span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        </div>`;
      }).join('')}
    </div>`;
  }

  function openAddExpenseModal() {
    const today = new Date().toISOString().slice(0, 10);
    openModal('Add Operating Expense', `
      <form id="expenseForm" class="form-grid">
        <div class="form-group">
          <label for="expDate">Date</label>
          <input id="expDate" class="input" type="date" value="${today}" required>
        </div>
        <div class="form-group">
          <label for="expCat">Category</label>
          <select id="expCat" class="select">
            <option value="Marketing & Ads">Marketing &amp; Ads</option>
            <option value="Courier & Delivery">Courier &amp; Delivery</option>
            <option value="Packaging">Packaging</option>
            <option value="Rent & Utilities">Rent &amp; Utilities</option>
            <option value="Stock Restock">Other Operations</option>
          </select>
        </div>
        <div class="form-group full">
          <label for="expDesc">Description</label>
          <input id="expDesc" class="input" type="text" placeholder="e.g. Facebook & TikTok ad boost" required>
        </div>
        <div class="form-group full">
          <label for="expAmt">Amount (Rs.)</label>
          <input id="expAmt" class="input" type="number" min="1" required placeholder="e.g. 2500">
        </div>
        <div class="form-group full" style="display:flex; justify-content:flex-end; gap:8px; flex-direction:row;">
          <button type="submit" class="btn btn-primary">Save Expense</button>
        </div>
      </form>
    `);
    $('#expenseForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/admin/expenses', {
          method: 'POST',
          body: JSON.stringify({
            date: $('#expDate').value,
            category: $('#expCat').value,
            description: $('#expDesc').value.trim(),
            amount: Number($('#expAmt').value)
          })
        });
        closeModal();
        await refreshAllData();
        renderCurrentTab();
        showToast('Operating expense saved.');
      } catch (err) {
        showToast(err.message);
      }
    };
  }

  // ---------- 2. ORDERS MANAGEMENT ----------

  function renderOrdersTab(root) {
    const f = state.orderFilters;
    const months = (state.analytics && state.analytics.availableMonths) || [];
    const filtered = state.orders.filter(o => {
      if (f.status !== 'ALL' && o.status !== f.status) return false;
      if (f.month !== 'ALL' && o.monthKey !== f.month) return false;
      if (f.search) {
        const hay = `${o.orderNumber} ${o.customerName} ${o.customerPhone} ${o.district} ${o.city}`.toLowerCase();
        if (!hay.includes(f.search.toLowerCase())) return false;
      }
      return true;
    });

    root.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <h3 class="panel-title">All Orders (${filtered.length})</h3>
          <div class="toolbar">
            <input type="search" id="orderSearchIn" class="input" placeholder="Order #, Customer, Phone..." value="${esc(f.search)}">
            <select id="orderStatusFilter" class="select">
              <option value="ALL">All Statuses</option>
              ${['PENDING', 'CONFIRMED', 'PACKED', 'DISPATCHED', 'DELIVERED', 'CANCELLED'].map(s =>
                `<option value="${s}" ${f.status === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
            <select id="orderMonthFilter" class="select">
              <option value="ALL">All Months</option>
              ${months.slice().reverse().map(m => `<option value="${esc(m)}" ${f.month === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Order #</th>
                <th>Customer</th>
                <th>Items</th>
                <th>Total / Profit</th>
                <th>Payment</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.length === 0 ? `<tr><td colspan="7" style="text-align:center; color:var(--muted); padding:28px;">No orders match your filters.</td></tr>` :
                filtered.map(o => {
                  const itemText = (o.items || []).map(it => `${esc(it.productName)} (Sz ${esc(it.size)} &times;${it.qty})`).join('<br>');
                  const waText = `Hello ${o.customerName}, update from WK Shoes regarding your order ${o.orderNumber}: Current status is ${o.status}.`;
                  const waHref = `https://wa.me/${encodeURIComponent(o.customerWhatsappIntl || '94767462070')}?text=${encodeURIComponent(waText)}`;
                  return `
                    <tr>
                      <td>
                        <strong>${esc(o.orderNumber)}</strong>
                        <div style="font-size:0.75rem; color:var(--muted);">${esc((o.createdAt || '').slice(0, 10))}</div>
                      </td>
                      <td>
                        <strong>${esc(o.customerName)}</strong>
                        <div style="font-size:0.78rem; color:var(--muted);">${esc(o.customerPhone)} &bull; ${esc(o.district)}</div>
                      </td>
                      <td style="font-size:0.82rem;">${itemText}</td>
                      <td>
                        <strong>${formatRs(o.total)}</strong>
                        <div style="font-size:0.76rem; color:var(--green);">Profit: ${formatRs(o.grossProfit)}</div>
                      </td>
                      <td>
                        <div style="font-size:0.76rem; margin-bottom:4px;">${esc(o.paymentMethod)}</div>
                        <span class="status-badge st-${esc(o.paymentStatus)}">${esc(o.paymentStatus)}</span>
                      </td>
                      <td><span class="status-badge st-${esc(o.status)}">${esc(o.status)}</span></td>
                      <td>
                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                          <button type="button" class="btn btn-dark btn-xs" data-manage-order="${esc(o.id)}">Manage</button>
                          <a href="${esc(waHref)}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-xs">WhatsApp</a>
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $('#orderSearchIn').addEventListener('input', (e) => {
      state.orderFilters.search = e.target.value;
      renderOrdersTab(root);
      $('#orderSearchIn').focus();
    });
    $('#orderStatusFilter').addEventListener('change', (e) => {
      state.orderFilters.status = e.target.value;
      renderOrdersTab(root);
    });
    $('#orderMonthFilter').addEventListener('change', (e) => {
      state.orderFilters.month = e.target.value;
      renderOrdersTab(root);
    });
    $$('[data-manage-order]', root).forEach(btn => {
      btn.addEventListener('click', () => openOrderModal(btn.dataset.manageOrder));
    });
  }

  function openOrderModal(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    const waText = `Hello ${o.customerName}, thank you for ordering from WK Shoes! Your order ${o.orderNumber} (Total: ${formatRs(o.total)}) is currently ${o.status}.`;
    const waHref = `https://wa.me/${encodeURIComponent(o.customerWhatsappIntl || '94767462070')}?text=${encodeURIComponent(waText)}`;

    openModal(`Order ${o.orderNumber}`, `
      <div style="display:grid; gap:16px;">
        <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:12px; background:#f9f8f4; padding:14px; border-radius:10px; border:1px solid var(--border);">
          <div>
            <strong>${esc(o.customerName)}</strong> (${esc(o.customerPhone)})<br>
            <span style="font-size:0.86rem; color:var(--muted);">${esc(o.address)}, ${esc(o.city)}, ${esc(o.district)} District</span>
          </div>
          <div style="display:flex; gap:8px; align-items:center;">
            <a href="${esc(waHref)}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-xs">Message Customer on WhatsApp</a>
            <button type="button" class="btn btn-outline btn-xs" id="printSlipBtn">Print Packing Slip</button>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead><tr><th>Shoe</th><th>Size</th><th>Qty</th><th>Unit Price</th><th>Cost</th><th>Line Total</th></tr></thead>
            <tbody>
              ${(o.items || []).map(it => `
                <tr>
                  <td>${esc(it.productName)}<div style="font-size:0.75rem;color:var(--muted);">${esc(it.sku)}</div></td>
                  <td>${esc(it.size)}</td>
                  <td>${it.qty}</td>
                  <td>${formatRs(it.unitPrice)}</td>
                  <td>${formatRs(it.unitCost)}</td>
                  <td><strong>${formatRs(it.lineTotal)}</strong></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:10px; font-size:0.9rem;">
          <span>Subtotal: <strong>${formatRs(o.subtotal)}</strong> &bull; Delivery: <strong>${formatRs(o.deliveryFee)}</strong> &bull; Total: <strong>${formatRs(o.total)}</strong></span>
          <span style="color:var(--green); font-weight:700;">Product Cost: ${formatRs(o.totalCost)} &bull; Gross Profit: ${formatRs(o.grossProfit)}</span>
        </div>

        <form id="orderUpdateForm" class="form-grid" style="border-top:1px solid var(--border); padding-top:14px;">
          <div class="form-group">
            <label for="ordStatusSel">Order Status (Cancelling auto-restores stock)</label>
            <select id="ordStatusSel" class="select">
              ${['PENDING', 'CONFIRMED', 'PACKED', 'DISPATCHED', 'DELIVERED', 'CANCELLED'].map(s =>
                `<option value="${s}" ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="ordPaySel">Payment Status (${esc(o.paymentMethod)})</label>
            <select id="ordPaySel" class="select">
              <option value="UNPAID" ${o.paymentStatus === 'UNPAID' ? 'selected' : ''}>UNPAID</option>
              <option value="PAID" ${o.paymentStatus === 'PAID' ? 'selected' : ''}>PAID</option>
            </select>
          </div>
          <div class="form-group full">
            <label for="ordTrackNote">Courier Tracking / Customer Note (visible on Order Tracker)</label>
            <input id="ordTrackNote" class="input" type="text" value="${esc(o.trackingNote || '')}" placeholder="e.g. Prompt Express Tracking #PE-99214">
          </div>
          <div class="form-group full">
            <label for="ordInternalNote">Order Notes</label>
            <input id="ordInternalNote" class="input" type="text" value="${esc(o.notes || '')}">
          </div>
          <div class="form-group full" style="display:flex; flex-direction:row; justify-content:space-between; align-items:center;">
            <button type="button" class="btn btn-danger" id="deleteOrderBtn">Delete Order</button>
            <button type="submit" class="btn btn-primary">Save Order Changes</button>
          </div>
        </form>
      </div>
    `);

    $('#printSlipBtn').onclick = () => window.print();
    $('#orderUpdateForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/admin/orders/' + encodeURIComponent(o.id), {
          method: 'PATCH',
          body: JSON.stringify({
            status: $('#ordStatusSel').value,
            paymentStatus: $('#ordPaySel').value,
            trackingNote: $('#ordTrackNote').value.trim(),
            notes: $('#ordInternalNote').value.trim()
          })
        });
        closeModal();
        await refreshAllData();
        renderCurrentTab();
        showToast('Order updated.');
      } catch (err) {
        showToast(err.message);
      }
    };
    $('#deleteOrderBtn').onclick = async () => {
      if (!confirm(`Delete order ${o.orderNumber}? Active stock deducted for this order will be restored.`)) return;
      try {
        await api('/api/admin/orders/' + encodeURIComponent(o.id), { method: 'DELETE' });
        closeModal();
        await refreshAllData();
        renderCurrentTab();
        showToast('Order deleted.');
      } catch (err) {
        showToast(err.message);
      }
    };
  }

  // ---------- 3. PRODUCTS MANAGEMENT ----------

  function renderProductsTab(root) {
    const f = state.productFilters;
    const catMap = new Map(state.categories.map(c => [c.id, c.name]));
    const filtered = state.products.filter(p => {
      if (f.categoryId !== 'ALL' && p.categoryId !== f.categoryId) return false;
      if (f.search) {
        const hay = `${p.name} ${p.sku} ${p.brand} ${p.color}`.toLowerCase();
        if (!hay.includes(f.search.toLowerCase())) return false;
      }
      return true;
    });

    root.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <h3 class="panel-title">Products (${filtered.length})</h3>
          <div class="toolbar">
            <input type="search" id="prodSearchIn" class="input" placeholder="Search name, SKU, brand..." value="${esc(f.search)}">
            <select id="prodCatFilter" class="select">
              <option value="ALL">All Categories</option>
              ${state.categories.map(c => `<option value="${esc(c.id)}" ${f.categoryId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-primary" id="newProductBtn">+ Add New Shoe</button>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Photo</th>
                <th>Product &amp; SKU</th>
                <th>Category</th>
                <th>Cost / Price</th>
                <th>Stock</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map(p => {
                const img = (p.images && p.images[0]) || '/assets/products/sneaker-black-gold.jpg';
                const profit = Number(p.sellingPrice || 0) - Number(p.costPrice || 0);
                const sizeBadges = Object.entries(p.sizes || {}).map(([sz, q]) => `${sz}:${q}`).join(' ');
                return `
                  <tr>
                    <td><img src="${esc(img)}" class="thumb-sm" alt=""></td>
                    <td>
                      <strong>${esc(p.name)}</strong>
                      <div style="font-size:0.76rem; color:var(--muted);">${esc(p.sku)} &bull; ${esc(p.color || '')}</div>
                    </td>
                    <td>${esc(catMap.get(p.categoryId) || 'Unassigned')}</td>
                    <td>
                      <strong>${formatRs(p.sellingPrice)}</strong>
                      <div style="font-size:0.75rem; color:var(--muted);">Cost: ${formatRs(p.costPrice)} &bull; <span style="color:var(--green);">+${formatRs(profit)}</span></div>
                    </td>
                    <td>
                      <span class="status-badge st-${esc(p.stockStatus)}">${p.totalStock} pairs</span>
                      <div style="font-size:0.72rem; color:var(--muted); margin-top:3px;">${esc(sizeBadges)}</div>
                    </td>
                    <td>
                      <span class="status-badge" style="background:${p.active ? '#dcfce7' : '#e5e7eb'}; color:${p.active ? '#166534' : '#374151'};">
                        ${p.active ? 'Active' : 'Hidden'}
                      </span>
                      ${p.featured ? `<div style="font-size:0.72rem; color:var(--amber); font-weight:700;">Featured</div>` : ''}
                    </td>
                    <td>
                      <div style="display:flex; gap:6px;">
                        <button type="button" class="btn btn-dark btn-xs" data-edit-prod="${esc(p.id)}">Edit</button>
                        <button type="button" class="btn btn-danger btn-xs" data-del-prod="${esc(p.id)}">Delete</button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $('#prodSearchIn').addEventListener('input', (e) => {
      state.productFilters.search = e.target.value;
      renderProductsTab(root);
      $('#prodSearchIn').focus();
    });
    $('#prodCatFilter').addEventListener('change', (e) => {
      state.productFilters.categoryId = e.target.value;
      renderProductsTab(root);
    });
    $('#newProductBtn').addEventListener('click', () => openProductModal(null));
    $$('[data-edit-prod]', root).forEach(b => b.addEventListener('click', () => openProductModal(b.dataset.editProd)));
    $$('[data-del-prod]', root).forEach(b => b.addEventListener('click', async () => {
      const p = state.products.find(x => x.id === b.dataset.delProd);
      if (!confirm(`Delete "${p ? p.name : 'this product'}" permanently?`)) return;
      try {
        await api('/api/admin/products/' + encodeURIComponent(b.dataset.delProd), { method: 'DELETE' });
        await refreshAllData();
        renderCurrentTab();
        showToast('Product deleted.');
      } catch (err) {
        showToast(err.message);
      }
    }));
  }

  function openProductModal(productId) {
    const existing = productId ? state.products.find(p => p.id === productId) : null;
    const isEdit = Boolean(existing);
    const images = existing && existing.images ? [...existing.images] : ['/assets/products/sneaker-black-gold.jpg'];
    const sizeEntries = existing && existing.sizes
      ? Object.entries(existing.sizes).map(([size, qty]) => ({ size, qty: Number(qty) }))
      : [
          { size: '40', qty: 4 },
          { size: '41', qty: 5 },
          { size: '42', qty: 5 },
          { size: '43', qty: 4 },
          { size: '44', qty: 2 }
        ];

    openModal(isEdit ? `Edit Shoe: ${existing.name}` : 'Add New Shoe', `
      <form id="productForm" class="form-grid">
        <div class="form-group">
          <label for="pName">Product Name *</label>
          <input id="pName" class="input" type="text" required value="${esc(existing?.name || '')}" placeholder="e.g. WK Velocity Pro Sneaker">
        </div>
        <div class="form-group">
          <label for="pCat">Category *</label>
          <select id="pCat" class="select" required>
            ${state.categories.map(c => `<option value="${esc(c.id)}" ${existing?.categoryId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="pSku">SKU Code</label>
          <input id="pSku" class="input" type="text" value="${esc(existing?.sku || '')}" placeholder="Auto-generated if empty">
        </div>
        <div class="form-group">
          <label for="pBrand">Brand</label>
          <input id="pBrand" class="input" type="text" value="${esc(existing?.brand || 'WK Shoes')}">
        </div>
        <div class="form-group">
          <label for="pCost">Cost Price (Rs.) * <small style="color:var(--muted);">(Admin only)</small></label>
          <input id="pCost" class="input" type="number" min="0" required value="${existing ? existing.costPrice : 6500}">
        </div>
        <div class="form-group">
          <label for="pSell">Selling Price (Rs.) *</label>
          <input id="pSell" class="input" type="number" min="0" required value="${existing ? existing.sellingPrice : 10900}">
        </div>
        <div class="form-group">
          <label for="pCompare">Compare-At / Original Price (Rs., optional)</label>
          <input id="pCompare" class="input" type="number" min="0" value="${existing ? (existing.compareAtPrice || 0) : 0}">
        </div>
        <div class="form-group">
          <label for="pColor">Colorway / Material</label>
          <input id="pColor" class="input" type="text" value="${esc(existing?.color || '')}" placeholder="e.g. Black / Gold Mesh">
        </div>

        <div class="form-group full" style="background:#f9f8f4; padding:10px 12px; border-radius:8px; font-size:0.86rem;">
          Estimated Profit per Pair: <strong id="pProfitPreview" style="color:var(--green);">Rs. 0</strong>
        </div>

        <div class="form-group full">
          <label for="pDesc">Product Description</label>
          <textarea id="pDesc" class="textarea" rows="2">${esc(existing?.description || '')}</textarea>
        </div>

        <div class="form-group full">
          <label>Product Images (Upload from PC or Paste Image URL)</label>
          <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
            <input type="file" id="pFileUpload" accept="image/png,image/jpeg,image/webp" style="font-size:0.84rem;">
            <input type="url" id="pImgUrlInput" class="input" style="flex:1; min-width:200px;" placeholder="Or paste image URL (/assets/... or https://...)">
            <button type="button" class="btn btn-outline btn-xs" id="addImgUrlBtn">Add URL</button>
          </div>
          <div id="pImgList" style="display:flex; gap:10px; flex-wrap:wrap; margin-top:10px;"></div>
        </div>

        <div class="form-group full">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <label>Sizes &amp; Stock Quantities *</label>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-outline btn-xs" id="presetMenBtn">Men 39-44</button>
              <button type="button" class="btn btn-outline btn-xs" id="presetWomenBtn">Women 36-40</button>
              <button type="button" class="btn btn-dark btn-xs" id="addSizeRowBtn">+ Add Size</button>
            </div>
          </div>
          <div class="size-editor-list" id="sizeEditorList"></div>
        </div>

        <div class="form-group">
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer;">
            <input type="checkbox" id="pActive" ${existing?.active !== false ? 'checked' : ''}> Visible in Online Store
          </label>
        </div>
        <div class="form-group">
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer;">
            <input type="checkbox" id="pFeatured" ${existing?.featured ? 'checked' : ''}> Feature on Hero / Top
          </label>
        </div>

        <div class="form-group full" style="display:flex; justify-content:flex-end; gap:10px; flex-direction:row;">
          <button type="submit" class="btn btn-primary">${isEdit ? 'Save Product Changes' : 'Create Product'}</button>
        </div>
      </form>
    `);

    function updateProfitPreview() {
      const sell = Number($('#pSell').value || 0);
      const cost = Number($('#pCost').value || 0);
      const diff = sell - cost;
      $('#pProfitPreview').textContent = formatRs(diff);
      $('#pProfitPreview').style.color = diff >= 0 ? 'var(--green)' : 'var(--red)';
    }
    updateProfitPreview();
    $('#pSell').addEventListener('input', updateProfitPreview);
    $('#pCost').addEventListener('input', updateProfitPreview);

    function renderImgs() {
      $('#pImgList').innerHTML = images.map((src, idx) => `
        <div style="position:relative; border:1px solid var(--border); border-radius:8px; padding:4px; background:#fff;">
          <img src="${esc(src)}" style="width:72px; height:72px; object-fit:cover; border-radius:6px;" alt="">
          <button type="button" data-rm-img="${idx}" style="position:absolute;top:-6px;right:-6px;width:20px;height:20px;border-radius:50%;border:none;background:var(--red);color:#fff;cursor:pointer;font-size:0.75rem;">&times;</button>
        </div>
      `).join('');
      $$('[data-rm-img]').forEach(b => {
        b.onclick = () => {
          images.splice(Number(b.dataset.rmImg), 1);
          renderImgs();
        };
      });
    }
    renderImgs();

    $('#addImgUrlBtn').onclick = () => {
      const u = $('#pImgUrlInput').value.trim();
      if (!u) return;
      images.push(u);
      $('#pImgUrlInput').value = '';
      renderImgs();
    };

    $('#pFileUpload').onchange = (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const res = await api('/api/admin/upload', {
            method: 'POST',
            body: JSON.stringify({ filename: file.name, dataUrl: reader.result })
          });
          images.unshift(res.url);
          renderImgs();
          showToast('Image uploaded!');
        } catch (err) {
          showToast(err.message);
        }
      };
      reader.readAsDataURL(file);
    };

    function renderSizeRows() {
      $('#sizeEditorList').innerHTML = sizeEntries.map((row, idx) => `
        <div class="size-row">
          <input type="text" value="${esc(row.size)}" data-sz-name="${idx}" placeholder="Sz" style="width:46px;" title="Shoe size">
          <input type="number" min="0" value="${row.qty}" data-sz-qty="${idx}" title="Stock quantity">
          <button type="button" data-rm-sz="${idx}" style="background:none;border:none;color:var(--red);cursor:pointer;font-weight:700;">&times;</button>
        </div>
      `).join('');
      $$('[data-sz-name]').forEach(inp => inp.oninput = () => sizeEntries[Number(inp.dataset.szName)].size = inp.value.trim());
      $$('[data-sz-qty]').forEach(inp => inp.oninput = () => sizeEntries[Number(inp.dataset.szQty)].qty = Math.max(0, Number(inp.value || 0)));
      $$('[data-rm-sz]').forEach(btn => btn.onclick = () => {
        sizeEntries.splice(Number(btn.dataset.rmSz), 1);
        renderSizeRows();
      });
    }
    renderSizeRows();

    $('#addSizeRowBtn').onclick = () => {
      sizeEntries.push({ size: '45', qty: 2 });
      renderSizeRows();
    };
    $('#presetMenBtn').onclick = () => {
      sizeEntries.splice(0, sizeEntries.length, ...['39', '40', '41', '42', '43', '44'].map(s => ({ size: s, qty: 4 })));
      renderSizeRows();
    };
    $('#presetWomenBtn').onclick = () => {
      sizeEntries.splice(0, sizeEntries.length, ...['36', '37', '38', '39', '40'].map(s => ({ size: s, qty: 4 })));
      renderSizeRows();
    };

    $('#productForm').onsubmit = async (e) => {
      e.preventDefault();
      const sizesObj = {};
      for (const r of sizeEntries) {
        if (r.size) sizesObj[r.size] = Math.max(0, Number(r.qty || 0));
      }
      const payload = {
        name: $('#pName').value.trim(),
        categoryId: $('#pCat').value,
        sku: $('#pSku').value.trim(),
        brand: $('#pBrand').value.trim(),
        costPrice: Number($('#pCost').value),
        sellingPrice: Number($('#pSell').value),
        compareAtPrice: Number($('#pCompare').value || 0),
        color: $('#pColor').value.trim(),
        description: $('#pDesc').value.trim(),
        images: images.length ? images : ['/assets/products/sneaker-black-gold.jpg'],
        sizes: sizesObj,
        active: $('#pActive').checked,
        featured: $('#pFeatured').checked
      };

      try {
        if (isEdit) {
          await api('/api/admin/products/' + encodeURIComponent(existing.id), {
            method: 'PUT',
            body: JSON.stringify(payload)
          });
        } else {
          await api('/api/admin/products', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
        }
        closeModal();
        await refreshAllData();
        renderCurrentTab();
        showToast(isEdit ? 'Product updated.' : 'Product added.');
      } catch (err) {
        showToast(err.message);
      }
    };
  }

  // ---------- 4. CATEGORIES MANAGEMENT ----------

  function renderCategoriesTab(root) {
    root.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <h3 class="panel-title">Shoe Categories (${state.categories.length})</h3>
          <button type="button" class="btn btn-primary" id="newCatBtn">+ Add Category</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Order</th><th>Name</th><th>Description</th><th>Products</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              ${state.categories.map(c => `
                <tr>
                  <td>${c.sortOrder}</td>
                  <td><strong>${esc(c.name)}</strong><div style="font-size:0.75rem; color:var(--muted);">/${esc(c.slug)}</div></td>
                  <td>${esc(c.description || '')}</td>
                  <td><strong>${c.productCount || 0}</strong></td>
                  <td><span class="status-badge" style="background:${c.active ? '#dcfce7' : '#e5e7eb'}; color:${c.active ? '#166534' : '#374151'};">${c.active ? 'Active' : 'Hidden'}</span></td>
                  <td>
                    <div style="display:flex; gap:6px;">
                      <button type="button" class="btn btn-dark btn-xs" data-edit-cat="${esc(c.id)}">Edit</button>
                      <button type="button" class="btn btn-danger btn-xs" data-del-cat="${esc(c.id)}">Delete</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $('#newCatBtn').onclick = () => openCategoryModal(null);
    $$('[data-edit-cat]', root).forEach(b => b.onclick = () => openCategoryModal(b.dataset.editCat));
    $$('[data-del-cat]', root).forEach(b => b.onclick = () => handleDeleteCategory(b.dataset.delCat));
  }

  function openCategoryModal(catId) {
    const existing = catId ? state.categories.find(c => c.id === catId) : null;
    const isEdit = Boolean(existing);
    openModal(isEdit ? `Edit Category: ${existing.name}` : 'Add Category', `
      <form id="catForm" class="form-grid">
        <div class="form-group">
          <label for="cName">Category Name *</label>
          <input id="cName" class="input" type="text" required value="${esc(existing?.name || '')}">
        </div>
        <div class="form-group">
          <label for="cOrder">Sort Order</label>
          <input id="cOrder" class="input" type="number" value="${existing ? existing.sortOrder : (state.categories.length + 1)}">
        </div>
        <div class="form-group full">
          <label for="cDesc">Description</label>
          <input id="cDesc" class="input" type="text" value="${esc(existing?.description || '')}">
        </div>
        <div class="form-group full">
          <label style="display:flex; align-items:center; gap:8px;">
            <input type="checkbox" id="cActive" ${existing?.active !== false ? 'checked' : ''}> Active on Storefront
          </label>
        </div>
        <div class="form-group full" style="display:flex; justify-content:flex-end;">
          <button type="submit" class="btn btn-primary">${isEdit ? 'Save Category' : 'Create Category'}</button>
        </div>
      </form>
    `);

    $('#catForm').onsubmit = async (e) => {
      e.preventDefault();
      const payload = {
        name: $('#cName').value.trim(),
        sortOrder: Number($('#cOrder').value || 1),
        description: $('#cDesc').value.trim(),
        active: $('#cActive').checked
      };
      try {
        if (isEdit) {
          await api('/api/admin/categories/' + encodeURIComponent(existing.id), {
            method: 'PUT',
            body: JSON.stringify(payload)
          });
        } else {
          await api('/api/admin/categories', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
        }
        closeModal();
        await refreshAllData();
        renderCurrentTab();
        showToast(isEdit ? 'Category updated.' : 'Category created.');
      } catch (err) {
        showToast(err.message);
      }
    };
  }

  async function handleDeleteCategory(catId) {
    const cat = state.categories.find(c => c.id === catId);
    if (!cat) return;
    if ((cat.productCount || 0) === 0) {
      if (!confirm(`Delete category "${cat.name}"?`)) return;
      try {
        await api('/api/admin/categories/' + encodeURIComponent(catId), { method: 'DELETE' });
        await refreshAllData();
        renderCurrentTab();
        showToast('Category deleted.');
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    const others = state.categories.filter(c => c.id !== catId);
    if (others.length === 0) {
      showToast('Create another category before deleting the last one.');
      return;
    }

    openModal(`Reassign Products Before Deleting "${cat.name}"`, `
      <form id="reassignForm" style="display:grid; gap:14px;">
        <p style="margin:0;">
          <strong>${cat.productCount}</strong> shoe product(s) currently belong to <strong>${esc(cat.name)}</strong>. Choose where to move them:
        </p>
        <select id="reassignTarget" class="select">
          ${others.map(o => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}
        </select>
        <div style="display:flex; justify-content:flex-end; gap:8px;">
          <button type="submit" class="btn btn-danger">Move Products &amp; Delete Category</button>
        </div>
      </form>
    `);
    $('#reassignForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const target = $('#reassignTarget').value;
        await api(`/api/admin/categories/${encodeURIComponent(catId)}?reassignTo=${encodeURIComponent(target)}`, {
          method: 'DELETE'
        });
        closeModal();
        await refreshAllData();
        renderCurrentTab();
        showToast('Products moved and category deleted.');
      } catch (err) {
        showToast(err.message);
      }
    };
  }

  // ---------- 5. INVENTORY MANAGEMENT ----------

  function renderInventoryTab(root) {
    const inv = (state.analytics && state.analytics.inventoryStats) || {};
    const filtered = state.products.filter(p => {
      if (state.inventoryFilter === 'LOW' && p.stockStatus !== 'LOW_STOCK') return false;
      if (state.inventoryFilter === 'OUT' && p.stockStatus !== 'OUT_OF_STOCK') return false;
      if (state.inventorySearch) {
        const hay = `${p.name} ${p.sku}`.toLowerCase();
        if (!hay.includes(state.inventorySearch.toLowerCase())) return false;
      }
      return true;
    });

    root.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card"><span class="kpi-label">Total Pairs in Stock</span><span class="kpi-value">${inv.totalUnitsInStock || 0}</span></div>
        <div class="kpi-card"><span class="kpi-label">Inventory Cost Value</span><span class="kpi-value">${formatRs(inv.totalCostValue)}</span></div>
        <div class="kpi-card"><span class="kpi-label">Inventory Retail Value</span><span class="kpi-value">${formatRs(inv.totalRetailValue)}</span></div>
        <div class="kpi-card"><span class="kpi-label">Low / Out Alerts</span><span class="kpi-value">${(inv.lowStockCount || 0) + (inv.outOfStockCount || 0)}</span><span class="kpi-sub">${inv.lowStockCount || 0} low &bull; ${inv.outOfStockCount || 0} out of stock</span></div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <h3 class="panel-title">Live Size-by-Size Inventory Control</h3>
          <div class="toolbar">
            <input type="search" id="invSearchIn" class="input" placeholder="Search shoe or SKU..." value="${esc(state.inventorySearch)}">
            <select id="invStatusFilter" class="select">
              <option value="ALL" ${state.inventoryFilter === 'ALL' ? 'selected' : ''}>All Stock Levels</option>
              <option value="LOW" ${state.inventoryFilter === 'LOW' ? 'selected' : ''}>Low Stock Only</option>
              <option value="OUT" ${state.inventoryFilter === 'OUT' ? 'selected' : ''}>Out of Stock Only</option>
            </select>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Shoe</th><th>Total</th><th>Size Stock Matrix (Edit Quantities)</th><th>Action</th></tr>
            </thead>
            <tbody>
              ${filtered.map(p => `
                <tr data-inv-row="${esc(p.id)}">
                  <td>
                    <strong>${esc(p.name)}</strong>
                    <div style="font-size:0.75rem; color:var(--muted);">${esc(p.sku)}</div>
                  </td>
                  <td><span class="status-badge st-${esc(p.stockStatus)}">${p.totalStock} pairs</span></td>
                  <td>
                    <div style="display:flex; flex-wrap:wrap; gap:8px;">
                      ${Object.entries(p.sizes || {}).map(([sz, q]) => `
                        <label style="display:inline-flex; align-items:center; gap:4px; background:#f9f8f4; border:1px solid var(--border); padding:4px 7px; border-radius:6px; font-size:0.78rem;">
                          <strong>Sz ${esc(sz)}</strong>
                          <input type="number" min="0" value="${Number(q)}" data-inv-sz="${esc(sz)}" style="width:52px; padding:2px 4px; border:1px solid var(--border); border-radius:4px; text-align:center;">
                        </label>
                      `).join('')}
                    </div>
                  </td>
                  <td><button type="button" class="btn btn-primary btn-xs" data-save-inv="${esc(p.id)}">Save Stock</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $('#invSearchIn').addEventListener('input', (e) => {
      state.inventorySearch = e.target.value;
      renderInventoryTab(root);
      $('#invSearchIn').focus();
    });
    $('#invStatusFilter').addEventListener('change', (e) => {
      state.inventoryFilter = e.target.value;
      renderInventoryTab(root);
    });
    $$('[data-save-inv]', root).forEach(btn => {
      btn.onclick = async () => {
        const pid = btn.dataset.saveInv;
        const row = $(`[data-inv-row="${pid}"]`, root);
        const sizes = {};
        $$('[data-inv-sz]', row).forEach(inp => {
          sizes[inp.dataset.invSz] = Math.max(0, Number(inp.value || 0));
        });
        try {
          await api('/api/admin/inventory/' + encodeURIComponent(pid), {
            method: 'PATCH',
            body: JSON.stringify({ sizes })
          });
          await refreshAllData();
          renderCurrentTab();
          showToast('Inventory stock updated.');
        } catch (err) {
          showToast(err.message);
        }
      };
    });
  }

  // ---------- 6. STORE SETTINGS & ADMIN SECURITY ----------

  function renderSettingsTab(root) {
    const s = state.settings || {};
    root.innerHTML = `
      <div class="equal-col">
        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">WK Shoes Store &amp; WhatsApp Settings</h3>
          </div>
          <form id="storeSettingsForm" class="form-grid">
            <div class="form-group">
              <label for="stShopName">Shop Name</label>
              <input id="stShopName" class="input" value="${esc(s.shopName || 'WK Shoes')}" required>
            </div>
            <div class="form-group">
              <label for="stWhatsapp">WhatsApp Order Number</label>
              <input id="stWhatsapp" class="input" value="${esc(s.whatsappLocal || '0767462070')}" required>
            </div>
            <div class="form-group">
              <label for="stEmail">Store Email</label>
              <input id="stEmail" class="input" type="email" value="${esc(s.email || '')}">
            </div>
            <div class="form-group">
              <label for="stLowStock">Low Stock Alert Threshold (pairs)</label>
              <input id="stLowStock" class="input" type="number" min="1" value="${s.lowStockThreshold ?? 3}">
            </div>
            <div class="form-group full">
              <label for="stAddress">Store Address (Sri Lanka)</label>
              <input id="stAddress" class="input" value="${esc(s.address || '')}">
            </div>
            <div class="form-group">
              <label for="stColFee">Colombo &amp; Gampaha Delivery Fee (Rs.)</label>
              <input id="stColFee" class="input" type="number" min="0" value="${s.colomboDeliveryFee ?? 350}">
            </div>
            <div class="form-group">
              <label for="stOutFee">Other Districts Delivery Fee (Rs.)</label>
              <input id="stOutFee" class="input" type="number" min="0" value="${s.outstationDeliveryFee ?? 500}">
            </div>
            <div class="form-group full">
              <label for="stFreeTh">Free Delivery Threshold (Rs., set 0 to disable)</label>
              <input id="stFreeTh" class="input" type="number" min="0" value="${s.freeDeliveryThreshold ?? 18000}">
            </div>
            <div class="form-group full">
              <label for="stBank">Bank Transfer Account Details</label>
              <textarea id="stBank" class="textarea" rows="2">${esc(s.bankDetails || '')}</textarea>
            </div>
            <div class="form-group full">
              <label for="stHeroHead">Hero Headline</label>
              <input id="stHeroHead" class="input" value="${esc(s.heroHeadline || '')}">
            </div>
            <div class="form-group full">
              <label for="stHeroSub">Hero Subheadline</label>
              <textarea id="stHeroSub" class="textarea" rows="2">${esc(s.heroSubheadline || '')}</textarea>
            </div>
            <div class="form-group full" style="display:flex; justify-content:flex-end;">
              <button type="submit" class="btn btn-primary">Save Store Settings</button>
            </div>
          </form>
        </div>

        <div class="panel" style="height:fit-content;">
          <div class="panel-header">
            <h3 class="panel-title">Admin Login Credentials</h3>
          </div>
          <form id="credentialsForm" style="display:grid; gap:14px;">
            <div class="form-group">
              <label for="credCurrent">Current Password *</label>
              <input id="credCurrent" class="input" type="password" required autocomplete="current-password">
            </div>
            <div class="form-group">
              <label for="credUser">Admin Username *</label>
              <input id="credUser" class="input" type="text" required minlength="3" value="${esc(state.user?.username || 'admin')}">
            </div>
            <div class="form-group">
              <label for="credNewPass">New Password (leave blank to keep current)</label>
              <input id="credNewPass" class="input" type="password" minlength="6" placeholder="At least 6 characters">
            </div>
            <button type="submit" class="btn btn-dark">Update Admin Credentials</button>
          </form>
        </div>
      </div>
    `;

    $('#storeSettingsForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/admin/settings', {
          method: 'PUT',
          body: JSON.stringify({
            shopName: $('#stShopName').value.trim(),
            whatsappLocal: $('#stWhatsapp').value.trim(),
            email: $('#stEmail').value.trim(),
            lowStockThreshold: Number($('#stLowStock').value || 3),
            address: $('#stAddress').value.trim(),
            colomboDeliveryFee: Number($('#stColFee').value || 0),
            outstationDeliveryFee: Number($('#stOutFee').value || 0),
            freeDeliveryThreshold: Number($('#stFreeTh').value || 0),
            bankDetails: $('#stBank').value.trim(),
            heroHeadline: $('#stHeroHead').value.trim(),
            heroSubheadline: $('#stHeroSub').value.trim()
          })
        });
        await refreshAllData();
        showToast('Store settings saved.');
      } catch (err) {
        showToast(err.message);
      }
    };

    $('#credentialsForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/admin/credentials', {
          method: 'POST',
          body: JSON.stringify({
            currentPassword: $('#credCurrent').value,
            newUsername: $('#credUser').value.trim(),
            newPassword: $('#credNewPass').value
          })
        });
        state.user = res;
        showApp();
        $('#credCurrent').value = '';
        $('#credNewPass').value = '';
        showToast('Admin credentials updated.');
      } catch (err) {
        showToast(err.message);
      }
    };
  }

  // ---------- Modal Helpers ----------

  function openModal(title, html) {
    $('#adminModalTitle').textContent = title;
    $('#adminModalBody').innerHTML = html;
    $('#adminModal').classList.add('open');
  }

  function closeModal() {
    $('#adminModal').classList.remove('open');
  }

  // ---------- Event Wiring ----------

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = $('#loginError');
    errBox.style.display = 'none';
    const btn = $('#loginSubmitBtn');
    btn.disabled = true;
    try {
      const user = await api('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({
          username: $('#loginUsername').value.trim(),
          password: $('#loginPassword').value
        })
      });
      state.user = user;
      showApp();
      await refreshAllData();
      renderCurrentTab();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.style.display = 'block';
    } finally {
      btn.disabled = false;
    }
  });

  $('#logoutBtn').addEventListener('click', async () => {
    await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
    showLogin();
  });

  $$('.side-link').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('#mobileSideToggle').addEventListener('click', () => {
    $('#sidebar').classList.toggle('open');
  });

  $('#refreshAllBtn').addEventListener('click', async () => {
    await refreshAllData();
    renderCurrentTab();
    showToast('Dashboard refreshed.');
  });

  $('#quickAddProductBtn').addEventListener('click', () => {
    switchTab('products');
    openProductModal(null);
  });

  $('#goChangePassBtn').addEventListener('click', () => switchTab('settings'));
  $('#adminModalClose').addEventListener('click', closeModal);
  $('#adminModal').addEventListener('click', (e) => {
    if (e.target === $('#adminModal')) closeModal();
  });

  initSession();
})();
