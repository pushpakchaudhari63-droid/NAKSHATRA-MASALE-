(() => {
  const encoder = new TextEncoder();

  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[i] = c >>> 0;
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function createZipBlob(files) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const file of files) {
      const nameBytes = encoder.encode(file.name);
      const dataBytes = typeof file.content === 'string' ? encoder.encode(file.content) : file.content;
      const crc = crc32(dataBytes);
      const size = dataBytes.length;

      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lh.set(nameBytes, 30);
      localParts.push(lh, dataBytes);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      centralParts.push(ch);

      offset += lh.length + dataBytes.length;
    }

    let centralSize = 0;
    for (const c of centralParts) centralSize += c.length;

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);

    return new Blob([...localParts, ...centralParts, eocd], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
  }

  function escapeXml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function safeSpreadsheetText(val) {
    const str = String(val ?? '');
    return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  }

  function colLetter(index) {
    let n = index + 1;
    let out = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }

  function buildWorksheetXml(rows, colWidths, merges = []) {
    const colsXml = colWidths
      .map((w, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`)
      .join('');

    const rowsXml = rows
      .map((row, rIdx) => {
        const rowNum = rIdx + 1;
        const cellsXml = row
          .map((cell, cIdx) => {
            if (cell === null || cell === undefined) return '';
            const ref = `${colLetter(cIdx)}${rowNum}`;
            const styleAttr = cell.s !== undefined ? ` s="${cell.s}"` : '';
            if (typeof cell.v === 'number' && Number.isFinite(cell.v)) {
              return `<c r="${ref}"${styleAttr}><v>${cell.v}</v></c>`;
            }
            const text = escapeXml(safeSpreadsheetText(cell.v ?? cell));
            return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${text}</t></is></c>`;
          })
          .join('');
        return `<row r="${rowNum}">${cellsXml}</row>`;
      })
      .join('');

    const mergeXml = merges.length
      ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
      : '';

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>${colsXml}</cols>
  <sheetData>${rowsXml}</sheetData>
  ${mergeXml}
