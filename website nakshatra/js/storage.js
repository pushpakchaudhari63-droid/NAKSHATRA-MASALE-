(() => {
  const STORAGE_KEY = 'nakshatra_masale_data_v1';
  const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

  let store = null;

  function createEmptyStore() {
    return {
      schemaVersion: 1,
      nextSaleId: 1,
      nextBatchId: 1,
      nextCustomerId: 1,
      products: [
        {
          id: 1,
          name_en: 'Nakshatra Tayar Ola Masala',
          name_mr: 'नक्षत्रा तयार ओला मसाला',
          unit: 'kg'
        }
      ],
      customers: [],
      batches: [],
      sales: []
    };
  }

  function cleanText(value, maxLength = 150) {
    if (typeof value !== 'string') return '';
    return value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLength);
  }

  function isValidDate(dateStr) {
    if (typeof dateStr !== 'string' || !DATE_REGEX.test(dateStr)) return false;
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function roundKg(val) {
    return Math.round((Number(val) || 0) * 1000) / 1000;
  }

  function roundMoney(val) {
    return Math.round((Number(val) || 0) * 100) / 100;
  }

  function getTodayIST() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  }

  // Strictly sanitize and rebuild loaded/imported records (prevents prototype pollution & malformed rows)
  function sanitizeLoadedStore(raw) {
    const base = createEmptyStore();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

    const rawCustomers = Array.isArray(raw.customers) ? raw.customers : [];
    const rawBatches = Array.isArray(raw.batches) ? raw.batches : [];
    const rawSales = Array.isArray(raw.sales) ? raw.sales : [];

    for (const c of rawCustomers) {
      if (!c || typeof c !== 'object') continue;
      const name = cleanText(c.name, 120);
      const id = Number(c.id);
      if (!name || !Number.isInteger(id) || id <= 0) continue;
      base.customers.push({
        id,
        name,
        phone: cleanText(c.phone || '', 20),
        created_at: cleanText(c.created_at || '', 40)
      });
    }

    for (const b of rawBatches) {
      if (!b || typeof b !== 'object') continue;
      const id = Number(b.id);
      const qty = Number(b.quantity_kg);
      const batchDate = cleanText(b.batch_date, 10);
      if (!Number.isInteger(id) || id <= 0 || !isValidDate(batchDate) || !Number.isFinite(qty) || qty <= 0) continue;
      base.batches.push({
        id,
        product_id: 1,
        batch_date: batchDate,
        quantity_kg: roundKg(qty),
        notes: cleanText(b.notes || '', 300),
        created_at: cleanText(b.created_at || '', 40)
      });
    }

    for (const s of rawSales) {
      if (!s || typeof s !== 'object') continue;
      const id = Number(s.id);
      const customerName = cleanText(s.customer_name, 120);
      const saleDate = cleanText(s.sale_date, 10);
      const qty = Number(s.quantity_kg);
      const price = Number(s.total_price);
      const method = cleanText(s.payment_method, 10).toLowerCase();
      const status = cleanText(s.payment_status, 10).toLowerCase();
      if (
        !Number.isInteger(id) || id <= 0 ||
        !customerName ||
        !isValidDate(saleDate) ||
        !Number.isFinite(qty) || qty <= 0 ||
        !Number.isFinite(price) || price < 0 ||
        !['cash', 'online'].includes(method) ||
        !['paid', 'unpaid'].includes(status)
      ) {
        continue;
      }
      base.sales.push({
        id,
        product_id: 1,
        customer_id: Number.isInteger(Number(s.customer_id)) ? Number(s.customer_id) : null,
        customer_name: customerName,
        customer_phone: cleanText(s.customer_phone || '', 20),
        sale_date: saleDate,
        quantity_kg: roundKg(qty),
        total_price: roundMoney(price),
        payment_method: method,
        payment_status: status,
        notes: cleanText(s.notes || '', 300),
        paid_at: s.paid_at ? cleanText(String(s.paid_at), 40) : null,
        created_at: cleanText(s.created_at || '', 40),
        updated_at: cleanText(s.updated_at || '', 40)
      });
    }

    const maxSaleId = base.sales.reduce((m, s) => Math.max(m, s.id), 0);
    const maxBatchId = base.batches.reduce((m, b) => Math.max(m, b.id), 0);
    const maxCustId = base.customers.reduce((m, c) => Math.max(m, c.id), 0);

    base.nextSaleId = Math.max(Number(raw.nextSaleId) || 1, maxSaleId + 1);
    base.nextBatchId = Math.max(Number(raw.nextBatchId) || 1, maxBatchId + 1);
    base.nextCustomerId = Math.max(Number(raw.nextCustomerId) || 1, maxCustId + 1);

    return base;
  }

  function loadStore() {
    if (store) return store;
    try {
      const rawText = localStorage.getItem(STORAGE_KEY);
      if (!rawText) {
        store = createEmptyStore();
        persist();
      } else {
        store = sanitizeLoadedStore(JSON.parse(rawText));
      }
    } catch {
      store = createEmptyStore();
    }
    return store;
  }

  function persist() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  }

  function ensureCustomer(name, phone = '') {
    const cleanName = cleanText(name, 120);
    const cleanPhone = cleanText(phone, 20);
    const existing = store.customers.find(
      (c) => c.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (existing) {
      if (cleanPhone && cleanPhone !== existing.phone) {
        existing.phone = cleanPhone;
      }
      return existing;
    }
    const created = {
      id: store.nextCustomerId++,
      name: cleanName,
      phone: cleanPhone,
      created_at: new Date().toISOString()
    };
    store.customers.push(created);
    return created;
  }

  function buildRunningStockMap() {
    const events = [
      ...store.batches.map((b) => ({
        type: 'batch',
        order: 0,
        id: b.id,
        date: b.batch_date,
        qty: Number(b.quantity_kg) || 0
      })),
      ...store.sales.map((s) => ({
        type: 'sale',
        order: 1,
        id: s.id,
        date: s.sale_date,
        qty: Number(s.quantity_kg) || 0
      }))
    ].sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.order !== b.order) return a.order - b.order;
      return a.id - b.id;
    });

    let running = 0;
    const stockMap = new Map();
    for (const ev of events) {
      if (ev.type === 'batch') {
        running = roundKg(running + ev.qty);
      } else {
        running = roundKg(running - ev.qty);
        stockMap.set(ev.id, running);
      }
    }
    return stockMap;
  }

  function getInventoryStats(today = getTodayIST()) {
    let totalProduced = 0;
    let todayProduced = 0;
    for (const b of store.batches) {
      const q = Number(b.quantity_kg) || 0;
      totalProduced += q;
      if (b.batch_date === today) todayProduced += q;
    }

    let totalSold = 0;
    let todaySold = 0;
    let todayRevenue = 0;
    let todayOrders = 0;
    for (const s of store.sales) {
      const q = Number(s.quantity_kg) || 0;
      const p = Number(s.total_price) || 0;
      totalSold += q;
      if (s.sale_date === today) {
        todaySold += q;
        todayRevenue += p;
        todayOrders += 1;
      }
    }

    return {
      today,
      total_produced_kg: roundKg(totalProduced),
      total_sold_kg: roundKg(totalSold),
      remaining_stock_kg: roundKg(totalProduced - totalSold),
      today_produced_kg: roundKg(todayProduced),
      today_sold_kg: roundKg(todaySold),
      today_revenue: roundMoney(todayRevenue),
      today_orders: todayOrders
    };
  }

  function listAvailableMonths() {
    const set = new Set([getTodayIST().slice(0, 7)]);
    for (const s of store.sales) {
      if (s.sale_date && s.sale_date.length >= 7) set.add(s.sale_date.slice(0, 7));
    }
    for (const b of store.batches) {
      if (b.batch_date && b.batch_date.length >= 7) set.add(b.batch_date.slice(0, 7));
    }
    return Array.from(set).sort((a, b) => (a < b ? 1 : -1));
  }

  function validateSale(payload) {
    const customerName = cleanText(payload?.customer_name, 120);
    if (!customerName) throw new Error('Customer name is required.');

    const saleDate = cleanText(payload?.sale_date, 10);
    if (!isValidDate(saleDate)) throw new Error('Valid date is required.');

    const qty = Number(payload?.quantity_kg);
    if (!Number.isFinite(qty) || qty <= 0 || qty > 100000) {
      throw new Error('Quantity (kg) must be greater than 0.');
    }

    const price = Number(payload?.total_price);
    if (!Number.isFinite(price) || price < 0 || price > 10000000) {
      throw new Error('Total price must be 0 or greater.');
    }

    const method = cleanText(payload?.payment_method, 10).toLowerCase();
    if (!['cash', 'online'].includes(method)) {
      throw new Error('Payment method must be Cash or Online.');
    }

    const status = cleanText(payload?.payment_status, 10).toLowerCase();
    if (!['paid', 'unpaid'].includes(status)) {
      throw new Error('Payment status must be Paid or Unpaid.');
    }

    return {
      customer_name: customerName,
      customer_phone: cleanText(payload?.customer_phone || '', 20),
      sale_date: saleDate,
      quantity_kg: roundKg(qty),
      total_price: roundMoney(price),
      payment_method: method,
      payment_status: status,
      notes: cleanText(payload?.notes || '', 300)
    };
  }

  function validateBatch(payload) {
    const batchDate = cleanText(payload?.batch_date, 10);
    if (!isValidDate(batchDate)) throw new Error('Valid date is required.');

    const qty = Number(payload?.quantity_kg);
    if (!Number.isFinite(qty) || qty <= 0 || qty > 100000) {
      throw new Error('Quantity (kg) must be greater than 0.');
    }

    return {
      batch_date: batchDate,
      quantity_kg: roundKg(qty),
      notes: cleanText(payload?.notes || '', 300)
    };
  }

  window.NakshatraStore = {
    init() {
      loadStore();
    },

    getSales(filters = {}) {
      loadStore();
      const stockMap = buildRunningStockMap();
      const searchLower = (filters.search || '').trim().toLowerCase();
      const custFilter = (filters.customer || 'all').trim().toLowerCase();

      const filtered = store.sales
        .filter((s) => {
          if (filters.month && filters.month !== 'all' && !s.sale_date.startsWith(filters.month)) {
            return false;
          }
          if (custFilter !== 'all' && s.customer_name.trim().toLowerCase() !== custFilter) {
            return false;
          }
          if (filters.payment_status && filters.payment_status !== 'all' && s.payment_status !== filters.payment_status) {
            return false;
          }
          if (filters.payment_method && filters.payment_method !== 'all' && s.payment_method !== filters.payment_method) {
            return false;
          }
          if (searchLower) {
            const hay = `${s.customer_name} ${s.notes || ''}`.toLowerCase();
            if (!hay.includes(searchLower)) return false;
          }
          return true;
        })
        .sort((a, b) => {
          if (a.sale_date !== b.sale_date) return a.sale_date < b.sale_date ? 1 : -1;
          return b.id - a.id;
        });

      let totalKg = 0;
      let totalAmount = 0;
      let paidAmount = 0;
      let unpaidAmount = 0;
      let cashAmount = 0;
      let onlineAmount = 0;

      const rows = filtered.map((s) => {
        totalKg += s.quantity_kg;
        totalAmount += s.total_price;
        if (s.payment_status === 'paid') paidAmount += s.total_price;
        else unpaidAmount += s.total_price;
        if (s.payment_method === 'cash') cashAmount += s.total_price;
        else onlineAmount += s.total_price;

        const cust = store.customers.find((c) => c.id === s.customer_id);
        return {
          ...s,
          customer_phone: cust?.phone || s.customer_phone || '',
          stock_after_kg: stockMap.get(s.id) ?? 0
        };
      });

      return {
        sales: rows,
        summary: {
          count: rows.length,
          total_kg: roundKg(totalKg),
          total_amount: roundMoney(totalAmount),
          paid_amount: roundMoney(paidAmount),
          unpaid_amount: roundMoney(unpaidAmount),
          cash_amount: roundMoney(cashAmount),
          online_amount: roundMoney(onlineAmount)
        },
        inventory: getInventoryStats(),
        months: listAvailableMonths()
      };
    },

    createSale(payload) {
      loadStore();
      const data = validateSale(payload);
      const cust = ensureCustomer(data.customer_name, data.customer_phone);
      const now = new Date().toISOString();
      store.sales.push({
        id: store.nextSaleId++,
        product_id: 1,
        customer_id: cust.id,
        customer_name: cust.name,
        customer_phone: cust.phone,
        sale_date: data.sale_date,
        quantity_kg: data.quantity_kg,
        total_price: data.total_price,
        payment_method: data.payment_method,
        payment_status: data.payment_status,
        notes: data.notes,
        paid_at: data.payment_status === 'paid' ? now : null,
        created_at: now,
        updated_at: now
      });
      persist();
      return { inventory: getInventoryStats() };
    },

    updateSale(id, payload) {
      loadStore();
      const sale = store.sales.find((s) => s.id === Number(id));
      if (!sale) throw new Error('Sale record not found.');
      const data = validateSale(payload);
      const cust = ensureCustomer(data.customer_name, data.customer_phone);
      const now = new Date().toISOString();

      sale.customer_id = cust.id;
      sale.customer_name = cust.name;
      sale.customer_phone = cust.phone;
      sale.sale_date = data.sale_date;
      sale.quantity_kg = data.quantity_kg;
      sale.total_price = data.total_price;
      sale.payment_method = data.payment_method;
      sale.payment_status = data.payment_status;
      sale.notes = data.notes;
      sale.paid_at = data.payment_status === 'paid' ? (sale.paid_at || now) : null;
      sale.updated_at = now;

      persist();
      return { inventory: getInventoryStats() };
    },

    toggleSaleStatus(id, nextStatus) {
      loadStore();
      const sale = store.sales.find((s) => s.id === Number(id));
      if (!sale) throw new Error('Sale record not found.');
      if (!['paid', 'unpaid'].includes(nextStatus)) throw new Error('Invalid status.');
      sale.payment_status = nextStatus;
      sale.paid_at = nextStatus === 'paid' ? new Date().toISOString() : null;
      sale.updated_at = new Date().toISOString();
      persist();
    },

    deleteSale(id) {
      loadStore();
      const idx = store.sales.findIndex((s) => s.id === Number(id));
      if (idx === -1) throw new Error('Sale record not found.');
      store.sales.splice(idx, 1);
      persist();
    },

    getInventory(month = 'all') {
      loadStore();
      const batches = store.batches
        .filter((b) => month === 'all' || b.batch_date.startsWith(month))
        .sort((a, b) => {
          if (a.batch_date !== b.batch_date) return a.batch_date < b.batch_date ? 1 : -1;
          return b.id - a.id;
        });

      return {
        stats: getInventoryStats(),
        batches,
        products: store.products
      };
    },

    addBatch(payload) {
      loadStore();
      const data = validateBatch(payload);
      store.batches.push({
        id: store.nextBatchId++,
        product_id: 1,
        batch_date: data.batch_date,
        quantity_kg: data.quantity_kg,
        notes: data.notes,
        created_at: new Date().toISOString()
      });
      persist();
      return { stats: getInventoryStats() };
    },

    deleteBatch(id) {
      loadStore();
      const idx = store.batches.findIndex((b) => b.id === Number(id));
      if (idx === -1) throw new Error('Batch record not found.');
      store.batches.splice(idx, 1);
      persist();
    },

    getCustomers(month = 'all') {
      loadStore();
      const map = new Map();
      for (const s of store.sales) {
        if (month !== 'all' && !s.sale_date.startsWith(month)) continue;
        const key = s.customer_name.trim().toLowerCase();
        if (!map.has(key)) {
          const dirCust = store.customers.find((c) => c.name.toLowerCase() === key);
          map.set(key, {
            customer_name: s.customer_name.trim(),
            customer_phone: dirCust?.phone || s.customer_phone || '',
            orders_count: 0,
            total_kg: 0,
            total_amount: 0,
            paid_amount: 0,
            unpaid_amount: 0,
            last_sale_date: s.sale_date
          });
        }
        const entry = map.get(key);
        entry.orders_count += 1;
        entry.total_kg = roundKg(entry.total_kg + s.quantity_kg);
        entry.total_amount = roundMoney(entry.total_amount + s.total_price);
        if (s.payment_status === 'paid') entry.paid_amount = roundMoney(entry.paid_amount + s.total_price);
        else entry.unpaid_amount = roundMoney(entry.unpaid_amount + s.total_price);
        if (s.sale_date > entry.last_sale_date) entry.last_sale_date = s.sale_date;
      }

      const customers = Array.from(map.values()).sort((a, b) => {
        if (b.unpaid_amount !== a.unpaid_amount) return b.unpaid_amount - a.unpaid_amount;
        if (b.total_amount !== a.total_amount) return b.total_amount - a.total_amount;
        return a.customer_name.localeCompare(b.customer_name);
      });

      const directory = [...store.customers].sort((a, b) => a.name.localeCompare(b.name));
      return { customers, directory };
    },

    exportBackupJson() {
      loadStore();
      return JSON.stringify(
        {
          exported_at: new Date().toISOString(),
          brand: 'Chaudhari Bandhu - Nakshatra Masale',
          data: store
        },
        null,
        2
      );
    },

    importBackupJson(jsonText) {
      let parsed;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        throw new Error('Invalid JSON backup file.');
      }
      const candidate = parsed?.data ? parsed.data : parsed;
      if (!candidate || (!Array.isArray(candidate.sales) && !Array.isArray(candidate.batches))) {
        throw new Error('Backup file format is not recognized.');
      }
      store = sanitizeLoadedStore(candidate);
      persist();
    }
  };
})();
