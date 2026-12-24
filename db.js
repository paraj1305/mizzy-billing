'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const {
  CATEGORIES,
  BOTTLE_TYPES,
  SIZE_OPTIONS,
  PAYMENT_MODES,
  DISCOUNT_TYPES,
  DEFAULT_SETTINGS,
} = require('./constants');

const PIN_SETTING_KEY = 'app_pin_hash';
const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function checkPinHash(pin, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(String(pin), salt, 32);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function hashSessionToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

const DATA_DIR =
  process.env.RAILWAY_VOLUME_MOUNT_PATH ||
  process.env.DATA_DIR ||
  path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'stall.sqlite');

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function getLocalDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function initDb(dbPath = DB_PATH) {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL,
      mobile_no TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      discount_type TEXT NOT NULL DEFAULT 'amount',
      discount_value REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      payment_mode TEXT NOT NULL DEFAULT 'UPI',
      notes TEXT NOT NULL DEFAULT '',
      bill_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bill_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_id INTEGER NOT NULL,
      product_title TEXT NOT NULL,
      category TEXT NOT NULL,
      bottle_type TEXT DEFAULT NULL,
      size TEXT DEFAULT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL DEFAULT 0,
      FOREIGN KEY (bill_id) REFERENCES bills(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_bills_date ON bills(bill_date);
    CREATE INDEX IF NOT EXISTS idx_bills_created ON bills(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_bill_items_bill_id ON bill_items(bill_id);
    CREATE INDEX IF NOT EXISTS idx_bill_items_category ON bill_items(category);
  `);

  // Idempotent migration: add size column to existing databases without losing data
  const itemColumns = db.prepare('PRAGMA table_info(bill_items)').all();
  if (!itemColumns.some((col) => col.name === 'size')) {
    db.exec('ALTER TABLE bill_items ADD COLUMN size TEXT DEFAULT NULL;');
  }

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
  );
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(key, String(value));
  }

  // Ensure default 4-digit PIN is hashed and stored securely (never exposed to clients)
  const existingPin = db.prepare('SELECT value FROM settings WHERE key = ?').get(PIN_SETTING_KEY);
  const envPin = String(process.env.APP_PIN || '').trim();
  if (!existingPin) {
    const initialPin = /^\d{4}$/.test(envPin) ? envPin : '1501';
    insertSetting.run(PIN_SETTING_KEY, hashPin(initialPin));
  } else if (/^\d{4}$/.test(envPin) && !checkPinHash(envPin, existingPin.value)) {
    db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(hashPin(envPin), PIN_SETTING_KEY);
  }

  // Clean expired sessions on startup
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());

  return db;
}

function verifyPin(db, candidatePin) {
  const clean = String(candidatePin ?? '').trim();
  if (!/^\d{4}$/.test(clean)) return false;
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(PIN_SETTING_KEY);
  if (!row) return false;
  return checkPinHash(clean, row.value);
}

function updatePin(db, newPin) {
  const clean = String(newPin ?? '').trim();
  if (!/^\d{4}$/.test(clean)) {
    const err = new Error('PIN must be exactly 4 digits.');
    err.statusCode = 400;
    throw err;
  }
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(PIN_SETTING_KEY, hashPin(clean));
  return true;
}

function createSession(db) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DURATION_MS);
  db.prepare('INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)').run(
    hashSessionToken(token),
    now.toISOString(),
    expires.toISOString()
  );
  return { token, expiresAt: expires.toISOString(), maxAgeSeconds: Math.floor(SESSION_DURATION_MS / 1000) };
}

function validateSession(db, token) {
  if (!token || typeof token !== 'string' || token.length < 32) return false;
  const row = db
    .prepare('SELECT expires_at FROM sessions WHERE token_hash = ?')
    .get(hashSessionToken(token));
  if (!row) return false;
  if (row.expires_at <= new Date().toISOString()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(token));
    return false;
  }
  return true;
}

function deleteSession(db, token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(token));
}

function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings WHERE key != ?').all(PIN_SETTING_KEY);
  const result = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    result[row.key] = row.value;
  }
  return result;
}

function updateSettings(db, payload) {
  const allowedKeys = Object.keys(DEFAULT_SETTINGS);
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );

  db.exec('BEGIN');
  try {
    for (const key of allowedKeys) {
      if (Object.prototype.hasOwnProperty.call(payload, key)) {
        const val = String(payload[key] ?? '').trim();
        if (key === 'stall_name' && !val) {
          throw new Error('Stall name cannot be empty.');
        }
        if (key === 'invoice_prefix' && !/^[A-Za-z0-9-]{1,10}$/.test(val)) {
          throw new Error('Invoice prefix must be 1 to 10 letters, numbers, or dashes.');
        }
        upsert.run(key, val);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getSettings(db);
}

function normalizeAndValidateBill(payload) {
  const errors = [];

  const customerName = String(payload.customer_name ?? '').trim();
  const mobileNo = String(payload.mobile_no ?? '').trim();
  const paymentMode = PAYMENT_MODES.includes(payload.payment_mode)
    ? payload.payment_mode
    : 'UPI';
  const discountType = DISCOUNT_TYPES.includes(payload.discount_type)
    ? payload.discount_type
    : 'amount';
  const discountValueRaw = Number(payload.discount_value ?? 0);
  const discountValue = Number.isFinite(discountValueRaw) && discountValueRaw >= 0
    ? discountValueRaw
    : -1;
  const notes = String(payload.notes ?? '').trim().slice(0, 400);

  if (!customerName) {
    errors.push('Customer name is required.');
  } else if (customerName.length > 100) {
    errors.push('Customer name must be under 100 characters.');
  }

  if (!mobileNo) {
    errors.push('Mobile number is required.');
  } else if (!/^[0-9+\-\s()]{7,18}$/.test(mobileNo)) {
    errors.push('Please enter a valid mobile number (7 to 18 digits/characters).');
  }

  if (discountValue < 0) {
    errors.push('Discount must be zero or a positive number.');
  }

  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  if (rawItems.length === 0) {
    errors.push('Add at least one product item to the bill.');
  }

  const items = [];
  rawItems.forEach((raw, idx) => {
    const rowNo = idx + 1;
    let productTitle = String(raw.product_title ?? '').trim();
    const category = String(raw.category ?? '').trim();
    let bottleType = raw.bottle_type ? String(raw.bottle_type).trim() : null;
    let size = raw.size ? String(raw.size).trim() : null;
    const quantity = Number.parseInt(raw.quantity, 10);
    const unitPrice = Number(raw.unit_price);

    if (productTitle.length > 120) {
      errors.push(`Item #${rowNo}: Product title must be under 120 characters.`);
    }

    if (!CATEGORIES.includes(category)) {
      errors.push(`Item #${rowNo}: Please select a valid category.`);
    }

    if (category === 'Bottle') {
      if (bottleType && !BOTTLE_TYPES.includes(bottleType)) {
        errors.push(`Item #${rowNo}: Invalid bottle type selected.`);
      }
      if (!bottleType) {
        bottleType = null;
      }
    } else {
      bottleType = null;
    }

    if (!productTitle) {
      productTitle = bottleType ? `${category} - ${bottleType}` : category;
    }

    if (size) {
      if (!SIZE_OPTIONS.includes(size)) {
        errors.push(`Item #${rowNo}: Invalid size selected.`);
      }
    } else {
      size = null;
    }

    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      errors.push(`Item #${rowNo}: Quantity must be between 1 and 999.`);
    }

    if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 1000000) {
      errors.push(`Item #${rowNo}: Enter a valid unit price.`);
    }

    const lineTotal = roundMoney(quantity * unitPrice);
    items.push({
      product_title: productTitle,
      category,
      bottle_type: bottleType,
      size,
      quantity,
      unit_price: roundMoney(unitPrice),
      line_total: lineTotal,
    });
  });

  if (errors.length > 0) {
    const err = new Error(errors[0]);
    err.statusCode = 400;
    err.details = errors;
    throw err;
  }

  const subtotal = roundMoney(items.reduce((sum, item) => sum + item.line_total, 0));
  let discountAmount = 0;
  if (discountType === 'percent') {
    if (discountValue > 100) {
      const err = new Error('Discount percentage cannot exceed 100%.');
      err.statusCode = 400;
      throw err;
    }
    discountAmount = roundMoney((subtotal * discountValue) / 100);
  } else {
    discountAmount = roundMoney(Math.min(discountValue, subtotal));
  }

  const totalAmount = roundMoney(Math.max(0, subtotal - discountAmount));

  return {
    customer_name: customerName,
    mobile_no: mobileNo,
    payment_mode: paymentMode,
    discount_type: discountType,
    discount_value: roundMoney(discountValue),
    discount_amount: discountAmount,
    subtotal,
    total_amount: totalAmount,
    notes,
    items,
  };
}

