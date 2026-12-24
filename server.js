'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { URL } = require('node:url');

const {
  CATEGORIES,
  BOTTLE_TYPES,
  SIZE_OPTIONS,
  PAYMENT_MODES,
} = require('./constants');
const {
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
} = require('./db');
const { generateInvoicePdf, generateBillsReportPdf } = require('./pdf');
const { generateBillsExcel } = require('./excel');

const SESSION_COOKIE_NAME = 'mizzy_session';
const failedPinAttempts = new Map(); // ip -> { count, lockUntil }

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const result = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  });
  return result;
}

function getClientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket.remoteAddress || 'unknown';
}

function isRequestAuthenticated(req) {
  const cookies = parseCookies(req);
  return validateSession(db, cookies[SESSION_COOKIE_NAME]);
}

function buildSessionCookie(token, maxAgeSeconds, req) {
  const isHttps = String(req.headers['x-forwarded-proto'] || '').includes('https');
  const securePart = isHttps ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${securePart}`;
}

const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const db = initDb(DB_PATH);

function sendJson(res, statusCode, data) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function sendError(res, statusCode, message, details = undefined) {
  sendJson(res, statusCode, {
    error: message,
    ...(details ? { details } : {}),
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    const maxBytes = 1024 * 1024; // 1 MB

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        const err = new Error('Request payload too large.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        const err = new Error('Invalid JSON body.');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', reject);
  });
}

function csvCell(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsvExport(bills) {
  const headers = [
    'Invoice No',
    'Date',
    'Customer Name',
    'Mobile No',
    'Product Title',
    'Category',
    'Bottle Type',
    'Size',
    'Qty',
    'Unit Price',
    'Line Total',
    'Bill Discount',
    'Bill Total',
    'Payment Mode',
    'Notes',
  ];

  const lines = [headers.map(csvCell).join(',')];
  for (const bill of bills) {
    for (let i = 0; i < bill.items.length; i += 1) {
      const item = bill.items[i];
      lines.push(
        [
          bill.invoice_no,
          bill.bill_date,
          bill.customer_name,
          bill.mobile_no,
          item.product_title,
          item.category,
          item.bottle_type || '',
          item.size || '',
          item.quantity,
          item.unit_price.toFixed(2),
          item.line_total.toFixed(2),
          i === 0 ? bill.discount_amount.toFixed(2) : '',
          i === 0 ? bill.total_amount.toFixed(2) : '',
          bill.payment_mode,
          i === 0 ? bill.notes : '',
        ]
          .map(csvCell)
          .join(',')
      );
    }
  }
  return '\uFEFF' + lines.join('\r\n');
}

function serveStaticFile(res, urlPath) {
  const safePath = urlPath === '/' ? '/index.html' : urlPath;
  const normalized = path.normalize(safePath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, normalized);

  if (!fullPath.startsWith(PUBLIC_DIR)) {
    sendError(res, 403, 'Forbidden');
    return;
  }

  fs.stat(fullPath, (statErr, stat) => {
    if (statErr || !stat.isFile()) {
      // SPA fallback for clean reloads
      const indexFile = path.join(PUBLIC_DIR, 'index.html');
      fs.readFile(indexFile, (readErr, data) => {
        if (readErr) {
          sendError(res, 404, 'Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(data);
      });
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const extraHeaders = {};
    if (path.basename(fullPath) === 'sw.js') {
      extraHeaders['Service-Worker-Allowed'] = '/';
      extraHeaders['Cache-Control'] = 'no-store';
    }
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
      ...extraHeaders,
    });
    fs.createReadStream(fullPath).pipe(res);
  });
}

async function handleApi(req, res, parsedUrl) {
  const { pathname, searchParams } = parsedUrl;
  const method = req.method || 'GET';

  // Public health check for cloud hosts (Render/Railway)
  if (method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, { ok: true });
    return true;
  }

  // Auth status
  if (method === 'GET' && pathname === '/api/auth/status') {
    sendJson(res, 200, { authenticated: isRequestAuthenticated(req) });
    return true;
  }

  // Unlock with 4-digit PIN (basic IP rate limiting)
  if (method === 'POST' && pathname === '/api/auth/unlock') {
    const ip = getClientIp(req);
    const now = Date.now();
    const record = failedPinAttempts.get(ip);
    if (record && record.lockUntil > now) {
      const waitSec = Math.ceil((record.lockUntil - now) / 1000);
      sendError(res, 429, `Too many wrong attempts. Try again in ${waitSec}s.`);
      return true;
    }

    const body = await readJsonBody(req);
    const pin = String(body.pin ?? '').trim();
    if (!verifyPin(db, pin)) {
      const nextCount = (record ? record.count : 0) + 1;
      const lockUntil = nextCount >= 5 ? now + 30 * 1000 : 0;
      failedPinAttempts.set(ip, { count: nextCount >= 5 ? 0 : nextCount, lockUntil });
      sendError(
        res,
        401,
        lockUntil
          ? 'Too many wrong attempts. Locked for 30 seconds.'
          : 'Incorrect 4-digit PIN. Please try again.'
      );
      return true;
    }

    failedPinAttempts.delete(ip);
    const session = createSession(db);
    const payload = JSON.stringify({ authenticated: true });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
      'Set-Cookie': buildSessionCookie(session.token, session.maxAgeSeconds, req),
      'Cache-Control': 'no-store',
    });
    res.end(payload);
    return true;
  }

  // Lock / logout
  if (method === 'POST' && pathname === '/api/auth/logout') {
    const cookies = parseCookies(req);
    deleteSession(db, cookies[SESSION_COOKIE_NAME]);
    const payload = JSON.stringify({ authenticated: false });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
      'Set-Cookie': `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
      'Cache-Control': 'no-store',
    });
    res.end(payload);
    return true;
  }

  // Require authenticated PIN session for all other API endpoints
  if (!isRequestAuthenticated(req)) {
    sendError(res, 401, 'PIN required. Please unlock the app.');
    return true;
  }

  // Change 4-digit PIN (authenticated)
  if (method === 'PUT' && pathname === '/api/auth/pin') {
    const body = await readJsonBody(req);
    updatePin(db, body.new_pin);
    sendJson(res, 200, { updated: true });
    return true;
  }

  // Meta / Config
  if (method === 'GET' && pathname === '/api/meta') {
    sendJson(res, 200, {
      categories: CATEGORIES,
      bottle_types: BOTTLE_TYPES,
      size_options: SIZE_OPTIONS,
      payment_modes: PAYMENT_MODES,
      settings: getSettings(db),
    });
    return true;
  }

  // Settings
  if (method === 'GET' && pathname === '/api/settings') {
    sendJson(res, 200, getSettings(db));
    return true;
  }

  if (method === 'PUT' && pathname === '/api/settings') {
    const body = await readJsonBody(req);
    const updated = updateSettings(db, body);
    sendJson(res, 200, updated);
    return true;
  }

  // Dashboard
  if (method === 'GET' && pathname === '/api/dashboard') {
    const dateFilter = searchParams.get('date') || '';
    sendJson(res, 200, getDashboardStats(db, dateFilter));
    return true;
  }

  // Export Excel (.xlsx)
  if (method === 'GET' && pathname === '/api/bills/export/excel') {
    const bills = listBills(db, {
      search: searchParams.get('search') || '',
      category: searchParams.get('category') || '',
      payment_mode: searchParams.get('payment_mode') || '',
      date: searchParams.get('date') || '',
    });
    const settings = getSettings(db);
    const xlsxBuffer = generateBillsExcel(bills, settings);
    const fileDate = new Date().toISOString().slice(0, 10);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="mizzy-bills-${fileDate}.xlsx"`,
      'Content-Length': xlsxBuffer.length,
      'Cache-Control': 'no-store',
    });
    res.end(xlsxBuffer);
    return true;
  }

  // Export PDF report (.pdf)
  if (method === 'GET' && pathname === '/api/bills/export/pdf') {
    const filters = {
      search: searchParams.get('search') || '',
      category: searchParams.get('category') || '',
      payment_mode: searchParams.get('payment_mode') || '',
      date: searchParams.get('date') || '',
    };
    const bills = listBills(db, filters);
    const settings = getSettings(db);
    const activeParts = [];
    if (filters.date) activeParts.push(`Date: ${filters.date}`);
    if (filters.category) activeParts.push(`Category: ${filters.category}`);
    if (filters.payment_mode) activeParts.push(`Mode: ${filters.payment_mode}`);
    if (filters.search) activeParts.push(`Search: "${filters.search}"`);
    const filterLabel = activeParts.length > 0 ? activeParts.join(' | ') : 'All Bills';
    const pdfBuffer = generateBillsReportPdf(bills, settings, filterLabel);
    const fileDate = new Date().toISOString().slice(0, 10);
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="mizzy-bills-report-${fileDate}.pdf"`,
      'Content-Length': pdfBuffer.length,
      'Cache-Control': 'no-store',
    });
    res.end(pdfBuffer);
    return true;
  }

  // Export CSV (legacy fallback)
  if (method === 'GET' && pathname === '/api/bills/export') {
    const bills = listBills(db, {
      search: searchParams.get('search') || '',
      category: searchParams.get('category') || '',
      payment_mode: searchParams.get('payment_mode') || '',
      date: searchParams.get('date') || '',
    });
    const csv = buildCsvExport(bills);
    const fileDate = new Date().toISOString().slice(0, 10);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="stall-bills-${fileDate}.csv"`,
      'Cache-Control': 'no-store',
    });
    res.end(csv);
    return true;
  }

  // List bills
  if (method === 'GET' && pathname === '/api/bills') {
    const bills = listBills(db, {
      search: searchParams.get('search') || '',
      category: searchParams.get('category') || '',
      payment_mode: searchParams.get('payment_mode') || '',
      date: searchParams.get('date') || '',
    });
    sendJson(res, 200, { bills });
    return true;
  }

  // Create bill
  if (method === 'POST' && pathname === '/api/bills') {
    const body = await readJsonBody(req);
    const created = createBill(db, body);
    sendJson(res, 201, { bill: created });
    return true;
  }

  // Single bill PDF download / inline view
  const pdfMatch = pathname.match(/^\/api\/bills\/(\d+)\/pdf$/);
  if (method === 'GET' && pdfMatch) {
    const billId = Number(pdfMatch[1]);
    const bill = getBillById(db, billId);
    if (!bill) {
      sendError(res, 404, 'Bill not found.');
      return true;
    }
    const settings = getSettings(db);
    const pdfBuffer = generateInvoicePdf(bill, settings);
    const inline = searchParams.get('inline') === '1';
    const safeName = bill.invoice_no.replace(/[^A-Za-z0-9_-]/g, '');
    const customerSlug = bill.customer_name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 24);
    const fileName = customerSlug ? `${safeName}-${customerSlug}.pdf` : `${safeName}.pdf`;

    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${fileName}"`,
      'Content-Length': pdfBuffer.length,
      'Cache-Control': 'no-store',
    });
    res.end(pdfBuffer);
    return true;
  }

  // Single bill CRUD
  const billMatch = pathname.match(/^\/api\/bills\/(\d+)$/);
  if (billMatch) {
    const billId = Number(billMatch[1]);
    if (method === 'GET') {
      const bill = getBillById(db, billId);
      if (!bill) {
        sendError(res, 404, 'Bill not found.');
        return true;
      }
      sendJson(res, 200, { bill });
      return true;
    }
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const updated = updateBill(db, billId, body);
      if (!updated) {
        sendError(res, 404, 'Bill not found.');
        return true;
      }
      sendJson(res, 200, { bill: updated });
      return true;
    }
    if (method === 'DELETE') {
      const ok = deleteBill(db, billId);
      if (!ok) {
        sendError(res, 404, 'Bill not found.');
        return true;
      }
      sendJson(res, 200, { deleted: true });
      return true;
    }
  }

  return false;
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (parsedUrl.pathname.startsWith('/api/')) {
      const handled = await handleApi(req, res, parsedUrl);
      if (!handled) {
        sendError(res, 404, 'API endpoint not found.');
      }
      return;
    }

    serveStaticFile(res, parsedUrl.pathname);
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) {
      console.error('[server error]', err);
    }
    sendError(res, status, err.message || 'Internal server error.', err.details);
  }
});

function getLanAddresses() {
  const addresses = [];
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        addresses.push(info.address);
      }
    }
  }
  return addresses;
}

server.listen(PORT, HOST, () => {
  const lanIps = getLanAddresses();
  console.log('');
  console.log('====================================================');
  console.log('  Mizzy Kids Essentials Billing is running!');
  console.log(`  Laptop URL:  http://127.0.0.1:${PORT}`);
  if (lanIps.length > 0) {
    lanIps.forEach((ip) => {
      console.log(`  Mobile URL:  http://${ip}:${PORT}  (same Wi-Fi / hotspot)`);
    });
  }
  console.log(`  SQLite DB:   ${DB_PATH}`);
  console.log('  Press Ctrl + C to stop.');
  console.log('====================================================');
  console.log('');
});