</worksheet>`;
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 1000);
  }

  const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="6">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FFF7D147"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1F7A3E"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFC0292B"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF5C0A0E"/><name val="Calibri"/></font>
  </fonts>
  <fills count="7">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF5C0A0E"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF8B1118"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF5E6C8"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE8F5EC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFDECEC"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFD49B35"/></left>
      <right style="thin"><color rgb="FFD49B35"/></right>
      <top style="thin"><color rgb="FFD49B35"/></top>
      <bottom style="thin"><color rgb="FFD49B35"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="7">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="5" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="6" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/>
  </cellXfs>
</styleSheet>`;

  function buildWorkbook(sheets) {
    const contentOverrides = sheets
      .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
      .join('');
    const sheetTags = sheets
      .map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('');
    const sheetRels = sheets
      .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join('');

    const files = [
      {
        name: '[Content_Types].xml',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${contentOverrides}
</Types>`
      },
      {
        name: '_rels/.rels',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
      },
      {
        name: 'xl/workbook.xml',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheetTags}</sheets>
</workbook>`
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheetRels}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
      },
      { name: 'xl/styles.xml', content: STYLES_XML },
      ...sheets.map((s, i) => ({
        name: `xl/worksheets/sheet${i + 1}.xml`,
        content: buildWorksheetXml(s.rows, s.widths, s.merges || [])
      }))
    ];

    return createZipBlob(files);
  }

  function statusLabel(st) {
    if (st === 'paid') return 'Paid';
    if (st === 'partial') return 'Partially Paid';
    return 'Unpaid';
  }

  function buildSalesRows(title, subtitle, rows, DB) {
    let totalPkts = 0;
    let totalKg = 0;
    let totalAmt = 0;
    let totalRec = 0;
    let totalBal = 0;

    const dataRows = rows.map((r) => {
      totalPkts += r.packets_sold;
      totalKg += r.quantity_kg;
      totalAmt += r.total_amount;
      totalRec += r.amount_received;
      totalBal += r.remaining_balance;
      const stStyle = r.payment_status === 'paid' ? 4 : (r.payment_status === 'unpaid' ? 5 : 2);
      return [
        { v: DB.formatDateDDMMYYYY(r.sale_date), s: 0 },
        { v: r.customer_name, s: 0 },
        { v: r.mobile || '-', s: 0 },
        { v: r.packets_sold, s: 0 },
        { v: r.quantity_kg, s: 0 },
        { v: r.rate_per_packet, s: 0 },
        { v: r.total_amount, s: 0 },
        { v: r.payment_method.toUpperCase(), s: 0 },
        { v: r.amount_received, s: 0 },
        { v: r.remaining_balance, s: 0 },
        { v: statusLabel(r.payment_status), s: stStyle },
        { v: r.notes || '', s: 0 }
      ];
    });

    return {
      rows: [
        [{ v: `Chaudhari Bandhu - Nakshatra Masale | ${title}`, s: 1 }],
        [{ v: subtitle, s: 2 }],
        [],
        [
          { v: 'Date', s: 3 },
          { v: 'Customer Name', s: 3 },
          { v: 'Mobile', s: 3 },
          { v: 'Packets (100g)', s: 3 },
          { v: 'Qty (KG)', s: 3 },
          { v: 'Rate/Pkt (Rs.)', s: 3 },
          { v: 'Total Amount (Rs.)', s: 3 },
          { v: 'Method', s: 3 },
          { v: 'Received (Rs.)', s: 3 },
          { v: 'Balance (Rs.)', s: 3 },
          { v: 'Status', s: 3 },
          { v: 'Notes', s: 3 }
        ],
        ...dataRows,
        [
          { v: 'TOTAL', s: 6 },
          { v: `${rows.length} Sales`, s: 6 },
          { v: '', s: 6 },
          { v: totalPkts, s: 6 },
          { v: Math.round(totalKg * 1000) / 1000, s: 6 },
          { v: '', s: 6 },
          { v: DB.roundMoney(totalAmt), s: 6 },
          { v: '', s: 6 },
          { v: DB.roundMoney(totalRec), s: 6 },
          { v: DB.roundMoney(totalBal), s: 6 },
          { v: '', s: 6 },
          { v: '', s: 6 }
        ]
      ],
      widths: [13, 24, 15, 14, 11, 14, 18, 11, 16, 16, 15, 22],
      merges: ['A1:L1', 'A2:L2']
    };
  }

  function buildProductionRows(title, subtitle, prods, DB) {
    let totalKg = 0;
    let totalPkts = 0;
    const dataRows = prods.map((p, idx) => {
      totalKg += p.quantity_kg;
      totalPkts += p.packets_produced;
      return [
        { v: idx + 1, s: 0 },
        { v: DB.formatDateDDMMYYYY(p.production_date), s: 0 },
        { v: p.quantity_kg, s: 0 },
        { v: p.packets_produced, s: 0 },
        { v: p.notes || '', s: 0 }
      ];
    });

    return {
      rows: [
        [{ v: `Chaudhari Bandhu - Nakshatra Masale | ${title}`, s: 1 }],
        [{ v: subtitle, s: 2 }],
        [],
        [
          { v: 'Sr No', s: 3 },
          { v: 'Production Date', s: 3 },
          { v: 'Quantity (KG)', s: 3 },
          { v: 'Packets (100g)', s: 3 },
          { v: 'Notes', s: 3 }
        ],
        ...dataRows,
        [
          { v: '', s: 6 },
          { v: 'TOTAL', s: 6 },
          { v: Math.round(totalKg * 1000) / 1000, s: 6 },
          { v: totalPkts, s: 6 },
          { v: `${prods.length} Batches`, s: 6 }
        ]
      ],
      widths: [10, 18, 16, 18, 34],
      merges: ['A1:E1', 'A2:E2']
    };
  }

  function buildInventoryRows(DB) {
    const snap = DB.getStockSnapshot();
    const ledger = DB.getInventoryLedger();
    return {
      rows: [
        [{ v: 'Chaudhari Bandhu - Nakshatra Masale | Inventory Report', s: 1 }],
        [{ v: `Generated: ${DB.formatDateDDMMYYYY(DB.getTodayISO())} | Ready to Cook Gravy (100g Packets)`, s: 2 }],
        [],
        [{ v: 'Stock Metric', s: 3 }, { v: 'KG', s: 3 }, { v: '100g Packets', s: 3 }],
        [{ v: 'Total Production', s: 0 }, { v: snap.total_produced_kg, s: 0 }, { v: snap.total_produced_packets, s: 0 }],
        [{ v: 'Total Sales', s: 0 }, { v: snap.total_sold_kg, s: 0 }, { v: snap.total_sold_packets, s: 0 }],
        [{ v: 'Net Stock Adjustments', s: 0 }, { v: snap.total_adjusted_kg, s: 0 }, { v: snap.total_adjusted_packets, s: 0 }],
        [{ v: 'Current Available Stock', s: 6 }, { v: snap.available_kg, s: 6 }, { v: snap.available_packets, s: 6 }],
        [],
        [
          { v: 'Date', s: 3 },
          { v: 'Type', s: 3 },
          { v: 'Party / Reason', s: 3 },
          { v: 'Packets (+/-)', s: 3 },
          { v: 'KG (+/-)', s: 3 },
          { v: 'Balance Packets', s: 3 },
          { v: 'Balance KG', s: 3 },
          { v: 'Notes', s: 3 }
        ],
        ...ledger.map((item) => [
          { v: DB.formatDateDDMMYYYY(item.date), s: 0 },
          { v: item.type.toUpperCase(), s: 0 },
          { v: item.party, s: 0 },
          { v: item.packets_delta, s: item.packets_delta >= 0 ? 4 : 5 },
          { v: item.kg_delta, s: 0 },
          { v: item.balance_packets, s: 6 },
          { v: item.balance_kg, s: 6 },
          { v: item.notes || '', s: 0 }
        ])
      ],
      widths: [14, 16, 26, 15, 13, 16, 14, 24],
      merges: ['A1:H1', 'A2:H2']
    };
  }

  function exportReportExcel(reportType, params, DB) {
    const todayStr = DB.formatDateDDMMYYYY(DB.getTodayISO());
    const sheets = [];
    let filename = `nakshatra-${reportType}-${todayStr}.xlsx`;

    if (reportType === 'complete') {
      const m = DB.getDashboardMetrics();
      const snap = DB.getStockSnapshot();
      const salesAll = DB.querySales({}).rows;
      const prodAll = DB.queryProductions({}).rows;
      const custAll = DB.getCustomers();

      sheets.push({
        name: 'Business Summary',
        rows: [
          [{ v: 'Chaudhari Bandhu - Nakshatra Masale | Complete Business Report', s: 1 }],
          [{ v: `Generated On: ${todayStr} | Product: Ready to Cook Gravy (100g Packet)`, s: 2 }],
          [],
          [{ v: 'Key Business Metric', s: 3 }, { v: 'Value', s: 3 }],
          [{ v: 'Current Available Stock (KG)', s: 6 }, { v: snap.available_kg, s: 6 }],
          [{ v: 'Current Available Stock (Packets)', s: 6 }, { v: snap.available_packets, s: 6 }],
          [{ v: 'Total Production (KG)', s: 0 }, { v: snap.total_produced_kg, s: 0 }],
          [{ v: 'Total Production (Packets)', s: 0 }, { v: snap.total_produced_packets, s: 0 }],
          [{ v: 'Total Sales (KG)', s: 0 }, { v: snap.total_sold_kg, s: 0 }],
          [{ v: 'Total Sales (Packets)', s: 0 }, { v: snap.total_sold_packets, s: 0 }],
          [{ v: 'Total Paid / Received (Rs.)', s: 4 }, { v: m.total_paid_amount, s: 4 }],
          [{ v: 'Total Unpaid / Outstanding (Rs.)', s: 5 }, { v: m.total_unpaid_amount, s: 5 }],
          [{ v: 'Total Customers', s: 0 }, { v: m.total_customers, s: 0 }]
        ],
        widths: [36, 22],
        merges: ['A1:B1', 'A2:B2']
      });
      sheets.push({ name: 'Sales History', ...buildSalesRows('All Sales History', `Generated: ${todayStr}`, salesAll, DB) });
      sheets.push({ name: 'Production History', ...buildProductionRows('Production History', `Generated: ${todayStr}`, prodAll, DB) });
      sheets.push({
        name: 'Customers',
        rows: [
          [{ v: 'Chaudhari Bandhu - Nakshatra Masale | Customer Directory', s: 1 }],
          [{ v: `Generated: ${todayStr}`, s: 2 }],
          [],
          [
            { v: 'Customer Name', s: 3 },
            { v: 'Mobile', s: 3 },
            { v: 'Address', s: 3 },
            { v: 'First Purchase', s: 3 },
            { v: 'Packets', s: 3 },
            { v: 'KG', s: 3 },
            { v: 'Total Amount (Rs.)', s: 3 },
            { v: 'Paid (Rs.)', s: 3 },
            { v: 'Outstanding (Rs.)', s: 3 }
          ],
          ...custAll.map((c) => [
            { v: c.name, s: 0 },
            { v: c.mobile || '-', s: 0 },
            { v: c.address || '-', s: 0 },
            { v: DB.formatDateDDMMYYYY(c.first_purchase_date), s: 0 },
            { v: c.total_packets, s: 0 },
            { v: c.total_kg, s: 0 },
            { v: c.total_amount, s: 0 },
            { v: c.total_paid, s: 4 },
            { v: c.outstanding_balance, s: c.outstanding_balance > 0 ? 5 : 0 }
          ])
        ],
        widths: [24, 14, 24, 14, 12, 10, 18, 15, 18],
        merges: ['A1:I1', 'A2:I2']
      });
      sheets.push({ name: 'Inventory Ledger', ...buildInventoryRows(DB) });
    } else if (reportType === 'daily') {
      const targetDate = params.date || DB.getTodayISO();
      const res = DB.querySales({ from_date: targetDate, to_date: targetDate });
      sheets.push({
        name: 'Daily Sales',
        ...buildSalesRows('Daily Sales Report', `Date: ${DB.formatDateDDMMYYYY(targetDate)}`, res.rows, DB)
      });
    } else if (reportType === 'monthly') {
      const rep = DB.getMonthlyReport(params);
      const label = `${params.month === 'all' ? 'All Months' : params.month}-${params.year === 'all' ? 'All Years' : params.year}`;
      sheets.push({
        name: 'Monthly Summary',
        rows: [
          [{ v: 'Chaudhari Bandhu - Nakshatra Masale | Monthly Summary', s: 1 }],
          [{ v: `Period: ${label} | Generated: ${todayStr}`, s: 2 }],
          [],
          [{ v: 'Metric', s: 3 }, { v: 'Value', s: 3 }],
          [{ v: 'Total Production (KG)', s: 0 }, { v: rep.summary.total_production_kg, s: 0 }],
          [{ v: 'Total Packets Produced', s: 0 }, { v: rep.summary.total_packets_produced, s: 0 }],
          [{ v: 'Total Packets Sold', s: 0 }, { v: rep.summary.total_packets_sold, s: 0 }],
          [{ v: 'Total KG Sold', s: 0 }, { v: rep.summary.total_kg_sold, s: 0 }],
          [{ v: 'Total Sales Amount (Rs.)', s: 6 }, { v: rep.summary.total_sales_amount, s: 6 }],
          [{ v: 'Cash Payments Received (Rs.)', s: 0 }, { v: rep.summary.cash_payments, s: 0 }],
          [{ v: 'Online Payments Received (Rs.)', s: 0 }, { v: rep.summary.online_payments, s: 0 }],
          [{ v: 'Total Amount Received (Rs.)', s: 4 }, { v: rep.summary.total_amount_received, s: 4 }],
          [{ v: 'Total Outstanding Balance (Rs.)', s: 5 }, { v: rep.summary.total_outstanding, s: 5 }],
          [{ v: 'Closing Stock (KG)', s: 6 }, { v: rep.summary.closing_stock_kg, s: 6 }],
          [{ v: 'Closing Stock (Packets)', s: 6 }, { v: rep.summary.closing_stock_packets, s: 6 }]
        ],
        widths: [34, 22],
        merges: ['A1:B1', 'A2:B2']
      });
      sheets.push({
        name: 'Monthly Sales',
        ...buildSalesRows('Monthly Sales Register', `Period: ${label}`, rep.sales, DB)
      });
    } else if (reportType === 'customer') {
      const cust = params.customer || 'all';
      const res = DB.querySales(params);
      sheets.push({
        name: 'Customer Report',
        ...buildSalesRows('Customer-Wise Report', `Customer: ${cust === 'all' ? 'All Customers' : cust} | Generated: ${todayStr}`, res.rows, DB)
      });
    } else if (reportType === 'production') {
      const prod = DB.queryProductions(params);
      sheets.push({
        name: 'Production Report',
        ...buildProductionRows('Production Report', `Generated: ${todayStr}`, prod.rows, DB)
      });
    } else if (reportType === 'inventory') {
      sheets.push({ name: 'Inventory Report', ...buildInventoryRows(DB) });
    } else if (reportType === 'paid_unpaid') {
      const unpaidRows = DB.querySales({ ...params, payment_status: 'unpaid' }).rows;
      const partialRows = DB.querySales({ ...params, payment_status: 'partial' }).rows;
      const paidRows = DB.querySales({ ...params, payment_status: 'paid' }).rows;
      sheets.push({
        name: 'Unpaid & Partial',
        ...buildSalesRows('Unpaid & Partially Paid Report', `Generated: ${todayStr}`, [...unpaidRows, ...partialRows], DB)
      });
      sheets.push({
        name: 'Paid Orders',
        ...buildSalesRows('Paid Sales Report', `Generated: ${todayStr}`, paidRows, DB)
      });
    }

    const blob = buildWorkbook(sheets);
    triggerDownload(blob, filename);
  }

  // Pure-JS PDF 1.4 Generator (A4 595 x 842)
  function pdfEsc(str) {
    return String(str ?? '')
      .replace(/[^\x20-\x7E]/g, '?')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');
  }

  function renderPdfPages(title, subtitle, summaryLines, columns, rowArrays) {
    const pages = [];
    const perPage = 26;
    const totalPages = Math.max(1, Math.ceil(rowArrays.length / perPage));

    for (let p = 0; p < totalPages; p++) {
      const slice = rowArrays.slice(p * perPage, (p + 1) * perPage);
      const ops = [];

      ops.push('0.36 0.04 0.05 rg 32 752 531 58 re f');
      ops.push('0.83 0.61 0.21 rg 32 749 531 3 re f');
      ops.push('BT /F2 14 Tf 0.97 0.82 0.28 rg 44 788 Td (CHAUDHARI BANDHU - NAKSHATRA MASALE) Tj ET');
      ops.push(`BT /F1 9 Tf 0.99 0.96 0.91 rg 44 768 Td (${pdfEsc(`${title} | Ready to Cook Gravy (100g Packet)`)}) Tj ET`);
      ops.push(`BT /F1 8.5 Tf 0.18 0.08 0.06 rg 32 732 Td (${pdfEsc(`${subtitle}   |   Page ${p + 1}/${totalPages}`)}) Tj ET`);

      // Summary Box
      ops.push('0.98 0.95 0.89 rg 32 686 531 38 re f');
      ops.push('0.83 0.61 0.21 RG 1 w 32 686 531 38 re S');
      if (summaryLines[0]) {
        ops.push(`BT /F2 8.5 Tf 0.36 0.04 0.05 rg 42 710 Td (${pdfEsc(summaryLines[0])}) Tj ET`);
      }
      if (summaryLines[1]) {
        ops.push(`BT /F2 8.5 Tf 0.12 0.48 0.24 rg 42 694 Td (${pdfEsc(summaryLines[1])}) Tj ET`);
      }

      // Table Header
      let y = 658;
      ops.push(`0.55 0.07 0.09 rg 32 ${y} 531 20 re f`);
      columns.forEach((c) => {
        ops.push(`BT /F2 8 Tf 1 1 1 rg ${c.x} ${y + 6} Td (${pdfEsc(c.label)}) Tj ET`);
      });

      y -= 19;
      if (slice.length === 0) {
        ops.push('BT /F1 9.5 Tf 0.42 0.27 0.22 rg 38 616 Td (No records found for this report.) Tj ET');
      } else {
        slice.forEach((cells, idx) => {
          if (idx % 2 === 1) {
            ops.push(`0.98 0.95 0.89 rg 32 ${y} 531 18 re f`);
          }
          ops.push(`0.90 0.84 0.72 RG 0.5 w 32 ${y} m 563 ${y} l S`);
          cells.forEach((val, ci) => {
            ops.push(`BT /F1 7.5 Tf 0.18 0.08 0.06 rg ${columns[ci].x} ${y + 5} Td (${pdfEsc(String(val).slice(0, columns[ci].maxChars || 20))}) Tj ET`);
          });
          y -= 18;
        });
      }

      pages.push(ops.join('\n'));
    }

    const objects = [];
    const addObj = (body) => {
      objects.push(body);
      return objects.length;
    };
    const catalogId = addObj('');
    const pagesId = addObj('');
    const font1Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    const font2Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

    const pageIds = [];
    for (const stream of pages) {
      const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      const pageId = addObj(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font1Id} 0 R /F2 ${font2Id} 0 R >> >> /Contents ${contentId} 0 R >>`
      );
      pageIds.push(pageId);
    }

    objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (let i = 0; i < objects.length; i++) {
      offsets.push(pdf.length);
      pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
    }
    const xrefStart = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

    return new Blob([encoder.encode(pdf)], { type: 'application/pdf' });
  }

  function exportReportPdf(reportType, params, DB) {
    const todayStr = DB.formatDateDDMMYYYY(DB.getTodayISO());
    const snap = DB.getStockSnapshot();
    let title = 'Business Report';
    let subtitle = `Generated: ${todayStr}`;
    let summaryLines = [];
    let columns = [];
    let rows = [];

    const salesCols = [
      { x: 36, label: 'Date', maxChars: 11 },
      { x: 92, label: 'Customer', maxChars: 20 },
      { x: 196, label: 'Pkts', maxChars: 6 },
      { x: 232, label: 'KG', maxChars: 7 },
      { x: 270, label: 'Total', maxChars: 10 },
      { x: 325, label: 'Mode', maxChars: 7 },
      { x: 370, label: 'Recd', maxChars: 10 },
      { x: 425, label: 'Bal', maxChars: 10 },
      { x: 480, label: 'Status', maxChars: 12 }
    ];

    const mapSaleRow = (r) => [
      DB.formatDateDDMMYYYY(r.sale_date),
      r.customer_name,
      r.packets_sold,
      r.quantity_kg,
      r.total_amount,
      r.payment_method.toUpperCase(),
      r.amount_received,
      r.remaining_balance,
      statusLabel(r.payment_status)
    ];

    if (reportType === 'production') {
      const prod = DB.queryProductions(params);
      title = 'Production Report';
      summaryLines = [
        `Total Production: ${prod.total_kg} KG (${prod.total_packets} Packets)   |   Batches: ${prod.rows.length}`,
        `Current Available Stock: ${snap.available_kg} KG (${snap.available_packets} Packets)`
      ];
      columns = [
        { x: 38, label: '#', maxChars: 5 },
        { x: 75, label: 'Date', maxChars: 12 },
        { x: 155, label: 'Quantity (KG)', maxChars: 12 },
        { x: 245, label: 'Packets (100g)', maxChars: 12 },
        { x: 345, label: 'Notes', maxChars: 35 }
      ];
      rows = prod.rows.map((p, i) => [
        i + 1,
        DB.formatDateDDMMYYYY(p.production_date),
        p.quantity_kg,
        p.packets_produced,
        p.notes || '-'
      ]);
    } else if (reportType === 'inventory') {
      const ledger = DB.getInventoryLedger();
      title = 'Inventory & Stock Report';
      summaryLines = [
        `Produced: ${snap.total_produced_kg} KG (${snap.total_produced_packets} Pkts)   |   Sold: ${snap.total_sold_kg} KG (${snap.total_sold_packets} Pkts)`,
        `Current Available Stock: ${snap.available_kg} KG (${snap.available_packets} Packets)`
      ];
      columns = [
        { x: 36, label: 'Date', maxChars: 11 },
        { x: 96, label: 'Type', maxChars: 12 },
        { x: 168, label: 'Party / Reason', maxChars: 24 },
        { x: 315, label: 'Pkts (+/-)', maxChars: 10 },
        { x: 380, label: 'Bal Pkts', maxChars: 10 },
        { x: 445, label: 'Bal KG', maxChars: 10 },
        { x: 500, label: 'Notes', maxChars: 12 }
      ];
      rows = ledger.map((l) => [
        DB.formatDateDDMMYYYY(l.date),
        l.type.toUpperCase(),
        l.party,
        l.packets_delta > 0 ? `+${l.packets_delta}` : l.packets_delta,
        l.balance_packets,
        l.balance_kg,
        l.notes || '-'
      ]);
    } else {
      let queryParams = { ...params };
      if (reportType === 'daily') {
        const dt = params.date || DB.getTodayISO();
        queryParams = { from_date: dt, to_date: dt };
        title = 'Daily Sales Report';
        subtitle = `Date: ${DB.formatDateDDMMYYYY(dt)} | Generated: ${todayStr}`;
      } else if (reportType === 'monthly') {
        title = 'Monthly Sales Report';
        subtitle = `Month: ${params.month || 'All'} | Year: ${params.year || 'All'}`;
      } else if (reportType === 'customer') {
        title = 'Customer-Wise Sales Report';
        subtitle = `Customer: ${params.customer === 'all' ? 'All Customers' : params.customer}`;
      } else if (reportType === 'paid_unpaid') {
        title = 'Paid & Unpaid Sales Report';
      } else {
        title = 'Complete Business Sales Report';
      }

      const res = DB.querySales(queryParams);
      summaryLines = [
        `Orders: ${res.summary.count}  |  Sold: ${res.summary.total_packets} Pkts (${res.summary.total_kg} KG)  |  Avail Stock: ${snap.available_kg} KG`,
        `Total: Rs.${res.summary.total_amount}  |  Received: Rs.${res.summary.total_received}  |  Balance: Rs.${res.summary.total_balance}`
      ];
      columns = salesCols;
      rows = res.rows.map(mapSaleRow);
    }

    const blob = renderPdfPages(title, subtitle, summaryLines, columns, rows);
    triggerDownload(blob, `nakshatra-${reportType}-${todayStr}.pdf`);
  }

  function exportJsonBackup(jsonString, todayDDMMYYYY) {
    const blob = new Blob([jsonString], { type: 'application/json' });
    triggerDownload(blob, `nakshatra-backup-${todayDDMMYYYY}.json`);
  }

  window.NakshatraExporters = {
    exportReportExcel,
    exportReportPdf,
    exportJsonBackup
  };
})();