function generateNextInvoiceNo(db) {
  const settings = getSettings(db);
  const prefix = (settings.invoice_prefix || 'INV').toUpperCase();
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM bills').get();
  let nextNum = (row ? row.max_id : 0) + 1;

  // Ensure uniqueness even after manual edits or deletions
  const checkStmt = db.prepare('SELECT 1 FROM bills WHERE invoice_no = ?');
  while (true) {
    const candidate = `${prefix}-${String(nextNum).padStart(4, '0')}`;
    if (!checkStmt.get(candidate)) {
      return candidate;
    }
    nextNum += 1;
  }
}

function attachItemsToBills(db, bills) {
  if (bills.length === 0) return [];
  const ids = bills.map((b) => b.id);
  const placeholders = ids.map(() => '?').join(',');
  const items = db
    .prepare(
      `SELECT id, bill_id, product_title, category, bottle_type, size, quantity, unit_price, line_total
       FROM bill_items
       WHERE bill_id IN (${placeholders})
       ORDER BY id ASC`
    )
    .all(...ids);

  const grouped = new Map();
  for (const item of items) {
    if (!grouped.has(item.bill_id)) {
      grouped.set(item.bill_id, []);
    }
    grouped.get(item.bill_id).push(item);
  }

  return bills.map((bill) => {
    const billItems = grouped.get(bill.id) || [];
    const totalQty = billItems.reduce((sum, item) => sum + item.quantity, 0);
    return {
      ...bill,
      items: billItems,
      total_qty: totalQty,
    };
  });
}

