'use strict';

// Zero-dependency pure-JS PDF 1.4 invoice generator themed to match the Mizzy Kids Essentials visiting card.
// Features: warm cream canvas, rounded double gold-tan border, botanical corner sprigs, bow divider,
// pastel rainbow m-i-z-z-y accent bar, rolling pastel hills, embedded lossless Mizzy logo & Instagram QR code.

const fs = require('node:fs');
const path = require('node:path');

const PAGE_W = 595.28; // A4 width in pt
const PAGE_H = 841.89; // A4 height in pt
const MARGIN_X = 46;
const CONTENT_W = PAGE_W - MARGIN_X * 2;

const ASSETS_DIR = path.join(__dirname, 'assets');

function loadImageAsset(prefix) {
  try {
    const rgbPath = path.join(ASSETS_DIR, `${prefix}-rgb.zlib`);
    const metaPath = path.join(ASSETS_DIR, `${prefix}-meta.json`);
    if (fs.existsSync(rgbPath) && fs.existsSync(metaPath)) {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const data = fs.readFileSync(rgbPath);
      return { width: Number(meta.width), height: Number(meta.height), data };
    }
  } catch {
    // Graceful fallback if asset missing
  }
  return false;
}

let cachedLogo = null;
let cachedQr = null;
function getLogo() {
  if (cachedLogo === null) cachedLogo = loadImageAsset('logo');
  return cachedLogo;
}
function getQr() {
  if (cachedQr === null) cachedQr = loadImageAsset('qr');
  return cachedQr;
}

// Soft pastel Mizzy palette (normalized 0..1 RGB) — zero dark brown!
const COLORS = {
  cream: [0.992, 0.980, 0.965],      // #FDFAF6 airy soft cream background
  creamDark: [0.965, 0.949, 0.980],  // #F6F2FA whisper-light lavender row fill
  white: [1, 1, 1],
  tan: [0.761, 0.694, 0.835],        // #C2B1D5 soft pastel lavender frame & bow
  tanSoft: [0.859, 0.824, 0.902],    // #DBD2E6 delicate pastel hairline border
  cocoa: [0.882, 0.933, 0.969],      // #E1EEF7 soft pastel sky table header fill
  cocoaDark: [0.220, 0.278, 0.337],  // #384756 crisp readable slate text (no brown)
  taupe: [0.408, 0.459, 0.514],      // #687583 soft slate secondary text
  sage: [0.608, 0.729, 0.494],       // #9BBA7E "m"
  sageDark: [0.322, 0.463, 0.227],   // #52763A readable sage category text
  honey: [0.957, 0.765, 0.396],      // #F4C365 "i"
  honeyDark: [0.588, 0.420, 0.086],  // #966B16 readable honey text for Pair
  peach: [0.941, 0.604, 0.490],      // #F09A7D "z"
  peachDark: [0.741, 0.376, 0.267],  // #BD6044 readable peach text
  lavender: [0.694, 0.616, 0.808],   // #B19DCE "z"
  lavenderSoft: [0.922, 0.898, 0.957], // #EBE5F4 soft pastel lavender band
  lavenderDark: [0.392, 0.314, 0.545], // #64508B readable lavender heading text
  sky: [0.514, 0.745, 0.863],        // #83BEDC "y"
  skySoft: [0.890, 0.945, 0.976],    // #E3F1F9 soft pastel sky fill
  skyDark: [0.204, 0.396, 0.522],    // #346585 readable sky-blue text
  // Soft pastel hills for bottom of page (matching visiting card)
  hillSage: [0.894, 0.933, 0.847],
  hillPeach: [0.984, 0.906, 0.863],
  hillLavender: [0.906, 0.875, 0.949],
  hillSky: [0.867, 0.922, 0.961],
  // Discount warm pastel-berry accent
  discount: [0.741, 0.376, 0.267],
};

function getCategoryPdfColor(category) {
  switch (category) {
    case 'Bottom':
      return COLORS.skyDark;
    case 'Top':
      return COLORS.peachDark;
    case 'Night Suit':
      return COLORS.lavenderDark;
    case 'Pair':
      return COLORS.honeyDark;
    case 'Bottle':
      return COLORS.sageDark;
    default:
      return COLORS.skyDark;
  }
}

const RAINBOW = [COLORS.sage, COLORS.honey, COLORS.peach, COLORS.lavender, COLORS.sky];

function sanitizePdfText(input) {
  return String(input ?? '')
    .replace(/₹/g, 'Rs.')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/•/g, '|')
    .replace(/[^\x20-\x7E]/g, '');
}

function escapePdfString(str) {
  return sanitizePdfText(str)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function estimateTextWidth(text, fontSize, isBold = false) {
  const s = sanitizePdfText(text);
  let width = 0;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if ('ilI.,:;!|\' '.includes(ch)) width += 0.27;
    else if ('fjrt()[]-'.includes(ch)) width += 0.33;
    else if ('MWm%@#&'.includes(ch)) width += 0.78;
    else if (ch >= 'A' && ch <= 'Z') width += 0.65;
    else if (ch >= '0' && ch <= '9') width += 0.54;
    else width += 0.51;
  }
  return width * fontSize * (isBold ? 1.04 : 1.0);
}

