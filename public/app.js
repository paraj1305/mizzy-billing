'use strict';

// Kids Stall Billing — Vanilla JS Frontend (Zero inline styles, zero external deps)

const state = {
  view: 'dashboard',
  categories: ['Bottom', 'Top', 'Night Suit', 'Pair', 'Bottle', 'Lunch Box', 'Milk Bottle'],
  bottleTypes: ['Elephant', 'Sheep', 'Panda', 'Tumbler', 'Coffee Mug', '250 ml', 'School Bottle'],
  sizeOptions: ['1-2 Year', '2-3 Years', '3-4 Years', '4-5 Years', '5-6 Years', '6-7 Years', '7-8 Years', '8-9 Years', '9-10 Years', '10-11 Years'],
  paymentModes: ['UPI', 'Cash'],
  authenticated: false,
  settings: {
    stall_name: 'Mizzy Kids Essentials',
    event_name: 'Clothes | Water Bottles | Lunch Boxes | Ethnic Wear',
    phone: '8758449262',
    website: 'www.themizzy.com',
    instagram: '@HEYMIZZY',
    address: '',
    invoice_prefix: 'INV',
    footer_note: 'Thank you for shopping with Mizzy Kids Essentials!',
    currency_symbol: '₹',
  },
  editingBillId: null,
  editingInvoiceNo: null,
  editingBillDate: null,
  discountVisible: false,
  activeModalBillId: null,
  pendingDeleteBillId: null,
  bills: [],
  searchTimer: null,
};

function getTodayDateStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(amount, decimals = 2) {
  const symbol = state.settings.currency_symbol || '₹';
  const num = Number(amount || 0);
  const formatted = num.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${symbol}${formatted}`;
}

function formatDatePretty(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return dateStr || '';
  const [y, m, d] = dateStr.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d} ${months[Number(m) - 1] || m} ${y}`;
}

function formatDateTime(dateStr, isoStr) {
  const datePart = formatDatePretty(dateStr);
  if (!isoStr) return datePart;
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return datePart;
  const timePart = dt.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  return `${datePart}, ${timePart}`;
}

function categoryBadgeClass(category) {
  switch (category) {
    case 'Bottom':
      return 'badge-bottom';
    case 'Top':
      return 'badge-top';
    case 'Night Suit':
      return 'badge-night-suit';
    case 'Pair':
      return 'badge-pair';
    case 'Bottle':
      return 'badge-bottle';
    default:
      return 'badge-subtype';
  }
}

function paymentBadgeClass(mode) {
  switch (mode) {
    case 'Cash':
      return 'badge-pay-cash';
    case 'Card':
      return 'badge-pay-card';
    default:
      return 'badge-pay-upi';
  }
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  window.setTimeout(() => {
    toast.remove();
  }, 3400);
}

async function apiFetch(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  if (response.status === 401 && !url.startsWith('/api/auth/')) {
    showPinLockScreen();
    throw new Error('Please unlock with your 4-digit PIN.');
  }

  if (!response.ok) {
    let errMsg = `Request failed (${response.status})`;
    try {
      const data = await response.json();
      if (data && data.error) errMsg = data.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(errMsg);
  }

  return response.json();
}

function triggerPdfDownload(billId) {
  const link = document.createElement('a');
  link.href = `/api/bills/${billId}/pdf`;
  link.setAttribute('download', '');
  document.body.appendChild(link);
  link.click();
  link.remove();
  showToast('PDF invoice download started.', 'success');
}

function updateBrandHeader() {
  document.getElementById('header-stall-name').textContent = state.settings.stall_name || 'Kids Clothing Stall';
  document.getElementById('header-event-name').textContent = state.settings.event_name || '';
  document.title = `${state.settings.stall_name || 'Kids Stall'} — Billing`;
}

function populateStaticSelects() {
  const filterCat = document.getElementById('filter-category');
  filterCat.innerHTML =
    '<option value="">All Categories</option>' +
    state.categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

  const filterPay = document.getElementById('filter-payment');
  filterPay.innerHTML =
    '<option value="">All Modes</option>' +
    state.paymentModes.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');

  const payGroup = document.getElementById('payment-mode-group');
  payGroup.innerHTML = state.paymentModes
    .map(
      (mode, idx) => `
      <div class="pill-option">
        <input
          class="pill-radio"
          type="radio"
          name="payment_mode"
          id="pay-${escapeHtml(mode.toLowerCase())}"
          value="${escapeHtml(mode)}"
          ${idx === 0 ? 'checked' : ''}
        />
        <label class="pill-label" for="pay-${escapeHtml(mode.toLowerCase())}">${escapeHtml(mode)}</label>
      </div>
    `
    )
    .join('');
}

function switchView(viewName) {
  state.view = viewName;
  const views = ['dashboard', 'new-bill', 'bills'];
  views.forEach((v) => {
    const section = document.getElementById(`view-${v}`);
    section.classList.toggle('is-hidden', v !== viewName);
  });

  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.nav === viewName);
  });

  window.scrollTo({ top: 0, behavior: 'auto' });

  if (viewName === 'dashboard') {
    loadDashboard();
  } else if (viewName === 'bills') {
    loadBills();
  }
}

/* ==================== DASHBOARD ==================== */

