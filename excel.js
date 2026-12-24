'use strict';

// Zero-dependency pure-JS native OpenXML (.xlsx) workbook generator.
// Uses Node.js built-in zlib (deflateRaw) + standard ZIP container.
// Produces genuine .xlsx files with zero Excel format warnings.

const zlib = require('node:zlib');

// Standard CRC-32 lookup table for ZIP entries
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (12 << 5) | 24;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const compressedBuf = zlib.deflateRawSync(rawBuf, { level: 6 });
    const crc = crc32(rawBuf);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);            // version needed
    localHeader.writeUInt16LE(0, 6);             // flags
    localHeader.writeUInt16LE(8, 8);             // deflate
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressedBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressedBuf);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);          // version made by
    centralHeader.writeUInt16LE(20, 6);          // version needed
    centralHeader.writeUInt16LE(0, 8);           // flags
    centralHeader.writeUInt16LE(8, 10);          // deflate
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressedBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);          // extra len
    centralHeader.writeUInt16LE(0, 32);          // comment len
    centralHeader.writeUInt16LE(0, 34);          // disk start
    centralHeader.writeUInt16LE(0, 36);          // internal attr
    centralHeader.writeUInt32LE(0, 38);          // external attr
    centralHeader.writeUInt32LE(offset, 42);     // local header offset

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedBuf.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDirBuf.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, endRecord]);
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function colLetter(index) {
  let num = index + 1;
  let result = '';
  while (num > 0) {
    const rem = (num - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    num = Math.floor((num - 1) / 26);
  }
  return result;
}

function buildWorksheetXml({ columns, rows }) {
  const colsXml = columns
    .map((col, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${col.width}" customWidth="1"/>`)
    .join('');

  const rowsXml = rows
    .map((row, rowIdx) => {
      const rNum = rowIdx + 1;
      const heightAttr = row.height ? ` ht="${row.height}" customHeight="1"` : '';
      const cellsXml = row.cells
        .map((cell, colIdx) => {
          const ref = `${colLetter(colIdx)}${rNum}`;
          const styleAttr = cell.style ? ` s="${cell.style}"` : '';
          if (cell.value === null || cell.value === undefined || cell.value === '') {
            return `<c r="${ref}"${styleAttr}/>`;
          }
          if (cell.type === 'number' && Number.isFinite(Number(cell.value))) {
            return `<c r="${ref}"${styleAttr}><v>${Number(cell.value)}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${escapeXml(cell.value)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rNum}"${heightAttr}>${cellsXml}</row>`;
    })
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXml}</sheetData>` +
    '</worksheet>'
  );
}

// Style indices defined in styles.xml:
// 0 = default normal text
// 1 = pastel lavender header (bold slate-plum text, centered/left, border)
// 2 = money cell (#,##0.00, thin border)
// 3 = normal bordered text
// 4 = integer centered cell (thin border)
// 5 = pastel sky total row text (bold)
// 6 = pastel sky total row money (#,##0.00, bold)
// 7 = pastel sky total row integer (bold, centered)
// 8 = title row (bold large plum text)
function buildStylesXml() {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="1">' +
    '<numFmt numFmtId="164" formatCode="#,##0.00"/>' +
    '</numFmts>' +
    '<fonts count="4">' +
    '<font><sz val="10"/><color rgb="FF384756"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="10"/><color rgb="FF4A3A6A"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="10"/><color rgb="FF2C5B78"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="14"/><color rgb="FF64508B"/><name val="Calibri"/></font>' +
    '</fonts>' +
    '<fills count="4">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEBE5F4"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE3F1F9"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="2">' +
    '<border><left/><right/><top/><bottom/><diagonal/></border>' +
    '<border>' +
    '<left style="thin"><color rgb="FFDBD2E6"/></left>' +
    '<right style="thin"><color rgb="FFDBD2E6"/></right>' +
    '<top style="thin"><color rgb="FFDBD2E6"/></top>' +
    '<bottom style="thin"><color rgb="FFDBD2E6"/></bottom>' +
    '<diagonal/>' +
    '</border>' +
    '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="9">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
    '<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>' +
    '<xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>' +
    '<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>' +
    '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>'
  );
}

function generateBillsExcel(bills, settings = {}) {
  const stallName = settings.stall_name || 'Mizzy Kids Essentials';
  const generatedOn = new Date().toLocaleString('en-IN');

  // ===== Sheet 1: Bills Summary =====
  const summaryColumns = [
    { width: 14 }, // Invoice No
    { width: 14 }, // Date
    { width: 22 }, // Customer Name
    { width: 16 }, // Mobile No
    { width: 12 }, // Items Qty
    { width: 14 }, // Subtotal
    { width: 14 }, // Discount
    { width: 15 }, // Total Amount
    { width: 13 }, // Payment Mode
    { width: 28 }, // Notes
  ];

  const summaryRows = [
    { height: 26, cells: [{ value: `${stallName} — Bills Summary`, style: 8 }] },
    { height: 18, cells: [{ value: `Generated: ${generatedOn}  |  Total Bills: ${bills.length}` }] },
    { height: 8, cells: [] },
    {
      height: 24,
      cells: [
        'Invoice No', 'Date', 'Customer Name', 'Mobile No', 'Total Qty',
        'Subtotal (Rs.)', 'Discount (Rs.)', 'Total (Rs.)', 'Payment Mode', 'Notes',
      ].map((label) => ({ value: label, style: 1 })),
    },
  ];

  let sumQty = 0;
  let sumSubtotal = 0;
  let sumDiscount = 0;
  let sumTotal = 0;

  for (const bill of bills) {
    const qty = Number(bill.total_qty ?? (bill.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0));
    sumQty += qty;
    sumSubtotal += Number(bill.subtotal || 0);
    sumDiscount += Number(bill.discount_amount || 0);
    sumTotal += Number(bill.total_amount || 0);

    summaryRows.push({
      height: 20,
      cells: [
        { value: bill.invoice_no, style: 3 },
        { value: bill.bill_date, style: 3 },
        { value: bill.customer_name, style: 3 },
        { value: bill.mobile_no, style: 3 },
        { value: qty, type: 'number', style: 4 },
        { value: Number(bill.subtotal || 0), type: 'number', style: 2 },
        { value: Number(bill.discount_amount || 0), type: 'number', style: 2 },
        { value: Number(bill.total_amount || 0), type: 'number', style: 2 },
        { value: bill.payment_mode, style: 4 },
        { value: bill.notes || '', style: 3 },
      ],
    });
  }

  summaryRows.push({
    height: 24,
    cells: [
      { value: 'TOTAL', style: 5 },
      { value: '', style: 5 },
      { value: `${bills.length} bill${bills.length === 1 ? '' : 's'}`, style: 5 },
      { value: '', style: 5 },
      { value: sumQty, type: 'number', style: 7 },
      { value: Math.round(sumSubtotal * 100) / 100, type: 'number', style: 6 },
      { value: Math.round(sumDiscount * 100) / 100, type: 'number', style: 6 },
      { value: Math.round(sumTotal * 100) / 100, type: 'number', style: 6 },
      { value: '', style: 5 },
      { value: '', style: 5 },
    ],
  });

  // ===== Sheet 2: Itemized Details =====
  const itemColumns = [
    { width: 14 }, // Invoice No
    { width: 14 }, // Date
    { width: 20 }, // Customer Name
    { width: 15 }, // Mobile No
    { width: 28 }, // Product Title
    { width: 14 }, // Category
    { width: 16 }, // Bottle Type
    { width: 11 }, // Size
    { width: 9 },  // Qty
    { width: 14 }, // Unit Price
    { width: 15 }, // Line Total
    { width: 13 }, // Payment Mode
  ];

  const itemRows = [
    { height: 26, cells: [{ value: `${stallName} — Itemized Sales Details`, style: 8 }] },
    { height: 18, cells: [{ value: `Generated: ${generatedOn}` }] },
    { height: 8, cells: [] },
    {
      height: 24,
      cells: [
        'Invoice No', 'Date', 'Customer Name', 'Mobile No', 'Product Title',
        'Category', 'Bottle Type', 'Size', 'Qty', 'Rate (Rs.)', 'Amount (Rs.)', 'Payment Mode',
      ].map((label) => ({ value: label, style: 1 })),
    },
  ];

  let detailQty = 0;
  let detailAmount = 0;

  for (const bill of bills) {
    for (const item of bill.items || []) {
      const qty = Number(item.quantity || 0);
      const amt = Number(item.line_total || 0);
      detailQty += qty;
      detailAmount += amt;

      itemRows.push({
        height: 20,
        cells: [
          { value: bill.invoice_no, style: 3 },
          { value: bill.bill_date, style: 3 },
          { value: bill.customer_name, style: 3 },
          { value: bill.mobile_no, style: 3 },
          { value: item.product_title, style: 3 },
          { value: item.category, style: 3 },
          { value: item.bottle_type || '', style: 3 },
          { value: item.size || '', style: 4 },
          { value: qty, type: 'number', style: 4 },
          { value: Number(item.unit_price || 0), type: 'number', style: 2 },
          { value: amt, type: 'number', style: 2 },
          { value: bill.payment_mode, style: 4 },
        ],
      });
    }
  }

  itemRows.push({
    height: 24,
    cells: [
      { value: 'TOTAL', style: 5 },
      { value: '', style: 5 },
      { value: '', style: 5 },
      { value: '', style: 5 },
      { value: '', style: 5 },
      { value: '', style: 5 },
      { value: '', style: 5 },
      { value: '', style: 5 },
      { value: detailQty, type: 'number', style: 7 },
      { value: '', style: 5 },
      { value: Math.round(detailAmount * 100) / 100, type: 'number', style: 6 },
      { value: '', style: 5 },
    ],
  });

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' +
    '<sheet name="Bills Summary" sheetId="1" r:id="rId1"/>' +
    '<sheet name="Itemized Details" sheetId="2" r:id="rId2"/>' +
    '</sheets>' +
    '</workbook>';

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  return buildZip([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRelsXml },
    { name: 'xl/styles.xml', data: buildStylesXml() },
    { name: 'xl/worksheets/sheet1.xml', data: buildWorksheetXml({ columns: summaryColumns, rows: summaryRows }) },
    { name: 'xl/worksheets/sheet2.xml', data: buildWorksheetXml({ columns: itemColumns, rows: itemRows }) },
  ]);
}

module.exports = {
  generateBillsExcel,
};