function wrapText(text, maxWidth, fontSize, isBold = false) {
  const clean = sanitizePdfText(text).trim();
  if (!clean) return [''];
  const words = clean.split(/\s+/);
  const lines = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (estimateTextWidth(candidate, fontSize, isBold) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (estimateTextWidth(word, fontSize, isBold) > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (estimateTextWidth(chunk + ch, fontSize, isBold) <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

function formatMoneyPdf(amount, label = 'Rs.') {
  const num = Number(amount || 0);
  const formatted = num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${label} ${formatted}`;
}

function formatDateDisplay(dateStr, isoStr) {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : '';
  let formattedDate = base;
  if (base) {
    const [y, m, d] = base.split('-');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    formattedDate = `${d} ${months[Number(m) - 1] || m} ${y}`;
  }
  if (isoStr) {
    const dt = new Date(isoStr);
    if (!Number.isNaN(dt.getTime())) {
      const time = dt.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
      return `${formattedDate}, ${time}`;
    }
  }
  return formattedDate;
}

class PageCanvas {
  constructor() {
    this.ops = [];
  }

  rgbFill([r, g, b]) {
    this.ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`);
  }

  rgbStroke([r, g, b]) {
    this.ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`);
  }

  rect(x, yTop, w, h, { fill = null, stroke = null, lineWidth = 0.75 } = {}) {
    const yBottom = PAGE_H - yTop - h;
    if (fill) this.rgbFill(fill);
    if (stroke) {
      this.rgbStroke(stroke);
      this.ops.push(`${lineWidth.toFixed(2)} w`);
    }
    this.ops.push(`${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re`);
    if (fill && stroke) this.ops.push('B');
    else if (fill) this.ops.push('f');
    else if (stroke) this.ops.push('S');
  }

  roundedRect(x, yTop, w, h, r, { fill = null, stroke = null, lineWidth = 0.75 } = {}) {
    const y = PAGE_H - yTop - h;
    const k = 0.5522847498;
    const rk = r * k;
    if (fill) this.rgbFill(fill);
    if (stroke) {
      this.rgbStroke(stroke);
      this.ops.push(`${lineWidth.toFixed(2)} w`);
    }
    const p = [
      `${(x + r).toFixed(2)} ${y.toFixed(2)} m`,
      `${(x + w - r).toFixed(2)} ${y.toFixed(2)} l`,
      `${(x + w - r + rk).toFixed(2)} ${y.toFixed(2)} ${(x + w).toFixed(2)} ${(y + r - rk).toFixed(2)} ${(x + w).toFixed(2)} ${(y + r).toFixed(2)} c`,
      `${(x + w).toFixed(2)} ${(y + h - r).toFixed(2)} l`,
      `${(x + w).toFixed(2)} ${(y + h - r + rk).toFixed(2)} ${(x + w - r + rk).toFixed(2)} ${(y + h).toFixed(2)} ${(x + w - r).toFixed(2)} ${(y + h).toFixed(2)} c`,
      `${(x + r).toFixed(2)} ${(y + h).toFixed(2)} l`,
      `${(x + r - rk).toFixed(2)} ${(y + h).toFixed(2)} ${x.toFixed(2)} ${(y + h - r + rk).toFixed(2)} ${x.toFixed(2)} ${(y + h - r).toFixed(2)} c`,
      `${x.toFixed(2)} ${(y + r).toFixed(2)} l`,
      `${x.toFixed(2)} ${(y + r - rk).toFixed(2)} ${(x + r - rk).toFixed(2)} ${y.toFixed(2)} ${(x + r).toFixed(2)} ${y.toFixed(2)} c`,
      'h',
    ];
    this.ops.push(p.join(' '));
    if (fill && stroke) this.ops.push('B');
    else if (fill) this.ops.push('f');
    else if (stroke) this.ops.push('S');
  }

  line(x1, yTop1, x2, yTop2, color = COLORS.tanSoft, lineWidth = 0.75) {
    const y1 = PAGE_H - yTop1;
    const y2 = PAGE_H - yTop2;
    this.rgbStroke(color);
    this.ops.push(`${lineWidth.toFixed(2)} w`);
    this.ops.push(`${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  }

  // Vector botanical leafy sprig in soft pastel sage matching Mizzy card
  drawBotanicalSprig(x, yTop, mirror = false) {
    const dir = mirror ? -1 : 1;
    const py = (t) => PAGE_H - (yTop + t);
    this.rgbStroke(COLORS.sage);
    this.rgbFill(COLORS.hillSage);
    this.ops.push('0.85 w');

    // Main curved stem
    this.ops.push(
      `${x.toFixed(2)} ${py(54).toFixed(2)} m ` +
      `${(x + dir * 16).toFixed(2)} ${py(26).toFixed(2)} ` +
      `${(x + dir * 36).toFixed(2)} ${py(10).toFixed(2)} ` +
      `${(x + dir * 56).toFixed(2)} ${py(2).toFixed(2)} c S`
    );

    const leaves = [
      { bx: 14, by: 36, dx: -2, dy: -11, w: 4 },
      { bx: 18, by: 32, dx: 11, dy: -3, w: 4 },
      { bx: 28, by: 22, dx: 0, dy: -11, w: 3.8 },
      { bx: 32, by: 19, dx: 11, dy: -1, w: 3.8 },
      { bx: 42, by: 11, dx: 2, dy: -9, w: 3.4 },
      { bx: 46, by: 9, dx: 10, dy: 0, w: 3.2 },
    ];

    for (const lf of leaves) {
      const sx = x + dir * lf.bx;
      const sy = py(lf.by);
      const ex = sx + dir * lf.dx;
      const ey = sy - lf.dy; // invert because y is up
      const mx = (sx + ex) / 2;
      const my = (sy + ey) / 2;
      this.ops.push(
        `${sx.toFixed(2)} ${sy.toFixed(2)} m ` +
        `${(mx - dir * lf.w).toFixed(2)} ${(my + lf.w).toFixed(2)} ` +
        `${(ex - dir * lf.w * 0.4).toFixed(2)} ${(ey + lf.w * 0.4).toFixed(2)} ` +
        `${ex.toFixed(2)} ${ey.toFixed(2)} c ` +
        `${(ex + dir * lf.w * 0.4).toFixed(2)} ${(ey - lf.w * 0.4).toFixed(2)} ` +
        `${(mx + dir * lf.w).toFixed(2)} ${(my - lf.w).toFixed(2)} ` +
        `${sx.toFixed(2)} ${sy.toFixed(2)} c B`
      );
    }
  }

  // Cute delicate vector bow divider matching the visiting card
  drawBowDivider(yTop, totalW = CONTENT_W) {
    const cx = PAGE_W / 2;
    const cy = PAGE_H - yTop;
    const halfLine = totalW / 2;
    const gap = 24;

    this.line(cx - halfLine, yTop, cx - gap, yTop, COLORS.tan, 0.7);
    this.line(cx + gap, yTop, cx + halfLine, yTop, COLORS.tan, 0.7);

    this.rgbStroke(COLORS.tan);
    this.ops.push('1.05 w');

    // Left loop
    this.ops.push(
      `${cx.toFixed(2)} ${cy.toFixed(2)} m ` +
      `${(cx - 10).toFixed(2)} ${(cy + 9).toFixed(2)} ` +
      `${(cx - 15).toFixed(2)} ${(cy - 2).toFixed(2)} ` +
      `${cx.toFixed(2)} ${cy.toFixed(2)} c S`
    );
    // Right loop
    this.ops.push(
      `${cx.toFixed(2)} ${cy.toFixed(2)} m ` +
      `${(cx + 10).toFixed(2)} ${(cy + 9).toFixed(2)} ` +
      `${(cx + 15).toFixed(2)} ${(cy - 2).toFixed(2)} ` +
      `${cx.toFixed(2)} ${cy.toFixed(2)} c S`
    );
    // Left & right ribbon tails
    this.ops.push(`${cx.toFixed(2)} ${cy.toFixed(2)} m ${(cx - 6).toFixed(2)} ${(cy - 8).toFixed(2)} l S`);
    this.ops.push(`${cx.toFixed(2)} ${cy.toFixed(2)} m ${(cx + 6).toFixed(2)} ${(cy - 8).toFixed(2)} l S`);
  }

  // Soft pastel hills along the bottom edge of the invoice card
  drawPastelHills() {
    const base = 18; // inside outer rounded card
    // Bottom-left sage hill
    this.rgbFill(COLORS.hillSage);
    this.ops.push(
      `18 ${base} m 18 ${base + 48} l ` +
      `78 ${base + 54} 134 ${base + 24} 190 ${base} c h f`
    );
    // Bottom-left peach hill overlapping softly
    this.rgbFill(COLORS.hillPeach);
    this.ops.push(
      `92 ${base} m ` +
      `148 ${base + 34} 206 ${base + 28} 254 ${base} c h f`
    );
    // Bottom-right sky hill
    this.rgbFill(COLORS.hillSky);
    this.ops.push(
      `${(PAGE_W - 18).toFixed(2)} ${base} m ${(PAGE_W - 18).toFixed(2)} ${base + 52} l ` +
      `${(PAGE_W - 68).toFixed(2)} ${base + 62} ${(PAGE_W - 118).toFixed(2)} ${base + 22} ${(PAGE_W - 172).toFixed(2)} ${base} c h f`
    );
    // Bottom-right lavender hill overlapping softly
    this.rgbFill(COLORS.hillLavender);
    this.ops.push(
      `${(PAGE_W - 18).toFixed(2)} ${base} m ${(PAGE_W - 18).toFixed(2)} ${base + 26} l ` +
      `${(PAGE_W - 86).toFixed(2)} ${base + 44} ${(PAGE_W - 166).toFixed(2)} ${base + 24} ${(PAGE_W - 232).toFixed(2)} ${base} c h f`
    );
  }

  // Crisp page frame matching the Mizzy visiting card (hills clipped cleanly inside rounded corners!)
  drawCardFrame() {
    // Full cream background
    this.rect(0, 0, PAGE_W, PAGE_H, { fill: COLORS.cream });

    // Clip pastel hills strictly inside the outer rounded card
    const x = 18;
    const y = 18;
    const w = PAGE_W - 36;
    const h = PAGE_H - 36;
    const r = 18;
    const rk = r * 0.5522847498;
    this.ops.push('q');
    this.ops.push([
      `${(x + r).toFixed(2)} ${y.toFixed(2)} m`,
      `${(x + w - r).toFixed(2)} ${y.toFixed(2)} l`,
      `${(x + w - r + rk).toFixed(2)} ${y.toFixed(2)} ${(x + w).toFixed(2)} ${(y + r - rk).toFixed(2)} ${(x + w).toFixed(2)} ${(y + r).toFixed(2)} c`,
      `${(x + w).toFixed(2)} ${(y + h - r).toFixed(2)} l`,
      `${(x + w).toFixed(2)} ${(y + h - r + rk).toFixed(2)} ${(x + w - r + rk).toFixed(2)} ${(y + h).toFixed(2)} ${(x + w - r).toFixed(2)} ${(y + h).toFixed(2)} c`,
      `${(x + r).toFixed(2)} ${(y + h).toFixed(2)} l`,
      `${(x + r - rk).toFixed(2)} ${(y + h).toFixed(2)} ${x.toFixed(2)} ${(y + h - r + rk).toFixed(2)} ${x.toFixed(2)} ${(y + h - r).toFixed(2)} c`,
      `${x.toFixed(2)} ${(y + r).toFixed(2)} l`,
      `${x.toFixed(2)} ${(y + r - rk).toFixed(2)} ${(x + r - rk).toFixed(2)} ${y.toFixed(2)} ${(x + r).toFixed(2)} ${y.toFixed(2)} c`,
      'h W n',
    ].join(' '));
    this.drawPastelHills();
    this.ops.push('Q');

    // Rounded warm gold-tan border
    this.roundedRect(18, 18, PAGE_W - 36, PAGE_H - 36, 18, { stroke: COLORS.tan, lineWidth: 1.15 });
    // Subtle inner hairline frame
    this.roundedRect(23, 23, PAGE_W - 46, PAGE_H - 46, 14, { stroke: COLORS.tanSoft, lineWidth: 0.45 });
    // Delicate leafy sprig on top-left corner (matching the front of the visiting card!)
    this.drawBotanicalSprig(26, 26, false);
  }

  text(str, x, yTop, { size = 10, bold = false, color = COLORS.cocoaDark, align = 'left' } = {}) {
    const fontKey = bold ? '/F2' : '/F1';
    const textWidth = estimateTextWidth(str, size, bold);
    let drawX = x;
    if (align === 'right') drawX = x - textWidth;
    else if (align === 'center') drawX = x - textWidth / 2;

    const baselineY = PAGE_H - yTop - size * 0.82;
    this.rgbFill(color);
    this.ops.push(
      `BT ${fontKey} ${size.toFixed(2)} Tf 1 0 0 1 ${drawX.toFixed(2)} ${baselineY.toFixed(2)} Tm (${escapePdfString(str)}) Tj ET`
    );
  }

  image(name, x, yTop, w, h) {
    const yBottom = PAGE_H - yTop - h;
    this.ops.push(
      `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${yBottom.toFixed(2)} cm /${name} Do Q`
    );
  }

  toStream() {
    return this.ops.join('\n');
  }
}

function getTableColumns() {
  return {
    idx: { x: MARGIN_X, w: 26 },
    title: { x: MARGIN_X + 26, w: 192 },
    category: { x: MARGIN_X + 218, w: 120 },
    qty: { x: MARGIN_X + 338, w: 36 },
    rate: { x: MARGIN_X + 374, w: 60 },
    amount: { x: MARGIN_X + 434, w: CONTENT_W - 434 },
  };
}

function drawRainbowBar(page, x, yTop, totalW, h = 4) {
  const segW = totalW / RAINBOW.length;
  RAINBOW.forEach((color, idx) => {
    page.rect(x + idx * segW, yTop, segW + 0.5, h, { fill: color });
  });
}

function drawTableHeader(page, yTop) {
  const cols = getTableColumns();
  drawRainbowBar(page, MARGIN_X, yTop, CONTENT_W, 4.5);
  const barY = yTop + 4.5;
  page.rect(MARGIN_X, barY, CONTENT_W, 25, {
    fill: COLORS.lavenderSoft,
    stroke: COLORS.tanSoft,
    lineWidth: 0.5,
  });
  page.text('#', cols.idx.x + 7, barY + 8, { size: 8.8, bold: true, color: COLORS.lavenderDark });
  page.text('Product Title', cols.title.x + 4, barY + 8, { size: 8.8, bold: true, color: COLORS.lavenderDark });
  page.text('Category / Type', cols.category.x + 4, barY + 8, { size: 8.8, bold: true, color: COLORS.lavenderDark });
  page.text('Qty', cols.qty.x + cols.qty.w - 6, barY + 8, { size: 8.8, bold: true, color: COLORS.lavenderDark, align: 'right' });
  page.text('Rate', cols.rate.x + cols.rate.w - 6, barY + 8, { size: 8.8, bold: true, color: COLORS.lavenderDark, align: 'right' });
  page.text('Amount', cols.amount.x + cols.amount.w - 8, barY + 8, { size: 8.8, bold: true, color: COLORS.lavenderDark, align: 'right' });
  return barY + 25;
}

function drawConnectCard(page, yTop, settings, qr) {
  const cardH = 98;
  page.roundedRect(MARGIN_X, yTop, CONTENT_W, cardH, 10, {
    fill: COLORS.white,
    stroke: COLORS.tanSoft,
    lineWidth: 0.9,
  });

  // Left: Visiting card contact info & product lineup
  const leftX = MARGIN_X + 18;
  page.text('CONNECT WITH US', leftX, yTop + 13, {
    size: 7.5,
    bold: true,
    color: COLORS.lavenderDark,
  });

  const website = settings.website || 'www.themizzy.com';
  const phone = settings.phone || '8758449262';
  const instagram = settings.instagram || '@HEYMIZZY';

  page.text(`Website:   ${website}`, leftX, yTop + 29, {
    size: 9.5,
    bold: true,
    color: COLORS.cocoaDark,
  });
  page.text(`WhatsApp:  ${phone}`, leftX, yTop + 45, {
    size: 9.5,
    bold: true,
    color: COLORS.cocoaDark,
  });
  page.text(`Instagram: ${instagram}`, leftX, yTop + 61, {
    size: 9.5,
    color: COLORS.taupe,
  });

  const lineup = settings.event_name || 'Clothes  |  Water Bottles  |  Lunch Boxes  |  Ethnic Wear';
  page.text(lineup, leftX, yTop + 79, {
    size: 7.8,
    color: COLORS.taupe,
  });

  // Vertical tan divider matching back of visiting card
  const divX = MARGIN_X + CONTENT_W - 122;
  page.line(divX, yTop + 14, divX, yTop + cardH - 14, COLORS.tanSoft, 0.8);

  // Right: Real Instagram QR code + @HEYMIZZY caption
  const qrBoxSize = 68;
  const qrX = divX + (122 - qrBoxSize) / 2;
  const qrY = yTop + 10;
  if (qr) {
    page.roundedRect(qrX - 3, qrY - 3, qrBoxSize + 6, qrBoxSize + 6, 6, {
      fill: COLORS.white,
      stroke: COLORS.tanSoft,
      lineWidth: 0.7,
    });
    page.image('ImQr', qrX, qrY, qrBoxSize, qrBoxSize);
    page.text(instagram.toUpperCase(), qrX + qrBoxSize / 2, qrY + qrBoxSize + 5, {
      size: 7.5,
      bold: true,
      color: COLORS.lavenderDark,
      align: 'center',
    });
  } else {
    page.text(instagram.toUpperCase(), divX + 61, yTop + 44, {
      size: 9,
      bold: true,
      color: COLORS.lavenderDark,
      align: 'center',
    });
  }

  return yTop + cardH;
}

function drawPageFooter(page, settings, pageNum, totalPages) {
  const footerY = PAGE_H - 44;
  page.text(settings.footer_note || 'Thank you for shopping with Mizzy Kids Essentials!', MARGIN_X, footerY, {
    size: 8.2,
    bold: true,
    color: COLORS.taupe,
  });
  page.text(`Page ${pageNum} of ${totalPages}`, MARGIN_X + CONTENT_W, footerY, {
    size: 8,
    color: COLORS.taupe,
    align: 'right',
  });
}

function generateInvoicePdf(bill, settings) {
  const currencyLabel = settings.pdf_currency_label || 'Rs.';
  const logo = getLogo();
  const qr = getQr();
  const pages = [];
  let page = new PageCanvas();
  pages.push(page);
  page.drawCardFrame();

  // Header: Visiting card Mizzy bear logo on left, Invoice meta on right
  if (logo) {
    const logoH = 88;
    const logoW = (logo.width / logo.height) * logoH; // ~123 pt wide
    page.image('ImLogo', MARGIN_X + 6, 36, logoW, logoH);
  } else {
    page.text(settings.stall_name || 'Mizzy Kids Essentials', MARGIN_X, 56, {
      size: 22,
      bold: true,
      color: COLORS.cocoaDark,
    });
  }

  // Right-side invoice heading & stall details in pastel palette
  const rightX = MARGIN_X + CONTENT_W;
  page.text('RETAIL INVOICE', rightX, 42, {
    size: 8.5,
    bold: true,
    color: COLORS.peachDark,
    align: 'right',
  });
  page.text(bill.invoice_no, rightX, 57, {
    size: 20,
    bold: true,
    color: COLORS.lavenderDark,
    align: 'right',
  });
  page.text(formatDateDisplay(bill.bill_date, bill.created_at), rightX, 83, {
    size: 8.8,
    color: COLORS.taupe,
    align: 'right',
  });
  const headerContacts = [];
  if (settings.website) headerContacts.push(settings.website);
  if (settings.phone) headerContacts.push(`Ph: ${settings.phone}`);
  if (headerContacts.length > 0) {
    page.text(headerContacts.join('  |  '), rightX, 99, {
      size: 8.2,
      color: COLORS.taupe,
      align: 'right',
    });
  }
  if (settings.address) {
    page.text(settings.address, rightX, 112, {
      size: 8,
      color: COLORS.taupe,
      align: 'right',
    });
  }

  // Cute signature bow divider below header
  page.drawBowDivider(136);

  // Bill To & Bill Summary rounded cards
  let y = 152;
  const cardH = 64;
  const leftW = 296;
  const infoRightX = MARGIN_X + leftW + 14;
  const rightW = CONTENT_W - leftW - 14;

  page.roundedRect(MARGIN_X, y, leftW, cardH, 8, {
    fill: COLORS.white,
    stroke: COLORS.tanSoft,
    lineWidth: 0.8,
  });
  page.text('BILL TO', MARGIN_X + 14, y + 10, { size: 7.5, bold: true, color: COLORS.lavenderDark });
  const nameLines = wrapText(bill.customer_name, leftW - 28, 12.5, true);
  page.text(nameLines[0], MARGIN_X + 14, y + 25, { size: 12.5, bold: true, color: COLORS.cocoaDark });
  page.text(`Mobile: ${bill.mobile_no}`, MARGIN_X + 14, y + 43, { size: 9.2, color: COLORS.taupe });

  page.roundedRect(infoRightX, y, rightW, cardH, 8, {
    fill: COLORS.skySoft,
    stroke: COLORS.tanSoft,
    lineWidth: 0.8,
  });
  page.text('BILL SUMMARY', infoRightX + 14, y + 10, { size: 7.5, bold: true, color: COLORS.skyDark });
  page.text(`Payment Mode: ${bill.payment_mode}`, infoRightX + 14, y + 26, {
    size: 9.8,
    bold: true,
    color: COLORS.cocoaDark,
  });
  const totalQty = (bill.items || []).reduce((acc, it) => acc + Number(it.quantity || 0), 0);
  page.text(`Total Items: ${totalQty} (${bill.items.length} line${bill.items.length === 1 ? '' : 's'})`, infoRightX + 14, y + 43, {
    size: 9.2,
    color: COLORS.taupe,
  });

  y += cardH + 20;
  y = drawTableHeader(page, y);

  const cols = getTableColumns();
  const maxBodyY = PAGE_H - 196; // Leaves room for pastel hills + connect card

  bill.items.forEach((item, index) => {
    const titleLines = wrapText(item.product_title, cols.title.w - 10, 9.4, true);
    const subParts = [];
    if (item.bottle_type) subParts.push(item.bottle_type);
    if (item.size) subParts.push(`Size: ${item.size}`);
    const subLabel = subParts.join(' | ');
    const textLinesCount = Math.max(titleLines.length, subLabel ? 2 : 1);
    const rowH = Math.max(28, textLinesCount * 13 + 12);

    if (y + rowH > maxBodyY) {
      page = new PageCanvas();
      pages.push(page);
      page.drawCardFrame();
      if (logo) {
        const contH = 44;
        const contW = (logo.width / logo.height) * contH;
        page.image('ImLogo', MARGIN_X, 34, contW, contH);
      }
      page.text(`Invoice ${bill.invoice_no} (continued)`, rightX, 50, {
        size: 10,
        bold: true,
        color: COLORS.lavenderDark,
        align: 'right',
      });
      page.drawBowDivider(88);
      y = drawTableHeader(page, 104);
    }

    const rowFill = index % 2 === 1 ? COLORS.creamDark : COLORS.white;
    page.rect(MARGIN_X, y, CONTENT_W, rowH, { fill: rowFill, stroke: COLORS.tanSoft, lineWidth: 0.45 });

    page.text(String(index + 1), cols.idx.x + 7, y + 9, { size: 8.8, color: COLORS.taupe });

    titleLines.forEach((ln, lineIdx) => {
      page.text(ln, cols.title.x + 4, y + 8 + lineIdx * 13, {
        size: 9.4,
        bold: true,
        color: COLORS.cocoaDark,
      });
    });

    page.text(item.category, cols.category.x + 4, y + 8, {
      size: 8.8,
      bold: true,
      color: getCategoryPdfColor(item.category),
    });
    if (subLabel) {
      page.text(subLabel, cols.category.x + 4, y + 21, {
        size: 8.2,
        color: COLORS.taupe,
      });
    }

    page.text(String(item.quantity), cols.qty.x + cols.qty.w - 6, y + 9, {
      size: 9.3,
      color: COLORS.cocoaDark,
      align: 'right',
    });
    page.text(Number(item.unit_price).toFixed(2), cols.rate.x + cols.rate.w - 6, y + 9, {
      size: 9.2,
      color: COLORS.taupe,
      align: 'right',
    });
    page.text(Number(item.line_total).toFixed(2), cols.amount.x + cols.amount.w - 8, y + 9, {
      size: 9.3,
      bold: true,
      color: COLORS.cocoaDark,
      align: 'right',
    });

    y += rowH;
  });

  // Totals + Connect Box spacing check
  const totalsH = bill.discount_amount > 0 ? 92 : 70;
  const neededH = totalsH + 34 + 98 + 64;
  if (y + neededH > PAGE_H - 36) {
    page = new PageCanvas();
    pages.push(page);
    page.drawCardFrame();
    if (logo) {
      const contH = 44;
      const contW = (logo.width / logo.height) * contH;
      page.image('ImLogo', MARGIN_X, 34, contW, contH);
    }
    page.text(`Invoice ${bill.invoice_no} (continued)`, rightX, 50, {
      size: 10,
      bold: true,
      color: COLORS.lavenderDark,
      align: 'right',
    });
    page.drawBowDivider(88);
    y = 108;
  } else {
    y += 18;
  }

  // Notes on the left
  if (bill.notes) {
    page.text('NOTES', MARGIN_X, y + 4, { size: 7.5, bold: true, color: COLORS.lavenderDark });
    const noteLines = wrapText(bill.notes, 250, 9, false);
    noteLines.slice(0, 4).forEach((ln, idx) => {
      page.text(ln, MARGIN_X, y + 18 + idx * 13, { size: 9, color: COLORS.taupe });
    });
    page.text(`Paid via ${bill.payment_mode}  |  Exchange within event days only.`, MARGIN_X, y + totalsH - 12, {
      size: 7.8,
      color: COLORS.taupe,
    });
  } else {
    page.text(`Paid via ${bill.payment_mode}`, MARGIN_X, y + 14, {
      size: 9,
      bold: true,
      color: COLORS.skyDark,
    });
    page.text('Exchange within stall event days only.', MARGIN_X, y + 30, {
      size: 8.2,
      color: COLORS.taupe,
    });
  }

  // Crisp Totals Box on the right with flush cocoa-brown Grand Total band (matching table geometry)
  const boxW = 220;
  const boxX = MARGIN_X + CONTENT_W - boxW;
  let ty = y;

  page.rect(boxX, ty, boxW, totalsH, {
    fill: COLORS.white,
    stroke: COLORS.tanSoft,
    lineWidth: 0.85,
  });

  page.text('Subtotal', boxX + 14, ty + 11, { size: 9.2, color: COLORS.taupe });
  page.text(formatMoneyPdf(bill.subtotal, currencyLabel), boxX + boxW - 14, ty + 11, {
    size: 9.2,
    bold: true,
    color: COLORS.cocoaDark,
    align: 'right',
  });
  ty += 22;

  if (bill.discount_amount > 0) {
    const discLabel =
      bill.discount_type === 'percent'
        ? `Discount (${bill.discount_value}%)`
        : 'Discount';
    page.text(discLabel, boxX + 14, ty + 8, { size: 9.2, color: COLORS.discount });
    page.text(`- ${formatMoneyPdf(bill.discount_amount, currencyLabel)}`, boxX + boxW - 14, ty + 8, {
      size: 9.2,
      bold: true,
      color: COLORS.discount,
      align: 'right',
    });
  }

  const grandBandH = 38;
  const grandBandY = y + totalsH - grandBandH;
  page.rect(boxX, grandBandY, boxW, grandBandH, {
    fill: COLORS.skySoft,
    stroke: COLORS.tanSoft,
    lineWidth: 0.6,
  });
  drawRainbowBar(page, boxX, grandBandY, boxW, 2.5);
  page.text('GRAND TOTAL', boxX + 14, grandBandY + 14, {
    size: 9,
    bold: true,
    color: COLORS.skyDark,
  });
  page.text(formatMoneyPdf(bill.total_amount, currencyLabel), boxX + boxW - 14, grandBandY + 13, {
    size: 13.5,
    bold: true,
    color: COLORS.skyDark,
    align: 'right',
  });

  // Bow divider + Visiting Card Connect Box (with scannable Instagram QR) positioned neatly near bottom
  const connectY = Math.max(y + totalsH + 34, PAGE_H - 168);
  page.drawBowDivider(connectY - 16);
  drawConnectCard(page, connectY, settings, qr);

  // Page footer on all pages
  pages.forEach((p, idx) => {
    drawPageFooter(p, settings, idx + 1, pages.length);
  });

  return buildPdfDocument(pages, logo, qr);
}

function buildPdfDocument(pages, logo, qr) {
  const objects = [];
  const addObj = (body) => {
    objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'));
    return objects.length;
  };

  const catalogId = addObj('');
  const pagesId = addObj('');
  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  const xObjEntries = [];
  if (logo && logo.data) {
    const header = Buffer.from(
      `<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${logo.data.length} >>\nstream\n`,
      'latin1'
    );
    const id = addObj(Buffer.concat([header, logo.data, Buffer.from('\nendstream', 'latin1')]));
    xObjEntries.push(`/ImLogo ${id} 0 R`);
  }
  if (qr && qr.data) {
    const header = Buffer.from(
      `<< /Type /XObject /Subtype /Image /Width ${qr.width} /Height ${qr.height} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${qr.data.length} >>\nstream\n`,
      'latin1'
    );
    const id = addObj(Buffer.concat([header, qr.data, Buffer.from('\nendstream', 'latin1')]));
    xObjEntries.push(`/ImQr ${id} 0 R`);
  }

  const xObjectDict = xObjEntries.length > 0 ? ` /XObject << ${xObjEntries.join(' ')} >>` : '';

  const pageIds = [];
  for (const p of pages) {
    const stream = p.toStream();
    const length = Buffer.byteLength(stream, 'latin1');
    const contentId = addObj(`<< /Length ${length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)}] ` +
      `/Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >>${xObjectDict} >> ` +
      `/Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`, 'latin1');
  objects[pagesId - 1] = Buffer.from(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
    'latin1'
  );

  const chunks = [];
  let offset = 0;
  const pushBuf = (buf) => {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf, 'latin1');
    chunks.push(b);
    offset += b.length;
  };

  pushBuf(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const offsets = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(offset);
    pushBuf(`${i + 1} 0 obj\n`);
    pushBuf(objects[i]);
    pushBuf('\nendobj\n');
  }

  const xrefOffset = offset;
  pushBuf(`xref\n0 ${objects.length + 1}\n`);
  pushBuf('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i += 1) {
    pushBuf(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

  pushBuf(
    `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  return Buffer.concat(chunks);
}

function drawReportTableHeader(page, yTop) {
  drawRainbowBar(page, MARGIN_X, yTop, CONTENT_W, 4);
  const barY = yTop + 4;
  page.rect(MARGIN_X, barY, CONTENT_W, 24, {
    fill: COLORS.lavenderSoft,
    stroke: COLORS.tanSoft,
    lineWidth: 0.5,
  });
  page.text('Invoice', MARGIN_X + 7, barY + 8, { size: 8.2, bold: true, color: COLORS.lavenderDark });
  page.text('Customer / Mobile', MARGIN_X + 78, barY + 8, { size: 8.2, bold: true, color: COLORS.lavenderDark });
  page.text('Items Summary', MARGIN_X + 206, barY + 8, { size: 8.2, bold: true, color: COLORS.lavenderDark });
  page.text('Mode', MARGIN_X + 412, barY + 8, { size: 8.2, bold: true, color: COLORS.lavenderDark });
  page.text('Total', MARGIN_X + CONTENT_W - 8, barY + 8, { size: 8.2, bold: true, color: COLORS.lavenderDark, align: 'right' });
  return barY + 24;
}

function generateBillsReportPdf(bills, settings = {}, filterLabel = 'All Bills') {
  const currencyLabel = settings.pdf_currency_label || 'Rs.';
  const logo = getLogo();
  const qr = getQr();
  const pages = [];
  let page = new PageCanvas();
  pages.push(page);
  page.drawCardFrame();

  const rightX = MARGIN_X + CONTENT_W;
  if (logo) {
    const logoH = 74;
    const logoW = (logo.width / logo.height) * logoH;
    page.image('ImLogo', MARGIN_X + 4, 34, logoW, logoH);
  } else {
    page.text(settings.stall_name || 'Mizzy Kids Essentials', MARGIN_X, 52, {
      size: 20,
      bold: true,
      color: COLORS.lavenderDark,
    });
  }

  page.text('SALES REPORT', rightX, 40, {
    size: 8.5,
    bold: true,
    color: COLORS.peachDark,
    align: 'right',
  });
  page.text('All Bills Export', rightX, 55, {
    size: 18,
    bold: true,
    color: COLORS.lavenderDark,
    align: 'right',
  });
  const nowText = new Date().toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  page.text(`Generated: ${nowText}`, rightX, 79, { size: 8.2, color: COLORS.taupe, align: 'right' });
  page.text(`Filter: ${filterLabel}`, rightX, 93, { size: 8.2, color: COLORS.taupe, align: 'right' });

  page.drawBowDivider(120);

  // Totals
  let totalItems = 0;
  let totalSales = 0;
  let totalDiscounts = 0;
  const paymentTotals = {};
  const categoryTotals = {};

  for (const bill of bills) {
    totalSales += Number(bill.total_amount || 0);
    totalDiscounts += Number(bill.discount_amount || 0);
    paymentTotals[bill.payment_mode] = (paymentTotals[bill.payment_mode] || 0) + Number(bill.total_amount || 0);
    for (const item of bill.items || []) {
      totalItems += Number(item.quantity || 0);
      if (!categoryTotals[item.category]) categoryTotals[item.category] = { qty: 0, amount: 0 };
      categoryTotals[item.category].qty += Number(item.quantity || 0);
      categoryTotals[item.category].amount += Number(item.line_total || 0);
    }
  }

  // 4 Pastel KPI Cards
  let y = 136;
  const gap = 10;
  const kpiW = (CONTENT_W - gap * 3) / 4;
  const kpiH = 52;
  const kpis = [
    { label: 'TOTAL BILLS', val: String(bills.length), fill: COLORS.lavenderSoft, text: COLORS.lavenderDark },
    { label: 'ITEMS SOLD', val: String(totalItems), fill: COLORS.hillSage, text: COLORS.sageDark },
    { label: 'DISCOUNTS', val: formatMoneyPdf(totalDiscounts, currencyLabel), fill: COLORS.hillPeach, text: COLORS.peachDark },
    { label: 'TOTAL SALES', val: formatMoneyPdf(totalSales, currencyLabel), fill: COLORS.skySoft, text: COLORS.skyDark },
  ];

  kpis.forEach((kpi, idx) => {
    const kx = MARGIN_X + idx * (kpiW + gap);
    page.roundedRect(kx, y, kpiW, kpiH, 8, { fill: kpi.fill, stroke: COLORS.tanSoft, lineWidth: 0.6 });
    page.text(kpi.label, kx + 10, y + 10, { size: 7, bold: true, color: kpi.text });
    page.text(kpi.val, kx + 10, y + 26, { size: idx >= 2 ? 11.2 : 14, bold: true, color: kpi.text });
  });

  y += kpiH + 18;
  y = drawReportTableHeader(page, y);

  const maxBodyY = PAGE_H - 96;

  if (bills.length === 0) {
    page.rect(MARGIN_X, y, CONTENT_W, 44, { fill: COLORS.white, stroke: COLORS.tanSoft, lineWidth: 0.5 });
    page.text('No bills found for the selected filter.', PAGE_W / 2, y + 17, {
      size: 9.5,
      color: COLORS.taupe,
      align: 'center',
    });
    y += 44;
  } else {
    bills.forEach((bill, index) => {
      const itemsText = (bill.items || [])
        .map((it) => {
          const extras = [];
          if (it.bottle_type) extras.push(it.bottle_type);
          if (it.size) extras.push(it.size);
          const extraStr = extras.length ? ` (${extras.join(', ')})` : '';
          return `${it.category}${extraStr} x${it.quantity}`;
        })
        .join(', ');
      const itemLines = wrapText(itemsText || '-', 196, 8, false);
      const rowH = Math.max(30, Math.max(2, itemLines.length) * 11.5 + 11);

      if (y + rowH > maxBodyY) {
        page = new PageCanvas();
        pages.push(page);
        page.drawCardFrame();
        if (logo) {
          const contH = 42;
          const contW = (logo.width / logo.height) * contH;
          page.image('ImLogo', MARGIN_X, 34, contW, contH);
        }
        page.text('Sales Report (continued)', rightX, 50, {
          size: 9.8,
          bold: true,
          color: COLORS.lavenderDark,
          align: 'right',
        });
        page.drawBowDivider(86);
        y = drawReportTableHeader(page, 102);
      }

      const rowFill = index % 2 === 1 ? COLORS.creamDark : COLORS.white;
      page.rect(MARGIN_X, y, CONTENT_W, rowH, { fill: rowFill, stroke: COLORS.tanSoft, lineWidth: 0.4 });

      page.text(bill.invoice_no, MARGIN_X + 7, y + 7, { size: 8.4, bold: true, color: COLORS.lavenderDark });
      page.text(bill.bill_date, MARGIN_X + 7, y + 18, { size: 7.5, color: COLORS.taupe });

      const custLine = wrapText(bill.customer_name, 120, 8.5, true)[0];
      page.text(custLine, MARGIN_X + 78, y + 7, { size: 8.5, bold: true, color: COLORS.cocoaDark });
      page.text(bill.mobile_no, MARGIN_X + 78, y + 18, { size: 7.6, color: COLORS.taupe });

      itemLines.forEach((ln, idx) => {
        page.text(ln, MARGIN_X + 206, y + 7 + idx * 11.5, { size: 7.9, color: COLORS.cocoaDark });
      });

      page.text(bill.payment_mode, MARGIN_X + 412, y + 10, { size: 8.1, bold: true, color: COLORS.skyDark });
      page.text(formatMoneyPdf(bill.total_amount, currencyLabel), rightX - 8, y + 10, {
        size: 8.6,
        bold: true,
        color: COLORS.cocoaDark,
        align: 'right',
      });

      y += rowH;
    });
  }

  // Breakdown boxes at bottom of last page
  const summaryBoxH = 92;
  if (y + summaryBoxH + 74 > PAGE_H - 42) {
    page = new PageCanvas();
    pages.push(page);
    page.drawCardFrame();
    if (logo) {
      const contH = 42;
      const contW = (logo.width / logo.height) * contH;
      page.image('ImLogo', MARGIN_X, 34, contW, contH);
    }
    page.text('Sales Report Summary', rightX, 50, {
      size: 9.8,
      bold: true,
      color: COLORS.lavenderDark,
      align: 'right',
    });
    page.drawBowDivider(86);
    y = 108;
  } else {
    y += 18;
  }

  const halfW = (CONTENT_W - 14) / 2;
  // Payment mode summary
  page.roundedRect(MARGIN_X, y, halfW, summaryBoxH, 8, {
    fill: COLORS.white,
    stroke: COLORS.tanSoft,
    lineWidth: 0.7,
  });
  page.text('PAYMENT SUMMARY', MARGIN_X + 12, y + 10, { size: 7.5, bold: true, color: COLORS.skyDark });
  let py = y + 26;
  const modes = Object.entries(paymentTotals);
  if (modes.length === 0) {
    page.text('No payments recorded.', MARGIN_X + 12, py, { size: 8.5, color: COLORS.taupe });
  } else {
    modes.forEach(([mode, amt]) => {
      page.text(mode, MARGIN_X + 12, py, { size: 8.8, color: COLORS.cocoaDark });
      page.text(formatMoneyPdf(amt, currencyLabel), MARGIN_X + halfW - 12, py, {
        size: 8.8,
        bold: true,
        color: COLORS.skyDark,
        align: 'right',
      });
      py += 16;
    });
  }

  // Category summary
  const catX = MARGIN_X + halfW + 14;
  page.roundedRect(catX, y, halfW, summaryBoxH, 8, {
    fill: COLORS.white,
    stroke: COLORS.tanSoft,
    lineWidth: 0.7,
  });
  page.text('CATEGORY SUMMARY', catX + 12, y + 10, { size: 7.5, bold: true, color: COLORS.lavenderDark });
  let cy = y + 26;
  const cats = Object.entries(categoryTotals);
  if (cats.length === 0) {
    page.text('No items sold.', catX + 12, cy, { size: 8.5, color: COLORS.taupe });
  } else {
    cats.slice(0, 5).forEach(([cat, info]) => {
      page.text(`${cat} (${info.qty})`, catX + 12, cy, {
        size: 8.5,
        bold: true,
        color: getCategoryPdfColor(cat),
      });
      page.text(formatMoneyPdf(info.amount, currencyLabel), catX + halfW - 12, cy, {
        size: 8.5,
        bold: true,
        color: COLORS.cocoaDark,
        align: 'right',
      });
      cy += 13;
    });
  }

  // Contact strip if space allows
  const infoY = y + summaryBoxH + 14;
  if (infoY < PAGE_H - 72) {
    const lineParts = [];
    if (settings.website) lineParts.push(settings.website);
    if (settings.phone) lineParts.push(`WhatsApp: ${settings.phone}`);
    if (settings.instagram) lineParts.push(`Instagram: ${settings.instagram}`);
    page.text(lineParts.join('   |   '), PAGE_W / 2, infoY, {
      size: 8.2,
      color: COLORS.taupe,
      align: 'center',
    });
  }

  pages.forEach((p, idx) => {
    drawPageFooter(p, settings, idx + 1, pages.length);
  });

  return buildPdfDocument(pages, logo, qr);
}

module.exports = {
  generateInvoicePdf,
  generateBillsReportPdf,
};