async function loadDashboard() {
  const dateSelect = document.getElementById('dashboard-date-filter');
  const selectedDate = dateSelect.value;
  const query = selectedDate ? `?date=${encodeURIComponent(selectedDate)}` : '';

  try {
    const data = await apiFetch(`/api/dashboard${query}`);
    renderDashboard(data);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderDashboard(data) {
  const { summary, category_breakdown, payment_breakdown, bottle_breakdown, daily_sales, recent_bills, available_dates, filter_date } = data;

  // Populate date dropdown preserving selection
  const dateSelect = document.getElementById('dashboard-date-filter');
  const dateOptions = ['<option value="">All Event Days</option>'];
  for (const d of available_dates) {
    const label = d === data.today_date ? `Today (${formatDatePretty(d)})` : formatDatePretty(d);
    dateOptions.push(
      `<option value="${escapeHtml(d)}"${d === filter_date ? ' selected' : ''}>${escapeHtml(label)}</option>`
    );
  }
  dateSelect.innerHTML = dateOptions.join('');

  // KPI cards
  document.getElementById('kpi-total-revenue').textContent = formatMoney(summary.total_revenue, 0);
  document.getElementById('kpi-avg-bill').textContent = `Avg bill: ${formatMoney(summary.avg_bill_value, 0)}`;
  document.getElementById('kpi-total-bills').textContent = String(summary.total_bills);
  document.getElementById('kpi-total-discounts').textContent = `Discounts: ${formatMoney(summary.total_discounts, 0)}`;
  document.getElementById('kpi-total-items').textContent = String(summary.total_items);
  document.getElementById('kpi-today-revenue').textContent = formatMoney(summary.today_revenue, 0);
  document.getElementById('kpi-today-bills').textContent = `${summary.today_bills} bill${summary.today_bills === 1 ? '' : 's'} today`;

  // Category breakdown with native <progress>
  const catContainer = document.getElementById('dashboard-categories');
  const maxCatRevenue = Math.max(1, ...category_breakdown.map((c) => c.revenue));
  catContainer.innerHTML = category_breakdown
    .map(
      (cat) => `
      <div class="metric-row">
        <div class="metric-row-top">
          <span class="metric-name">
            <span class="badge ${categoryBadgeClass(cat.category)}">${escapeHtml(cat.category)}</span>
          </span>
          <span class="metric-numbers tabular-nums">
            <strong>${escapeHtml(formatMoney(cat.revenue, 0))}</strong>
            <span class="metric-sub">${cat.qty} sold</span>
          </span>
        </div>
        <progress class="metric-bar" max="${maxCatRevenue}" value="${cat.revenue}" aria-label="${escapeHtml(cat.category)} sales"></progress>
      </div>
    `
    )
    .join('');

  // Payment breakdown
  const payContainer = document.getElementById('dashboard-payments');
  const maxPayRevenue = Math.max(1, ...payment_breakdown.map((p) => p.revenue));
  payContainer.innerHTML = payment_breakdown
    .map(
      (p) => `
      <div class="metric-row">
        <div class="metric-row-top">
          <span class="metric-name">
            <span class="badge ${paymentBadgeClass(p.mode)}">${escapeHtml(p.mode)}</span>
          </span>
          <span class="metric-numbers tabular-nums">
            <strong>${escapeHtml(formatMoney(p.revenue, 0))}</strong>
            <span class="metric-sub">${p.count} bill${p.count === 1 ? '' : 's'}</span>
          </span>
        </div>
        <progress class="metric-bar metric-bar-accent" max="${maxPayRevenue}" value="${p.revenue}" aria-label="${escapeHtml(p.mode)} collections"></progress>
      </div>
    `
    )
    .join('');

  // Bottle breakdown
  const bottleContainer = document.getElementById('dashboard-bottles');
  if (bottle_breakdown.length === 0) {
    bottleContainer.innerHTML = '<p class="cell-secondary">No bottles sold yet.</p>';
  } else {
    bottleContainer.innerHTML = bottle_breakdown
      .map(
        (b) => `
        <div class="stat-chip">
          <span>${escapeHtml(b.bottle_type)}</span>
          <span class="stat-chip-count tabular-nums">${b.qty}</span>
        </div>
      `
      )
      .join('');
  }

  // Daily sales
  const dailyContainer = document.getElementById('dashboard-daily');
  if (daily_sales.length === 0) {
    dailyContainer.innerHTML = '<p class="cell-secondary">No daily sales recorded yet.</p>';
  } else {
    dailyContainer.innerHTML = `
      <table class="daily-table">
        <thead>
          <tr>
            <th>Date</th>
            <th class="text-right">Bills</th>
            <th class="text-right">Sales</th>
          </tr>
        </thead>
        <tbody>
          ${daily_sales
            .map(
              (day) => `
              <tr>
                <td>${escapeHtml(day.bill_date === data.today_date ? `Today (${formatDatePretty(day.bill_date)})` : formatDatePretty(day.bill_date))}</td>
                <td class="text-right tabular-nums">${day.bills_count}</td>
                <td class="text-right tabular-nums"><strong>${escapeHtml(formatMoney(day.revenue, 0))}</strong></td>
              </tr>
            `
            )
            .join('')}
        </tbody>
      </table>
    `;
  }

  // Recent bills
  const recentContainer = document.getElementById('dashboard-recent-bills');
  if (recent_bills.length === 0) {
    recentContainer.innerHTML = renderEmptyBillsHtml('No bills yet', 'Create your first customer bill to see sales analytics and generate PDF invoices.');
  } else {
    recentContainer.innerHTML = renderBillsCollectionHtml(recent_bills, { compact: true });
  }
}

/* ==================== BILLS RENDERING ==================== */

function renderEmptyBillsHtml(title, desc) {
  return `
    <div class="empty-state">
      <div class="empty-state-icon" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
          <polyline points="14 2 14 8 20 8"></polyline>
        </svg>
      </div>
      <h3 class="empty-state-title">${escapeHtml(title)}</h3>
      <p class="empty-state-desc">${escapeHtml(desc)}</p>
      <button type="button" class="btn btn-primary btn-sm" data-go-new-bill>Create First Bill</button>
    </div>
  `;
}

function renderItemBadgesHtml(items) {
  return items
    .map((item) => {
      const extras = [];
      if (item.bottle_type) extras.push(escapeHtml(item.bottle_type));
      if (item.size) extras.push(escapeHtml(item.size));
      const extraText = extras.length ? ` · ${extras.join(' · ')}` : '';
      return `<span class="badge ${categoryBadgeClass(item.category)}" title="${escapeHtml(item.product_title)} (${item.quantity})">${escapeHtml(item.category)}${extraText} ×${item.quantity}</span>`;
    })
    .join('');
}

function renderBillsCollectionHtml(bills, { compact = false } = {}) {
  const rowsHtml = bills
    .map(
      (bill) => `
      <tr>
        <td>
          <div class="invoice-code">${escapeHtml(bill.invoice_no)}</div>
          <div class="cell-secondary">${escapeHtml(formatDatePretty(bill.bill_date))}</div>
        </td>
        <td>
          <div class="cell-primary">${escapeHtml(bill.customer_name)}</div>
          <div class="cell-secondary">${escapeHtml(bill.mobile_no)}</div>
        </td>
        <td>
          <div class="items-preview">${renderItemBadgesHtml(bill.items)}</div>
        </td>
        <td>
          <span class="badge ${paymentBadgeClass(bill.payment_mode)}">${escapeHtml(bill.payment_mode)}</span>
        </td>
        <td class="text-right tabular-nums">
          <strong>${escapeHtml(formatMoney(bill.total_amount, 2))}</strong>
        </td>
        <td class="text-right">
          <div class="row-actions">
            <button type="button" class="btn btn-primary btn-sm" data-action-pdf="${bill.id}">PDF</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action-view="${bill.id}">View</button>
            ${
              compact
                ? ''
                : `
              <button type="button" class="btn btn-ghost btn-sm" data-action-edit="${bill.id}">Edit</button>
              <button type="button" class="btn btn-danger-soft btn-sm" data-action-delete="${bill.id}">Delete</button>
            `
            }
          </div>
        </td>
      </tr>
    `
    )
    .join('');

  const mobileCardsHtml = bills
    .map(
      (bill) => `
      <div class="mobile-bill-card">
        <div class="mobile-bill-top">
          <div>
            <span class="invoice-code">${escapeHtml(bill.invoice_no)}</span>
            <div class="cell-primary">${escapeHtml(bill.customer_name)}</div>
            <div class="cell-secondary">${escapeHtml(bill.mobile_no)} · ${escapeHtml(formatDatePretty(bill.bill_date))}</div>
          </div>
          <div class="text-right">
            <div class="mobile-bill-amount tabular-nums">${escapeHtml(formatMoney(bill.total_amount, 2))}</div>
            <span class="badge ${paymentBadgeClass(bill.payment_mode)}">${escapeHtml(bill.payment_mode)}</span>
          </div>
        </div>
        <div class="items-preview">${renderItemBadgesHtml(bill.items)}</div>
        <div class="mobile-bill-actions">
          <button type="button" class="btn btn-primary btn-sm" data-action-pdf="${bill.id}">Generate PDF</button>
          <button type="button" class="btn btn-secondary btn-sm" data-action-view="${bill.id}">View</button>
          ${
            compact
              ? ''
              : `
            <button type="button" class="btn btn-ghost btn-sm" data-action-edit="${bill.id}">Edit</button>
            <button type="button" class="btn btn-danger-soft btn-sm" data-action-delete="${bill.id}">Delete</button>
          `
          }
        </div>
      </div>
    `
    )
    .join('');

  return `
    <div class="table-wrap desktop-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Invoice</th>
            <th>Customer</th>
            <th>Items</th>
            <th>Payment</th>
            <th class="text-right">Total</th>
            <th class="text-right">Actions</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
    <div class="mobile-bills-list">${mobileCardsHtml}</div>
  `;
}

async function loadBills() {
  const params = new URLSearchParams();
  const search = document.getElementById('filter-search').value.trim();
  const category = document.getElementById('filter-category').value;
  const paymentMode = document.getElementById('filter-payment').value;
  const date = document.getElementById('filter-date').value;

  if (search) params.set('search', search);
  if (category) params.set('category', category);
  if (paymentMode) params.set('payment_mode', paymentMode);
  if (date) params.set('date', date);

  const qs = params.toString();
  try {
    const data = await apiFetch(`/api/bills${qs ? `?${qs}` : ''}`);
    state.bills = data.bills || [];
    const container = document.getElementById('bills-list-content');
    if (state.bills.length === 0) {
      const hasFilters = Boolean(search || category || paymentMode || date);
      container.innerHTML = renderEmptyBillsHtml(
        hasFilters ? 'No matching bills' : 'No bills saved yet',
        hasFilters
          ? 'Try clearing your search or filters to see other bills.'
          : 'Start billing customers during your event stall and download PDF receipts.'
      );
    } else {
      container.innerHTML = renderBillsCollectionHtml(state.bills);
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/* ==================== BILL BUILDER FORM ==================== */

function createItemRowElement(initial = {}) {
  const row = document.createElement('div');
  row.className = 'item-card';

  const selectedCategory = initial.category || state.categories[0];
  const selectedBottle = initial.bottle_type || '';
  const selectedSize = initial.size || '';
  const isBottle = selectedCategory === 'Bottle';

  const categoryOptions = state.categories
    .map(
      (cat) =>
        `<option value="${escapeHtml(cat)}"${cat === selectedCategory ? ' selected' : ''}>${escapeHtml(cat)}</option>`
    )
    .join('');

  const sizeOptionsHtml =
    '<option value="">Optional</option>' +
    state.sizeOptions
      .map(
        (sz) =>
          `<option value="${escapeHtml(sz)}"${sz === selectedSize ? ' selected' : ''}>${escapeHtml(sz)}</option>`
      )
      .join('');

  const bottleOptions =
    '<option value="">-- Optional: Select bottle type --</option>' +
    state.bottleTypes
      .map(
        (bt) =>
          `<option value="${escapeHtml(bt)}"${bt === selectedBottle ? ' selected' : ''}>${escapeHtml(bt)}</option>`
      )
      .join('');

  const rowUid = `item-${Math.random().toString(36).slice(2, 9)}`;

  row.innerHTML = `
    <div class="item-card-header">
      <span class="item-row-badge">Product</span>
      <button type="button" class="btn btn-danger-soft btn-sm" data-remove-item aria-label="Remove product row">Remove</button>
    </div>

    <div class="item-fields">
      <div class="field item-field-category">
        <label class="field-label" for="${rowUid}-cat">Category <span class="required-mark">*</span></label>
        <select id="${rowUid}-cat" class="select" data-field="category">
          ${categoryOptions}
        </select>
        <p class="field-error is-hidden" data-error-for="category" role="alert"></p>
      </div>

      <div class="field item-field-size">
        <label class="field-label" for="${rowUid}-size">Size <span class="optional-tag">(opt.)</span></label>
        <select id="${rowUid}-size" class="select" data-field="size">
          ${sizeOptionsHtml}
        </select>
        <p class="field-error is-hidden" data-error-for="size" role="alert"></p>
      </div>

      <div class="field">
        <label class="field-label" for="${rowUid}-qty">Qty</label>
        <input
          id="${rowUid}-qty"
          type="number"
          class="input tabular-nums"
          data-field="quantity"
          min="1"
          max="999"
          step="1"
          value="${escapeHtml(initial.quantity ?? 1)}"
          required
        />
        <p class="field-error is-hidden" data-error-for="quantity" role="alert"></p>
      </div>

      <div class="field">
        <label class="field-label" for="${rowUid}-price">Price (${escapeHtml(state.settings.currency_symbol || '₹')})</label>
        <input
          id="${rowUid}-price"
          type="number"
          class="input tabular-nums"
          data-field="unit_price"
          min="0"
          step="0.01"
          placeholder="0"
          value="${escapeHtml(initial.unit_price ?? '')}"
          required
        />
        <p class="field-error is-hidden" data-error-for="unit_price" role="alert"></p>
      </div>
    </div>

    <div class="item-bottle-row${isBottle ? '' : ' is-hidden'}" data-bottle-wrapper>
      <label class="item-bottle-label" for="${rowUid}-bottle">Bottle Type (Optional)</label>
      <div class="item-bottle-control">
        <select id="${rowUid}-bottle" class="select" data-field="bottle_type">
          ${bottleOptions}
        </select>
        <p class="field-error is-hidden" data-error-for="bottle_type" role="alert"></p>
      </div>
    </div>

    <div class="item-footer">
      <span>Line total:</span>
      <span class="item-line-total tabular-nums" data-line-total>${escapeHtml(formatMoney(0))}</span>
    </div>
  `;

  return row;
}

function refreshItemRowNumbersAndButtons() {
  const rows = Array.from(document.querySelectorAll('#items-container .item-card'));
  rows.forEach((row, index) => {
    const badge = row.querySelector('.item-row-badge');
    if (badge) badge.textContent = `Product #${index + 1}`;
    const removeBtn = row.querySelector('[data-remove-item]');
    if (removeBtn) removeBtn.disabled = rows.length === 1;
  });
}

function addItemRow(initial = {}, focusCategory = false) {
  const container = document.getElementById('items-container');
  const row = createItemRowElement(initial);
  container.appendChild(row);
  refreshItemRowNumbersAndButtons();
  recalculateSummary();
  if (focusCategory) {
    const catSelect = row.querySelector('[data-field="category"]');
    if (catSelect) catSelect.focus();
  }
}

function setDiscountPanelVisible(visible) {
  state.discountVisible = Boolean(visible);
  const panel = document.getElementById('discount-field-panel');
  const btn = document.getElementById('toggle-discount-btn');
  panel.classList.toggle('is-hidden', !state.discountVisible);
  btn.setAttribute('aria-expanded', state.discountVisible ? 'true' : 'false');
  btn.textContent = state.discountVisible ? '− Remove Discount' : '+ Add Discount';
  btn.classList.toggle('btn-danger-soft', state.discountVisible);
  btn.classList.toggle('btn-soft', !state.discountVisible);
  if (!state.discountVisible) {
    document.getElementById('discount-type').value = 'amount';
    document.getElementById('discount-value').value = '0';
    setControlError(
      document.getElementById('discount-value'),
      document.getElementById('error-discount-value'),
      ''
    );
  }
  recalculateSummary();
}

function recalculateSummary() {
  const rows = Array.from(document.querySelectorAll('#items-container .item-card'));
  let subtotal = 0;
  let totalQty = 0;

  rows.forEach((row) => {
    const qty = Math.max(0, Number.parseInt(row.querySelector('[data-field="quantity"]').value || '0', 10) || 0);
    const price = Math.max(0, Number(row.querySelector('[data-field="unit_price"]').value || '0') || 0);
    const lineTotal = Math.round((qty * price + Number.EPSILON) * 100) / 100;
    subtotal += lineTotal;
    totalQty += qty;
    row.querySelector('[data-line-total]').textContent = formatMoney(lineTotal);
  });

  const discountType = document.getElementById('discount-type').value;
  const discountValue = Math.max(0, Number(document.getElementById('discount-value').value || '0') || 0);
  let discountAmount = 0;
  if (discountType === 'percent') {
    discountAmount = (subtotal * Math.min(100, discountValue)) / 100;
  } else {
    discountAmount = Math.min(subtotal, discountValue);
  }
  discountAmount = Math.round((discountAmount + Number.EPSILON) * 100) / 100;
  const total = Math.max(0, Math.round((subtotal - discountAmount + Number.EPSILON) * 100) / 100);

  document.getElementById('summary-item-count').textContent = `${totalQty} (${rows.length} line${rows.length === 1 ? '' : 's'})`;
  document.getElementById('summary-subtotal').textContent = formatMoney(subtotal);
  document.getElementById('summary-discount').textContent = `- ${formatMoney(discountAmount)}`;
  document.getElementById('summary-discount-row').classList.toggle('is-hidden', discountAmount <= 0);
  document.getElementById('summary-total').textContent = formatMoney(total);
}

function setControlError(inputEl, errorEl, message) {
  if (!errorEl) return;
  if (message) {
    errorEl.textContent = message;
    errorEl.classList.remove('is-hidden');
    if (inputEl) {
      inputEl.classList.add('is-invalid');
      inputEl.setAttribute('aria-invalid', 'true');
    }
  } else {
    errorEl.textContent = '';
    errorEl.classList.add('is-hidden');
    if (inputEl) {
      inputEl.classList.remove('is-invalid');
      inputEl.removeAttribute('aria-invalid');
    }
  }
}

function clearAllBillErrors() {
  setControlError(
    document.getElementById('customer-name'),
    document.getElementById('error-customer-name'),
    ''
  );
  setControlError(
    document.getElementById('mobile-no'),
    document.getElementById('error-mobile-no'),
    ''
  );
  setControlError(
    document.getElementById('discount-value'),
    document.getElementById('error-discount-value'),
    ''
  );
  setControlError(null, document.getElementById('error-bill-form'), '');

  document.querySelectorAll('#items-container .item-card').forEach((row) => {
    ['category', 'size', 'quantity', 'unit_price', 'bottle_type'].forEach((field) => {
      setControlError(
        row.querySelector(`[data-field="${field}"]`),
        row.querySelector(`[data-error-for="${field}"]`),
        ''
      );
    });
  });
}

function validateBillFormClient() {
  clearAllBillErrors();
  let firstInvalid = null;
  let hasErrors = false;

  const mark = (inputEl, errorEl, message) => {
    setControlError(inputEl, errorEl, message);
    hasErrors = true;
    if (!firstInvalid && inputEl) firstInvalid = inputEl;
  };

  const nameEl = document.getElementById('customer-name');
  const nameVal = nameEl.value.trim();
  if (!nameVal) {
    mark(nameEl, document.getElementById('error-customer-name'), 'Customer name is required.');
  } else if (nameVal.length > 100) {
    mark(nameEl, document.getElementById('error-customer-name'), 'Customer name must be under 100 characters.');
  }

  const mobileEl = document.getElementById('mobile-no');
  const mobileVal = mobileEl.value.trim();
  if (!mobileVal) {
    mark(mobileEl, document.getElementById('error-mobile-no'), 'Mobile number is required.');
  } else if (!/^[0-9+\-\s()]{7,18}$/.test(mobileVal)) {
    mark(mobileEl, document.getElementById('error-mobile-no'), 'Please enter a valid mobile number (7 to 18 digits).');
  }

  const rows = Array.from(document.querySelectorAll('#items-container .item-card'));
  let subtotal = 0;

  rows.forEach((row) => {
    const catEl = row.querySelector('[data-field="category"]');
    if (!state.categories.includes(catEl.value)) {
      mark(catEl, row.querySelector('[data-error-for="category"]'), 'Please select a valid category.');
    }

    const qtyEl = row.querySelector('[data-field="quantity"]');
    const qtyRaw = qtyEl.value.trim();
    const qtyNum = Number(qtyRaw);
    if (!qtyRaw || !Number.isInteger(qtyNum) || qtyNum < 1 || qtyNum > 999) {
      mark(qtyEl, row.querySelector('[data-error-for="quantity"]'), 'Enter qty 1 to 999.');
    }

    const priceEl = row.querySelector('[data-field="unit_price"]');
    const priceRaw = priceEl.value.trim();
    const priceNum = Number(priceRaw);
    if (priceRaw === '' || !Number.isFinite(priceNum) || priceNum < 0 || priceNum > 1000000) {
      mark(priceEl, row.querySelector('[data-error-for="unit_price"]'), 'Enter a valid price.');
    } else if (Number.isInteger(qtyNum) && qtyNum >= 1) {
      subtotal += qtyNum * priceNum;
    }
  });

  if (state.discountVisible) {
    const discType = document.getElementById('discount-type').value;
    const discEl = document.getElementById('discount-value');
    const discRaw = discEl.value.trim();
    const discNum = Number(discRaw === '' ? 0 : discRaw);
    if (!Number.isFinite(discNum) || discNum < 0) {
      mark(discEl, document.getElementById('error-discount-value'), 'Discount must be 0 or higher.');
    } else if (discType === 'percent' && discNum > 100) {
      mark(discEl, document.getElementById('error-discount-value'), 'Discount % cannot exceed 100%.');
    } else if (discType === 'amount' && discNum > subtotal) {
      mark(discEl, document.getElementById('error-discount-value'), 'Discount cannot exceed subtotal.');
    }
  }

  if (firstInvalid) {
    firstInvalid.focus();
  }

  return !hasErrors;
}

function applyServerBillErrorInline(message) {
  const text = String(message || 'Could not save bill. Please check the form.');
  const lower = text.toLowerCase();

  // Check item-level error: "Item #2: ..."
  const itemMatch = text.match(/^Item\s+#(\d+):\s*(.+)$/i);
  if (itemMatch) {
    const idx = Number(itemMatch[1]) - 1;
    const reason = itemMatch[2];
    const row = document.querySelectorAll('#items-container .item-card')[idx];
    if (row) {
      let field = 'category';
      if (/quantity|qty/i.test(reason)) field = 'quantity';
      else if (/price/i.test(reason)) field = 'unit_price';
      else if (/bottle/i.test(reason)) field = 'bottle_type';
      else if (/size/i.test(reason)) field = 'size';
      const inputEl = row.querySelector(`[data-field="${field}"]`);
      setControlError(inputEl, row.querySelector(`[data-error-for="${field}"]`), reason);
      if (inputEl) inputEl.focus();
      return;
    }
  }

  if (lower.includes('customer name')) {
    const el = document.getElementById('customer-name');
    setControlError(el, document.getElementById('error-customer-name'), text);
    el.focus();
    return;
  }
  if (lower.includes('mobile')) {
    const el = document.getElementById('mobile-no');
    setControlError(el, document.getElementById('error-mobile-no'), text);
    el.focus();
    return;
  }
  if (lower.includes('discount')) {
    const el = document.getElementById('discount-value');
    setControlError(el, document.getElementById('error-discount-value'), text);
    el.focus();
    return;
  }

  setControlError(null, document.getElementById('error-bill-form'), text);
}

function resetBillForm() {
  state.editingBillId = null;
  state.editingInvoiceNo = null;
  state.editingBillDate = null;

  document.getElementById('bill-form').reset();
  setDiscountPanelVisible(false);

  const firstPayRadio = document.querySelector('input[name="payment_mode"]');
  if (firstPayRadio) firstPayRadio.checked = true;

  document.getElementById('bill-form-title').textContent = 'Create New Bill';
  document.getElementById('edit-mode-banner').classList.add('is-hidden');
  document.getElementById('save-only-btn').textContent = 'Save Bill';

  const container = document.getElementById('items-container');
  container.innerHTML = '';
  addItemRow();
  clearAllBillErrors();
}

function loadBillIntoEditor(bill) {
  state.editingBillId = bill.id;
  state.editingInvoiceNo = bill.invoice_no;
  state.editingBillDate = bill.bill_date || getTodayDateStr();

  document.getElementById('customer-name').value = bill.customer_name;
  document.getElementById('mobile-no').value = bill.mobile_no;
  document.getElementById('discount-type').value = bill.discount_type || 'amount';
  document.getElementById('discount-value').value = bill.discount_value || 0;
  setDiscountPanelVisible(Number(bill.discount_value || 0) > 0);

  const payRadio = document.querySelector(`input[name="payment_mode"][value="${bill.payment_mode}"]`);
  if (payRadio) {
    payRadio.checked = true;
  } else {
    const firstPayRadio = document.querySelector('input[name="payment_mode"]');
    if (firstPayRadio) firstPayRadio.checked = true;
  }

  const container = document.getElementById('items-container');
  container.innerHTML = '';
  (bill.items || []).forEach((item) => addItemRow(item));
  if (!bill.items || bill.items.length === 0) addItemRow();

  document.getElementById('bill-form-title').textContent = `Edit Bill ${bill.invoice_no}`;
  document.getElementById('edit-mode-text').textContent = `Editing invoice ${bill.invoice_no} — changes update the saved SQLite record.`;
  document.getElementById('edit-mode-banner').classList.remove('is-hidden');
  document.getElementById('save-only-btn').textContent = 'Update Bill';

  recalculateSummary();
  switchView('new-bill');
}

function collectBillPayload() {
  const payRadio = document.querySelector('input[name="payment_mode"]:checked');
  const items = Array.from(document.querySelectorAll('#items-container .item-card')).map((row) => {
    const category = row.querySelector('[data-field="category"]').value;
    const bottleVal = row.querySelector('[data-field="bottle_type"]').value;
    const sizeVal = row.querySelector('[data-field="size"]').value;
    return {
      product_title: category === 'Bottle' && bottleVal ? `${category} - ${bottleVal}` : category,
      category,
      bottle_type: category === 'Bottle' && bottleVal ? bottleVal : null,
      size: sizeVal || null,
      quantity: Number.parseInt(row.querySelector('[data-field="quantity"]').value, 10),
      unit_price: Number(row.querySelector('[data-field="unit_price"]').value),
    };
  });

  return {
    customer_name: document.getElementById('customer-name').value.trim(),
    mobile_no: document.getElementById('mobile-no').value.trim(),
    bill_date: state.editingBillDate || getTodayDateStr(),
    payment_mode: payRadio ? payRadio.value : 'UPI',
    discount_type: state.discountVisible ? document.getElementById('discount-type').value : 'amount',
    discount_value: state.discountVisible ? Number(document.getElementById('discount-value').value || 0) : 0,
    notes: '',
    items,
  };
}

async function handleBillSubmit(event) {
  event.preventDefault();
  if (!validateBillFormClient()) {
    return;
  }

  const payload = collectBillPayload();

  const saveOnlyBtn = document.getElementById('save-only-btn');
  saveOnlyBtn.disabled = true;

  try {
    let result;
    const wasEditing = Boolean(state.editingBillId);
    if (wasEditing) {
      result = await apiFetch(`/api/bills/${state.editingBillId}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    } else {
      result = await apiFetch('/api/bills', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    }

    const savedBill = result.bill;
    showToast(
      wasEditing
        ? `Updated ${savedBill.invoice_no}!`
        : `Saved bill ${savedBill.invoice_no} (${formatMoney(savedBill.total_amount)})`,
      'success'
    );

    resetBillForm();
    if (wasEditing) {
      switchView('bills');
    } else {
      const nameInput = document.getElementById('customer-name');
      if (nameInput && window.innerWidth > 768) {
        nameInput.focus();
      }
    }
  } catch (err) {
    applyServerBillErrorInline(err.message);
  } finally {
    saveOnlyBtn.disabled = false;
  }
}

/* ==================== MODALS ==================== */

function openModal(modalId) {
  document.getElementById(modalId).classList.remove('is-hidden');
}

function closeModal(modalId) {
  document.getElementById(modalId).classList.add('is-hidden');
}

function openBillPreviewModal(bill) {
  state.activeModalBillId = bill.id;
  document.getElementById('view-bill-title').textContent = `Invoice ${bill.invoice_no}`;

  const contactParts = [];
  if (state.settings.website) contactParts.push(state.settings.website);
  if (state.settings.phone) contactParts.push(`Ph: ${state.settings.phone}`);
  if (state.settings.address) contactParts.push(state.settings.address);

  const itemsRows = bill.items
    .map(
      (item, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(item.product_title)}</strong></td>
        <td>
          <span class="badge ${categoryBadgeClass(item.category)}">${escapeHtml(item.category)}</span>
          ${item.bottle_type ? `<span class="badge badge-subtype">${escapeHtml(item.bottle_type)}</span>` : ''}
          ${item.size ? `<span class="badge badge-subtype">${escapeHtml(item.size)}</span>` : ''}
        </td>
        <td class="text-right tabular-nums">${item.quantity}</td>
        <td class="text-right tabular-nums">${escapeHtml(formatMoney(item.unit_price))}</td>
        <td class="text-right tabular-nums"><strong>${escapeHtml(formatMoney(item.line_total))}</strong></td>
      </tr>
    `
    )
    .join('');

  document.getElementById('view-bill-body').innerHTML = `
    <div class="invoice-preview">
      <div class="invoice-banner">
        <div>
          <img src="/logo.png" alt="${escapeHtml(state.settings.stall_name)}" class="invoice-logo" />
        </div>
        <div class="invoice-meta-right">
          <div class="invoice-doc-label">Retail Invoice</div>
          <div class="invoice-number">${escapeHtml(bill.invoice_no)}</div>
          <div class="invoice-stall-meta">${escapeHtml(formatDateTime(bill.bill_date, bill.created_at))}</div>
          ${contactParts.length ? `<div class="invoice-stall-meta">${escapeHtml(contactParts.join(' · '))}</div>` : ''}
        </div>
      </div>
      <div class="invoice-rainbow-bar" aria-hidden="true"></div>

      <div class="invoice-body">
        <div class="invoice-info-grid">
          <div class="invoice-info-box">
            <div class="invoice-info-label">Bill To</div>
            <div class="cell-primary">${escapeHtml(bill.customer_name)}</div>
            <div class="cell-secondary">Mobile: ${escapeHtml(bill.mobile_no)}</div>
          </div>
          <div class="invoice-info-box invoice-info-box-brand">
            <div class="invoice-info-label">Payment Info</div>
            <div class="cell-primary">Mode: ${escapeHtml(bill.payment_mode)}</div>
            <div class="cell-secondary">Total Qty: ${bill.total_qty} item${bill.total_qty === 1 ? '' : 's'}</div>
          </div>
        </div>

        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Product Title</th>
                <th>Category</th>
                <th class="text-right">Qty</th>
                <th class="text-right">Rate</th>
                <th class="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>${itemsRows}</tbody>
          </table>
        </div>

        ${bill.notes ? `<div class="cell-secondary"><strong>Notes:</strong> ${escapeHtml(bill.notes)}</div>` : ''}

        <div class="invoice-totals">
          <div class="invoice-total-row">
            <span>Subtotal</span>
            <span class="tabular-nums">${escapeHtml(formatMoney(bill.subtotal))}</span>
          </div>
          ${
            bill.discount_amount > 0
              ? `
            <div class="invoice-total-row summary-line-discount">
              <span>Discount${bill.discount_type === 'percent' ? ` (${bill.discount_value}%)` : ''}</span>
              <span class="tabular-nums">- ${escapeHtml(formatMoney(bill.discount_amount))}</span>
            </div>
          `
              : ''
          }
          <div class="invoice-total-row invoice-total-grand">
            <span>Grand Total</span>
            <span class="tabular-nums">${escapeHtml(formatMoney(bill.total_amount))}</span>
          </div>
        </div>

        <div class="invoice-connect-card">
          <div class="invoice-connect-details">
            <div class="invoice-info-label">Connect With Us</div>
            ${state.settings.website ? `<div><strong>Website:</strong> ${escapeHtml(state.settings.website)}</div>` : ''}
            ${state.settings.phone ? `<div><strong>WhatsApp:</strong> ${escapeHtml(state.settings.phone)}</div>` : ''}
            ${state.settings.instagram ? `<div><strong>Instagram:</strong> ${escapeHtml(state.settings.instagram)}</div>` : ''}
            ${state.settings.event_name ? `<div class="invoice-connect-lineup">${escapeHtml(state.settings.event_name)}</div>` : ''}
          </div>
          <div class="invoice-qr-box">
            <img src="/instagram-qr.png" alt="Instagram QR code for ${escapeHtml(state.settings.instagram || '@HEYMIZZY')}" class="invoice-qr-img" />
            <span class="invoice-qr-handle">${escapeHtml((state.settings.instagram || '@HEYMIZZY').toUpperCase())}</span>
          </div>
        </div>

        <div class="invoice-footer-note">
          <span>${escapeHtml(state.settings.footer_note || 'Thank you for shopping with Mizzy Kids Essentials!')}</span>
        </div>
      </div>
    </div>
  `;

  openModal('view-bill-modal');
}

function openSettingsModal() {
  document.getElementById('setting-stall-name').value = state.settings.stall_name || '';
  document.getElementById('setting-event-name').value = state.settings.event_name || '';
  document.getElementById('setting-phone').value = state.settings.phone || '';
  document.getElementById('setting-website').value = state.settings.website || '';
  document.getElementById('setting-instagram').value = state.settings.instagram || '';
  document.getElementById('setting-prefix').value = state.settings.invoice_prefix || 'INV';
  document.getElementById('setting-address').value = state.settings.address || '';
  document.getElementById('setting-footer').value = state.settings.footer_note || '';
  document.getElementById('setting-new-pin').value = '';
  openModal('settings-modal');
}

async function handleSettingsSubmit(event) {
  event.preventDefault();
  const btn = document.getElementById('save-settings-btn');
  btn.disabled = true;

  try {
    const newPin = document.getElementById('setting-new-pin').value.trim();
    if (newPin && !/^\d{4}$/.test(newPin)) {
      throw new Error('New PIN must be exactly 4 digits.');
    }

    const updated = await apiFetch('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        stall_name: document.getElementById('setting-stall-name').value.trim(),
        event_name: document.getElementById('setting-event-name').value.trim(),
        phone: document.getElementById('setting-phone').value.trim(),
        website: document.getElementById('setting-website').value.trim(),
        instagram: document.getElementById('setting-instagram').value.trim(),
        invoice_prefix: document.getElementById('setting-prefix').value.trim() || 'INV',
        address: document.getElementById('setting-address').value.trim(),
        footer_note: document.getElementById('setting-footer').value.trim(),
      }),
    });

    if (newPin) {
      await apiFetch('/api/auth/pin', {
        method: 'PUT',
        body: JSON.stringify({ new_pin: newPin }),
      });
    }

    state.settings = updated;
    updateBrandHeader();
    closeModal('settings-modal');
    showToast(newPin ? 'Settings and PIN updated!' : 'Stall settings saved.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function handleConfirmDelete() {
  if (!state.pendingDeleteBillId) return;
  const btn = document.getElementById('confirm-delete-btn');
  btn.disabled = true;

  try {
    await apiFetch(`/api/bills/${state.pendingDeleteBillId}`, { method: 'DELETE' });
    closeModal('delete-modal');
    state.pendingDeleteBillId = null;
    showToast('Bill deleted.', 'info');
    if (state.view === 'bills') loadBills();
    if (state.view === 'dashboard') loadDashboard();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

/* ==================== EVENT WIRING ==================== */

function bindEvents() {
  // Navigation tabs (desktop + mobile)
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView(btn.dataset.nav);
    });
  });

  // Delegated click handlers for dynamic buttons
  document.addEventListener('click', async (event) => {
    const goNew = event.target.closest('[data-go-new-bill]');
    if (goNew) {
      resetBillForm();
      switchView('new-bill');
      return;
    }

    const closeBtn = event.target.closest('[data-close-modal]');
    if (closeBtn) {
      closeModal(closeBtn.dataset.closeModal);
      return;
    }

    const pdfBtn = event.target.closest('[data-action-pdf]');
    if (pdfBtn) {
      triggerPdfDownload(Number(pdfBtn.dataset.actionPdf));
      return;
    }

    const viewBtn = event.target.closest('[data-action-view]');
    if (viewBtn) {
      try {
        const data = await apiFetch(`/api/bills/${Number(viewBtn.dataset.actionView)}`);
        openBillPreviewModal(data.bill);
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const editBtn = event.target.closest('[data-action-edit]');
    if (editBtn) {
      try {
        const data = await apiFetch(`/api/bills/${Number(editBtn.dataset.actionEdit)}`);
        loadBillIntoEditor(data.bill);
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const delBtn = event.target.closest('[data-action-delete]');
    if (delBtn) {
      const id = Number(delBtn.dataset.actionDelete);
      const found = state.bills.find((b) => b.id === id);
      state.pendingDeleteBillId = id;
      document.getElementById('delete-message').textContent = found
        ? `Permanently delete ${found.invoice_no} for ${found.customer_name}? This cannot be undone.`
        : 'Permanently delete this bill? This cannot be undone.';
      openModal('delete-modal');
      return;
    }

    const removeItemBtn = event.target.closest('[data-remove-item]');
    if (removeItemBtn) {
      const row = removeItemBtn.closest('.item-card');
      const allRows = document.querySelectorAll('#items-container .item-card');
      if (row && allRows.length > 1) {
        row.remove();
        refreshItemRowNumbersAndButtons();
        recalculateSummary();
      }
    }
  });

  // Backdrop click closes modal
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) {
        backdrop.classList.add('is-hidden');
      }
    });
  });

  // Escape key closes open modals & export menu
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop:not(.is-hidden)').forEach((m) => m.classList.add('is-hidden'));
      closeExportMenu();
    }
  });

  // Dashboard controls
  document.getElementById('dashboard-date-filter').addEventListener('change', loadDashboard);
  document.getElementById('view-all-bills-btn').addEventListener('click', () => switchView('bills'));

  // Bill form controls
  document.getElementById('bill-form').addEventListener('submit', handleBillSubmit);
  document.getElementById('toggle-discount-btn').addEventListener('click', () => {
    setDiscountPanelVisible(!state.discountVisible);
    if (state.discountVisible) {
      const discInput = document.getElementById('discount-value');
      if (discInput) discInput.focus();
    }
  });
  document.getElementById('add-item-btn').addEventListener('click', () => addItemRow({}, true));
  document.getElementById('reset-bill-form-btn').addEventListener('click', () => {
    resetBillForm();
    showToast('Form cleared.', 'info');
  });
  document.getElementById('cancel-edit-btn').addEventListener('click', () => {
    resetBillForm();
    switchView('bills');
  });

  // Clear inline field error immediately as user fixes a field
  document.getElementById('customer-name').addEventListener('input', (event) => {
    setControlError(event.target, document.getElementById('error-customer-name'), '');
    setControlError(null, document.getElementById('error-bill-form'), '');
  });
  document.getElementById('mobile-no').addEventListener('input', (event) => {
    setControlError(event.target, document.getElementById('error-mobile-no'), '');
    setControlError(null, document.getElementById('error-bill-form'), '');
  });

  // Dynamic item row updates (Bottle conditional dropdown + live totals + clear inline error)
  const itemsContainer = document.getElementById('items-container');
  itemsContainer.addEventListener('change', (event) => {
    const field = event.target.dataset.field;
    const row = event.target.closest('.item-card');
    if (field && row) {
      setControlError(event.target, row.querySelector(`[data-error-for="${field}"]`), '');
    }
    if (field === 'category') {
      const isBottle = event.target.value === 'Bottle';
      const wrapper = row.querySelector('[data-bottle-wrapper]');
      wrapper.classList.toggle('is-hidden', !isBottle);
      if (!isBottle) {
        const bottleSelect = row.querySelector('[data-field="bottle_type"]');
        bottleSelect.value = '';
        setControlError(bottleSelect, row.querySelector('[data-error-for="bottle_type"]'), '');
      }
    }
    recalculateSummary();
  });

  itemsContainer.addEventListener('input', (event) => {
    const field = event.target.dataset.field;
    const row = event.target.closest('.item-card');
    if (field && row) {
      setControlError(event.target, row.querySelector(`[data-error-for="${field}"]`), '');
    }
    if (field === 'quantity' || field === 'unit_price') {
      recalculateSummary();
    }
  });

  document.getElementById('discount-type').addEventListener('change', () => {
    setControlError(document.getElementById('discount-value'), document.getElementById('error-discount-value'), '');
    recalculateSummary();
  });
  document.getElementById('discount-value').addEventListener('input', (event) => {
    setControlError(event.target, document.getElementById('error-discount-value'), '');
    recalculateSummary();
  });

  // Bills filters
  document.getElementById('filter-search').addEventListener('input', () => {
    window.clearTimeout(state.searchTimer);
    state.searchTimer = window.setTimeout(loadBills, 200);
  });
  document.getElementById('filter-category').addEventListener('change', loadBills);
  document.getElementById('filter-payment').addEventListener('change', loadBills);
  document.getElementById('filter-date').addEventListener('change', loadBills);
  document.getElementById('clear-filters-btn').addEventListener('click', () => {
    document.getElementById('filter-search').value = '';
    document.getElementById('filter-category').value = '';
    document.getElementById('filter-payment').value = '';
    document.getElementById('filter-date').value = '';
    loadBills();
  });

  // Export dropdown (Excel or PDF)
  const exportMenu = document.getElementById('export-menu');
  const exportToggleBtn = document.getElementById('export-toggle-btn');
  const exportDropdown = document.getElementById('export-dropdown');

  function closeExportMenu() {
    exportDropdown.classList.add('is-hidden');
    exportToggleBtn.setAttribute('aria-expanded', 'false');
  }

  exportToggleBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    const isHidden = exportDropdown.classList.contains('is-hidden');
    exportDropdown.classList.toggle('is-hidden', !isHidden);
    exportToggleBtn.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
  });

  document.addEventListener('click', (event) => {
    if (!exportMenu.contains(event.target)) {
      closeExportMenu();
    }
  });

  exportDropdown.addEventListener('click', (event) => {
    const option = event.target.closest('[data-export-format]');
    if (!option) return;
    const format = option.dataset.exportFormat;
    closeExportMenu();

    const params = new URLSearchParams();
    const search = document.getElementById('filter-search').value.trim();
    const category = document.getElementById('filter-category').value;
    const paymentMode = document.getElementById('filter-payment').value;
    const date = document.getElementById('filter-date').value;
    if (search) params.set('search', search);
    if (category) params.set('category', category);
    if (paymentMode) params.set('payment_mode', paymentMode);
    if (date) params.set('date', date);
    const qs = params.toString();

    const endpoint = format === 'excel' ? '/api/bills/export/excel' : '/api/bills/export/pdf';
    window.location.href = `${endpoint}${qs ? `?${qs}` : ''}`;
    showToast(
      format === 'excel' ? 'Downloading Excel (.xlsx) report...' : 'Downloading PDF sales report...',
      'success'
    );
  });

  // Modal actions
  document.getElementById('download-modal-pdf-btn').addEventListener('click', () => {
    if (state.activeModalBillId) triggerPdfDownload(state.activeModalBillId);
  });
  document.getElementById('print-bill-btn').addEventListener('click', () => {
    window.print();
  });
  document.getElementById('lock-app-btn').addEventListener('click', handleLockApp);
  document.getElementById('pin-form').addEventListener('submit', handlePinUnlock);
  document.getElementById('open-settings-btn').addEventListener('click', openSettingsModal);
  document.getElementById('settings-form').addEventListener('submit', handleSettingsSubmit);
  document.getElementById('confirm-delete-btn').addEventListener('click', handleConfirmDelete);
}