function getBillById(db, id) {
  const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(id);
  if (!bill) return null;
  return attachItemsToBills(db, [bill])[0];
}

function createBill(db, payload) {
  const data = normalizeAndValidateBill(payload);
  const nowIso = new Date().toISOString();
  const billDate =
    typeof payload.bill_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.bill_date)
      ? payload.bill_date
      : getLocalDateString();

  let newBillId;
  db.exec('BEGIN');
  try {
    const invoiceNo = generateNextInvoiceNo(db);
    const insertBill = db.prepare(`
      INSERT INTO bills (
        invoice_no, customer_name, mobile_no,
        subtotal, discount_type, discount_value, discount_amount, total_amount,
        payment_mode, notes, bill_date, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const info = insertBill.run(
      invoiceNo,
      data.customer_name,
      data.mobile_no,
      data.subtotal,
      data.discount_type,
      data.discount_value,
      data.discount_amount,
      data.total_amount,
      data.payment_mode,
      data.notes,
      billDate,
      nowIso,
      nowIso
    );

    newBillId = Number(info.lastInsertRowid);

    const insertItem = db.prepare(`
      INSERT INTO bill_items (
        bill_id, product_title, category, bottle_type, size, quantity, unit_price, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of data.items) {
      insertItem.run(
        newBillId,
        item.product_title,
        item.category,
        item.bottle_type,
        item.size,
        item.quantity,
        item.unit_price,
        item.line_total
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getBillById(db, newBillId);
}

function updateBill(db, id, payload) {
  const existing = db.prepare('SELECT id, bill_date FROM bills WHERE id = ?').get(id);
  if (!existing) return null;

  const data = normalizeAndValidateBill(payload);
  const nowIso = new Date().toISOString();
  const billDate =
    typeof payload.bill_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.bill_date)
      ? payload.bill_date
      : existing.bill_date;

  db.exec('BEGIN');
  try {
    db.prepare(`
      UPDATE bills
      SET customer_name = ?,
          mobile_no = ?,
          subtotal = ?,
          discount_type = ?,
          discount_value = ?,
          discount_amount = ?,
          total_amount = ?,
          payment_mode = ?,
          notes = ?,
          bill_date = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      data.customer_name,
      data.mobile_no,
      data.subtotal,
      data.discount_type,
      data.discount_value,
      data.discount_amount,
      data.total_amount,
      data.payment_mode,
      data.notes,
      billDate,
      nowIso,
      id
    );

    db.prepare('DELETE FROM bill_items WHERE bill_id = ?').run(id);

    const insertItem = db.prepare(`
      INSERT INTO bill_items (
        bill_id, product_title, category, bottle_type, size, quantity, unit_price, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of data.items) {
      insertItem.run(
        id,
        item.product_title,
        item.category,
        item.bottle_type,
        item.size,
        item.quantity,
        item.unit_price,
        item.line_total
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getBillById(db, id);
}

function deleteBill(db, id) {
  const result = db.prepare('DELETE FROM bills WHERE id = ?').run(id);
  return Number(result.changes) > 0;
}

function listBills(db, filters = {}) {
  const where = [];
  const params = [];

  if (filters.date && /^\d{4}-\d{2}-\d{2}$/.test(filters.date)) {
    where.push('b.bill_date = ?');
    params.push(filters.date);
  }

  if (filters.payment_mode && PAYMENT_MODES.includes(filters.payment_mode)) {
    where.push('b.payment_mode = ?');
    params.push(filters.payment_mode);
  }

  if (filters.category && CATEGORIES.includes(filters.category)) {
    where.push(
      'EXISTS (SELECT 1 FROM bill_items bi WHERE bi.bill_id = b.id AND bi.category = ?)'
    );
    params.push(filters.category);
  }

  if (filters.search) {
    const q = `%${String(filters.search).trim()}%`;
    where.push(`(
      b.invoice_no LIKE ? OR
      b.customer_name LIKE ? OR
      b.mobile_no LIKE ? OR
      EXISTS (
        SELECT 1 FROM bill_items bi2
        WHERE bi2.bill_id = b.id AND (
          bi2.product_title LIKE ? OR
          bi2.category LIKE ? OR
          COALESCE(bi2.bottle_type, '') LIKE ? OR
          COALESCE(bi2.size, '') LIKE ?
        )
      )
    )`);
    params.push(q, q, q, q, q, q, q);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const bills = db
    .prepare(`SELECT b.* FROM bills b ${whereClause} ORDER BY b.id DESC`)
    .all(...params);

  return attachItemsToBills(db, bills);
}

function getAvailableDates(db) {
  const rows = db
    .prepare('SELECT DISTINCT bill_date FROM bills ORDER BY bill_date DESC')
    .all();
  return rows.map((r) => r.bill_date);
}

function getDashboardStats(db, dateFilter = '') {
  const hasDate = /^\d{4}-\d{2}-\d{2}$/.test(dateFilter);
  const whereBill = hasDate ? 'WHERE bill_date = ?' : '';
  const whereJoin = hasDate ? 'WHERE b.bill_date = ?' : '';
  const params = hasDate ? [dateFilter] : [];

  const todayStr = getLocalDateString();
  const totals = db
    .prepare(
      `SELECT
         COUNT(*) AS total_bills,
         COALESCE(SUM(total_amount), 0) AS total_revenue,
         COALESCE(SUM(discount_amount), 0) AS total_discounts,
         COALESCE(AVG(total_amount), 0) AS avg_bill_value
       FROM bills ${whereBill}`
    )
    .get(...params);

  const itemsSoldRow = db
    .prepare(
      `SELECT COALESCE(SUM(bi.quantity), 0) AS total_items
       FROM bill_items bi
       INNER JOIN bills b ON b.id = bi.bill_id
       ${whereJoin}`
    )
    .get(...params);

  const todayRow = db
    .prepare(
      `SELECT
         COUNT(*) AS bills_count,
         COALESCE(SUM(total_amount), 0) AS revenue
       FROM bills WHERE bill_date = ?`
    )
    .get(todayStr);

  const paymentRows = db
    .prepare(
      `SELECT
         payment_mode,
         COUNT(*) AS count,
         COALESCE(SUM(total_amount), 0) AS revenue
       FROM bills ${whereBill}
       GROUP BY payment_mode`
    )
    .all(...params);

  const paymentBreakdown = PAYMENT_MODES.map((mode) => {
    const found = paymentRows.find((r) => r.payment_mode === mode);
    return {
      mode,
      count: found ? Number(found.count) : 0,
      revenue: found ? roundMoney(found.revenue) : 0,
    };
  });

  const categoryRows = db
    .prepare(
      `SELECT
         bi.category,
         COALESCE(SUM(bi.quantity), 0) AS qty,
         COALESCE(SUM(bi.line_total), 0) AS revenue
       FROM bill_items bi
       INNER JOIN bills b ON b.id = bi.bill_id
       ${whereJoin}
       GROUP BY bi.category`
    )
    .all(...params);

  const categoryBreakdown = CATEGORIES.map((category) => {
    const found = categoryRows.find((r) => r.category === category);
    return {
      category,
      qty: found ? Number(found.qty) : 0,
      revenue: found ? roundMoney(found.revenue) : 0,
    };
  });

  const bottleRows = db
    .prepare(
      `SELECT
         COALESCE(NULLIF(bi.bottle_type, ''), 'Unspecified') AS bottle_type,
         COALESCE(SUM(bi.quantity), 0) AS qty,
         COALESCE(SUM(bi.line_total), 0) AS revenue
       FROM bill_items bi
       INNER JOIN bills b ON b.id = bi.bill_id
       ${hasDate ? 'WHERE b.bill_date = ? AND bi.category = ?' : 'WHERE bi.category = ?'}
       GROUP BY COALESCE(NULLIF(bi.bottle_type, ''), 'Unspecified')
       ORDER BY qty DESC, revenue DESC`
    )
    .all(...(hasDate ? [dateFilter, 'Bottle'] : ['Bottle']));

  const dailyRows = db
    .prepare(
      `SELECT
         bill_date,
         COUNT(*) AS bills_count,
         COALESCE(SUM(total_amount), 0) AS revenue
       FROM bills
       GROUP BY bill_date
       ORDER BY bill_date DESC
       LIMIT 10`
    )
    .all();

  const recentBills = attachItemsToBills(
    db,
    db
      .prepare(`SELECT * FROM bills ${whereBill} ORDER BY id DESC LIMIT 6`)
      .all(...params)
  );

  return {
    filter_date: hasDate ? dateFilter : '',
    today_date: todayStr,
    available_dates: getAvailableDates(db),
    summary: {
      total_bills: Number(totals.total_bills),
      total_revenue: roundMoney(totals.total_revenue),
      total_discounts: roundMoney(totals.total_discounts),
      avg_bill_value: roundMoney(totals.avg_bill_value),
      total_items: Number(itemsSoldRow.total_items),
      today_revenue: roundMoney(todayRow.revenue),
      today_bills: Number(todayRow.bills_count),
    },
    payment_breakdown: paymentBreakdown,
    category_breakdown: categoryBreakdown,
    bottle_breakdown: bottleRows.map((r) => ({
      bottle_type: r.bottle_type,
      qty: Number(r.qty),
      revenue: roundMoney(r.revenue),
    })),
    daily_sales: dailyRows.map((r) => ({
      bill_date: r.bill_date,
      bills_count: Number(r.bills_count),
      revenue: roundMoney(r.revenue),
    })),
    recent_bills: recentBills,
  };
}

module.exports = {
  DB_PATH,
  initDb,
  verifyPin,
  updatePin,
  createSession,
  validateSession,
  deleteSession,
  getSettings,
  updateSettings,
  createBill,
  updateBill,
  deleteBill,
  getBillById,
  listBills,
  getDashboardStats,
  getAvailableDates,
  getLocalDateString,
};