/* ==================== PIN LOCK AUTH ==================== */

function showPinLockScreen() {
  state.authenticated = false;
  document.getElementById('pin-error').classList.add('is-hidden');
  document.getElementById('pin-input').value = '';
  document.getElementById('pin-lock-screen').classList.remove('is-hidden');
  window.setTimeout(() => {
    const pinInput = document.getElementById('pin-input');
    if (pinInput) pinInput.focus();
  }, 50);
}

function hidePinLockScreen() {
  state.authenticated = true;
  document.getElementById('pin-lock-screen').classList.add('is-hidden');
  document.getElementById('pin-error').classList.add('is-hidden');
  document.getElementById('pin-input').value = '';
}

async function handlePinUnlock(event) {
  event.preventDefault();
  const pinInput = document.getElementById('pin-input');
  const pinError = document.getElementById('pin-error');
  const submitBtn = document.getElementById('pin-submit-btn');
  const pin = pinInput.value.trim();

  if (!/^\d{4}$/.test(pin)) {
    pinError.textContent = 'Please enter a 4-digit numeric PIN.';
    pinError.classList.remove('is-hidden');
    pinInput.focus();
    return;
  }

  submitBtn.disabled = true;
  pinError.classList.add('is-hidden');

  try {
    await apiFetch('/api/auth/unlock', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
    hidePinLockScreen();
    await loadAppData();
    showToast('Unlocked!', 'success');
  } catch (err) {
    pinError.textContent = err.message || 'Incorrect PIN.';
    pinError.classList.remove('is-hidden');
    pinInput.value = '';
    pinInput.focus();
  } finally {
    submitBtn.disabled = false;
  }
}

async function handleLockApp() {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // ignore logout error and lock locally
  }
  showPinLockScreen();
}

async function loadAppData() {
  try {
    const meta = await apiFetch('/api/meta');
    state.categories = meta.categories || state.categories;
    state.bottleTypes = meta.bottle_types || state.bottleTypes;
    state.sizeOptions = meta.size_options || state.sizeOptions;
    state.paymentModes = meta.payment_modes || state.paymentModes;
    state.settings = { ...state.settings, ...(meta.settings || {}) };
  } catch (err) {
    showToast(`Could not load config: ${err.message}`, 'error');
  }

  updateBrandHeader();
  populateStaticSelects();
  resetBillForm();
  await loadDashboard();
}

/* ==================== PWA INSTALL & SERVICE WORKER ==================== */

let deferredInstallPrompt = null;

function setupPwa() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service worker registration optional if unsupported
    });
  }

  const installBtn = document.getElementById('install-app-btn');
  if (!installBtn) return;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installBtn.classList.remove('is-hidden');
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installBtn.classList.add('is-hidden');
    showToast('Mizzy Billing installed on your device!', 'success');
  });

  installBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try {
      await deferredInstallPrompt.userChoice;
    } catch {
      // ignore dismissed prompt
    }
    deferredInstallPrompt = null;
    installBtn.classList.add('is-hidden');
  });
}

/* ==================== BOOTSTRAP ==================== */

async function init() {
  bindEvents();
  setupPwa();

  try {
    const auth = await apiFetch('/api/auth/status');
    if (auth && auth.authenticated) {
      hidePinLockScreen();
      await loadAppData();
    } else {
      showPinLockScreen();
    }
  } catch {
    showPinLockScreen();
  }
}

init();
