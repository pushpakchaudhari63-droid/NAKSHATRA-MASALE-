(() => {
  const DB = window.NakshatraDB;
  const Charts = window.NakshatraCharts;
  const Exporters = window.NakshatraExporters;
  const I18n = window.NakshatraI18n;

  let currentSection = 'dashboard';
  let totalEditedManually = false;
  let isUnlocked = false;
  let hasInitializedDashboard = false;
  let cachedUiState = null;
  let isRestoringUi = false;

  // SHA-256 hashes of the private owner credentials
  const OWNER_USERNAME_HASH = 'acf32d7e7c61f11ad164372c2692c4482d04717222c757122d189d093c228fb1';
  const OWNER_PASSWORD_HASH = '1280b55617fec5c66f17015d194d7a6104ee7b9f78da753273ea5482db67d89e';

  const SECTION_TITLES = {
    dashboard: 'Dashboard',
    'add-sale': 'Add New Sale',
    'sales-history': 'Sales History',
    customers: 'Customers',
    inventory: 'Inventory Management',
    'add-production': 'Add Production',
    'production-history': 'Production History',
    'monthly-reports': 'Monthly Reports',
    'customer-reports': 'Customer Reports',
    exports: 'PDF / Excel Export',
    settings: 'Settings'
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function fmtRs(val) {
    const n = Number(val) || 0;
    return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  }

  function fmtDate(iso) {
    return DB.formatDateDDMMYYYY(iso);
  }

  function showToast(msg, isError = false) {
    const container = document.getElementById('toast-container');
    const toast = el('div', `toast${isError ? ' toast-error' : ''}`, msg);
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3600);
  }

  function statusBadge(status) {
    if (status === 'paid') return el('span', 'badge badge-paid', 'Paid');
    if (status === 'partial') return el('span', 'badge badge-partial', 'Partially Paid');
    return el('span', 'badge badge-unpaid', 'Unpaid');
  }

  function methodBadge(method) {
    return el(
      'span',
      `badge ${method === 'cash' ? 'badge-cash' : 'badge-online'}`,
      method === 'cash' ? 'Cash' : 'Online'
    );
  }

  function closeSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebar-backdrop').classList.add('hidden');
  }

  function navigateTo(section) {
    if (!isUnlocked) return;
    currentSection = section;
    document.querySelectorAll('.nav-link').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.section === section);
    });
    document.querySelectorAll('.view-section').forEach((sec) => {
      const match = sec.id === `sec-${section}`;
      sec.classList.toggle('hidden', !match);
      sec.classList.toggle('active', match);
    });
    document.getElementById('page-title').textContent = SECTION_TITLES[section] || 'Nakshatra Masale';
    closeSidebar();
    renderCurrentSection();
    if (!isRestoringUi) saveUiStateNow();
  }

  function populateSelectors() {
    const years = DB.getAvailableYears();
    const yearSelectors = ['mr-year', 'cr-year', 'exp-year'];
    yearSelectors.forEach((id) => {
      const sel = document.getElementById(id);
      const cur = sel.value;
      sel.replaceChildren();
      const allOpt = document.createElement('option');
      allOpt.value = 'all';
      allOpt.textContent = 'All Years';
      sel.appendChild(allOpt);
      years.forEach((y) => {
        const opt = document.createElement('option');
        opt.value = y;
        opt.textContent = y;
        sel.appendChild(opt);
      });
      if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
      else if (id === 'mr-year') sel.value = DB.getTodayISO().slice(0, 4);
    });

    const customers = DB.getCustomers();
    const custSelects = ['mr-customer', 'cr-customer', 'exp-customer'];
    custSelects.forEach((id) => {
      const sel = document.getElementById(id);
      const cur = sel.value;
      sel.replaceChildren();
      const allOpt = document.createElement('option');
      allOpt.value = 'all';
      allOpt.textContent = 'All Customers';
      sel.appendChild(allOpt);
      customers.forEach((c) => {
        const opt = document.createElement('option');
        opt.value = c.name;
        opt.textContent = c.mobile ? `${c.name} (${c.mobile})` : c.name;
        sel.appendChild(opt);
      });
      if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
    });

    const dl = document.getElementById('customer-datalist');
    dl.replaceChildren();
    customers.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.name;
      dl.appendChild(opt);
    });
  }

  function formatSavedTime(iso) {
    if (!iso) return 'Not saved yet';
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return 'Saved locally';
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    }).format(dt);
  }

  function refreshDataStoreUI() {
    const st = DB.getDataStoreStatus();
    const badge = document.getElementById('sidebar-datastore-badge');
    const timeEl = document.getElementById('sidebar-datastore-time');
    if (badge) badge.textContent = `${st.counts.total} Record${st.counts.total === 1 ? '' : 's'} Saved`;
    if (timeEl) timeEl.textContent = st.lastSavedAt ? `Saved ${formatSavedTime(st.lastSavedAt)}` : 'Auto-saved locally';

    const countsEl = document.getElementById('ds-record-counts');
    if (countsEl) {
      countsEl.textContent = `${st.counts.sales} Sales • ${st.counts.productions} Production • ${st.counts.customers} Customers • ${st.counts.adjustments} Adjustments`;
    }
    const persistEl = document.getElementById('ds-persist-mode');
    if (persistEl) {
      persistEl.textContent = st.isPersistent
        ? 'Persistent Browser Storage (Protected)'
        : 'IndexedDB + localStorage Active';
    }
    const lastSavedEl = document.getElementById('ds-last-saved');
    if (lastSavedEl) {
      lastSavedEl.textContent = st.lastSavedAt ? formatSavedTime(st.lastSavedAt) : 'Waiting for first entry';
    }
    const linkedDirEl = document.getElementById('ds-linked-dir');
    if (linkedDirEl) {
      linkedDirEl.textContent = st.linkedDirName
        ? `${st.linkedDirName}/ (Auto-saving sorted data)`
        : (st.supportsFolderLink ? 'Not linked yet (click Link Project data/ Folder)' : 'Use Link Single File or Download Backup');
    }
    const linkedEl = document.getElementById('ds-linked-file');
    if (linkedEl) {
      linkedEl.textContent = st.linkedFileName
        ? `${st.linkedFileName} (Auto-syncing)`
        : (st.supportsFileLink ? 'Not linked yet (optional)' : 'Use Download Backup (JSON)');
    }

    const pill = document.getElementById('sidebar-sync-status');
    const folderStatusEl = document.getElementById('folder-status-name');
    const folderSecEl = document.getElementById('folder-security-mode');
    const folderLastEl = document.getElementById('folder-last-sync');
    const folderModeSel = document.getElementById('folder-mode-select');

    const modeLabel = st.folderMode === 'plain'
      ? 'Plain Sorted JSON (5 sorted files)'
      : (st.encryptionSupported ? 'AES-256-GCM Encrypted (Private)' : 'Local JSON (Web Crypto unavailable)');

    let pillText = '📁 data/ folder not linked';
    let pillCls = 'sync-status-pill';
    if (st.lastFolderError) {
      pillText = `⚠ ${st.lastFolderError}`;
      pillCls = 'sync-status-pill is-error';
    } else if (st.linkedDirName) {
      pillText = st.lastFolderSyncAt
        ? `🔒 Saved in ${st.linkedDirName}/`
        : `📁 Linked: ${st.linkedDirName}/ (Click to sync)`;
      pillCls = st.lastFolderSyncAt ? 'sync-status-pill is-synced' : 'sync-status-pill';
    }

    if (pill) {
      pill.className = pillCls;
      pill.textContent = pillText;
    }
    if (folderStatusEl) {
      folderStatusEl.textContent = st.linkedDirName
        ? `Linked to "${st.linkedDirName}/" folder`
        : 'Not linked yet (browser storage active)';
    }
    if (folderSecEl) folderSecEl.textContent = modeLabel;
    if (folderLastEl) folderLastEl.textContent = st.lastFolderSyncAt ? formatSavedTime(st.lastFolderSyncAt) : 'Waiting for folder link / save';
    if (folderModeSel) folderModeSel.value = st.folderMode;
  }

  async function linkOrSyncDataFolder() {
    if (!isUnlocked) return;
    const st = DB.getDataStoreStatus();
    if (!st.linkedDirName) {
      try {
        const res = await DB.linkDataFolder();
        refreshDataStoreUI();
        if (res.loadedFromFolder) {
          renderAll();
          showToast(`Linked "${res.folderName}/" folder and loaded existing sorted data!`);
        } else {
          showToast(`Linked "${res.folderName}/" folder! All data will now save there automatically.`);
        }
      } catch (err) {
        if (err?.name === 'AbortError') return;
        showToast(err.message || 'Could not link data/ folder.', true);
      }
      return;
    }

    const syncRes = await DB.syncDataFolderNow();
    if (syncRes.ok) {
      refreshDataStoreUI();
      if (syncRes.loaded) renderAll();
      showToast(`Synced sorted data with "${st.linkedDirName}/" folder!`);
    } else {
      try {
        const res = await DB.linkDataFolder();
        refreshDataStoreUI();
        if (res.loadedFromFolder) renderAll();
        showToast(`Re-linked "${res.folderName}/" folder and synced!`);
      } catch (err) {
        if (err?.name === 'AbortError') return;
        showToast(err.message || 'Could not sync data/ folder.', true);
      }
    }
  }

  function refreshHeaderAndSidebar() {
    const snap = DB.getStockSnapshot();
    document.getElementById('sidebar-stock-badge').textContent =
      `${snap.available_kg} KG (${snap.available_packets} Pkts)`;
    document.getElementById('sale-form-avail').textContent =
      `${snap.available_packets} Pkts (${snap.available_kg} KG)`;
    document.getElementById('prod-form-stock').textContent =
      `${snap.available_kg} KG / ${snap.available_packets} Pkts`;
    refreshDataStoreUI();
  }

  function renderDashboard() {
    const m = DB.getDashboardMetrics();
    document.getElementById('d-avail-kg').textContent = `${m.available_kg} KG`;
    document.getElementById('d-avail-pkts').textContent = String(m.available_packets);
    document.getElementById('d-today-prod-kg').textContent = `${m.today_production_kg} KG`;
    document.getElementById('d-today-prod-pkts').textContent = String(m.today_production_packets);
    document.getElementById('d-today-sales-amt').textContent = fmtRs(m.today_sales_amount);
    document.getElementById('d-today-sales-pkts').textContent = String(m.today_sales_packets);
    document.getElementById('d-today-sales-kg').textContent = `${m.today_sales_kg} KG`;
    document.getElementById('d-total-paid').textContent = fmtRs(m.total_paid_amount);
    document.getElementById('d-total-unpaid').textContent = fmtRs(m.total_unpaid_amount);
    document.getElementById('d-total-customers').textContent = String(m.total_customers);

    const [y, mo] = m.currentMonth.split('-');
    const monthName = new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString('en-IN', {
      month: 'long',
      year: 'numeric'
    });
    document.getElementById('d-month-label').textContent = monthName;
    document.getElementById('d-m-pkts').textContent = String(m.monthly_summary.packets);
    document.getElementById('d-m-kg').textContent = `${m.monthly_summary.kg} KG`;
    document.getElementById('d-m-amt').textContent = fmtRs(m.monthly_summary.amount);
    document.getElementById('d-m-rec').textContent = fmtRs(m.monthly_summary.received);
    document.getElementById('d-m-unpaid').textContent = fmtRs(m.monthly_summary.unpaid);

    const series = DB.getChartSeries();
    Charts.renderDailyBarChart(document.getElementById('dash-bar-chart'), series.daily);
    Charts.renderPaymentMixBars(document.getElementById('dash-mix-chart'), m);
  }

  function renderSalesHistory() {
    const filters = {
      search: document.getElementById('sh-search').value.trim(),
      payment_status: document.getElementById('sh-status').value,
      payment_method: document.getElementById('sh-method').value,
      sort_by: document.getElementById('sh-sort').value
    };
    const { rows } = DB.querySales(filters);
    const tbody = document.getElementById('sales-history-tbody');
    const empty = document.getElementById('sales-history-empty');
    tbody.replaceChildren();

    if (rows.length === 0) {
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    rows.forEach((r) => {
      const tr = document.createElement('tr');
      tr.appendChild(el('td', '', fmtDate(r.sale_date)));

      const nameTd = document.createElement('td');
      nameTd.appendChild(el('strong', '', r.customer_name));
      if (r.notes) nameTd.appendChild(el('div', 'helper-copy', r.notes));
      tr.appendChild(nameTd);

      tr.appendChild(el('td', '', r.mobile || '-'));
      tr.appendChild(el('td', 'num', String(r.packets_sold)));
      tr.appendChild(el('td', 'num', `${r.quantity_kg}`));
      tr.appendChild(el('td', 'num', fmtRs(r.rate_per_packet)));
      tr.appendChild(el('td', 'num', fmtRs(r.total_amount)));

      const mTd = document.createElement('td');
      mTd.appendChild(methodBadge(r.payment_method));
      tr.appendChild(mTd);

      tr.appendChild(el('td', 'num text-green', fmtRs(r.amount_received)));
      tr.appendChild(el('td', `num${r.remaining_balance > 0 ? ' text-red' : ''}`, fmtRs(r.remaining_balance)));

      const sTd = document.createElement('td');
      sTd.appendChild(statusBadge(r.payment_status));
      tr.appendChild(sTd);

      const actTd = document.createElement('td', 'no-print');
      const wrap = el('div', 'row-actions');
      if (r.remaining_balance > 0) {
        const payBtn = el('button', 'btn btn-outline btn-tiny', '₹ Pay');
        payBtn.type = 'button';
        payBtn.addEventListener('click', () => openPaymentModal(r));
        wrap.appendChild(payBtn);
      }
      const editBtn = el('button', 'btn btn-outline btn-tiny', '✎');
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => startEditSale(r));
      const delBtn = el('button', 'btn btn-danger-ghost btn-tiny', '🗑');
      delBtn.type = 'button';
      delBtn.addEventListener('click', () => {
        if (!window.confirm('Delete this sale record? Stock will be restored automatically.')) return;
        DB.deleteSale(r.id);
        showToast('Sale deleted and stock restored.');
        renderAll();
      });
      wrap.append(editBtn, delBtn);
      actTd.appendChild(wrap);
      tr.appendChild(actTd);

      tbody.appendChild(tr);
    });
  }

  function renderCustomers() {
    const search = document.getElementById('cust-search').value.trim();
    const list = DB.getCustomers(search);
    const tbody = document.getElementById('customers-tbody');
    const empty = document.getElementById('customers-empty');
    tbody.replaceChildren();

    if (list.length === 0) {
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    list.forEach((c) => {
      const tr = document.createElement('tr');
      tr.appendChild(el('td', '', c.name));
      tr.appendChild(el('td', '', c.mobile || '-'));
      tr.appendChild(el('td', '', c.address || '-'));
      tr.appendChild(el('td', '', fmtDate(c.first_purchase_date)));
      tr.appendChild(el('td', 'num', String(c.total_packets)));
      tr.appendChild(el('td', 'num', fmtRs(c.total_amount)));
      tr.appendChild(el('td', 'num text-green', fmtRs(c.total_paid)));
      tr.appendChild(el('td', `num${c.outstanding_balance > 0 ? ' text-red' : ''}`, fmtRs(c.outstanding_balance)));

      const actTd = document.createElement('td');
      const wrap = el('div', 'row-actions');
      const repBtn = el('button', 'btn btn-outline btn-tiny', 'Report');
      repBtn.type = 'button';
      repBtn.addEventListener('click', () => {
        document.getElementById('cr-customer').value = c.name;
        navigateTo('customer-reports');
      });
      const editBtn = el('button', 'btn btn-outline btn-tiny', 'Edit');
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => {
        document.getElementById('cust-edit-id').value = c.id || '';
        document.getElementById('cust-name').value = c.name;
        document.getElementById('cust-mobile').value = c.mobile || '';
        document.getElementById('cust-address').value = c.address || '';
        document.getElementById('cust-form-title').textContent = 'Edit Customer';
        document.getElementById('cust-cancel-btn').classList.remove('hidden');
      });
      wrap.append(repBtn, editBtn);
      actTd.appendChild(wrap);
      tr.appendChild(actTd);

      tbody.appendChild(tr);
    });
  }

  function renderInventory() {
    const snap = DB.getStockSnapshot();
    document.getElementById('inv-prod-kg').textContent = `${snap.total_produced_kg} KG`;
    document.getElementById('inv-prod-pkts').textContent = String(snap.total_produced_packets);
    document.getElementById('inv-sold-kg').textContent = `${snap.total_sold_kg} KG`;
    document.getElementById('inv-sold-pkts').textContent = String(snap.total_sold_packets);
    document.getElementById('inv-avail-kg').textContent = `${snap.available_kg} KG`;
    document.getElementById('inv-avail-pkts').textContent = String(snap.available_packets);
    document.getElementById('inv-adj-pkts').textContent = `${snap.total_adjusted_packets} Pkts`;
    document.getElementById('inv-adj-kg').textContent = `${snap.total_adjusted_kg} KG net`;

    const ledger = DB.getInventoryLedger();
    const tbody = document.getElementById('inventory-ledger-tbody');
    const empty = document.getElementById('inventory-ledger-empty');
    tbody.replaceChildren();

    if (ledger.length === 0) {
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    ledger.forEach((row) => {
      const tr = document.createElement('tr');
      tr.appendChild(el('td', '', fmtDate(row.date)));
      tr.appendChild(el('td', '', row.type.toUpperCase()));
      tr.appendChild(el('td', '', row.party));
      tr.appendChild(
        el(
          'td',
          `num ${row.packets_delta >= 0 ? 'text-green' : 'text-red'}`,
          row.packets_delta > 0 ? `+${row.packets_delta}` : String(row.packets_delta)
        )
      );
      tr.appendChild(el('td', 'num', row.kg_delta > 0 ? `+${row.kg_delta}` : String(row.kg_delta)));
      tr.appendChild(el('td', 'num', String(row.balance_packets)));
      tr.appendChild(el('td', 'num', `${row.balance_kg} KG`));
      tr.appendChild(el('td', '', row.notes || '-'));
      tbody.appendChild(tr);
    });
  }

  function renderProductionHistory() {
    const { rows } = DB.queryProductions({});
    const tbody = document.getElementById('prod-history-tbody');
    const empty = document.getElementById('prod-history-empty');
    tbody.replaceChildren();

    if (rows.length === 0) {
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    rows.forEach((p) => {
      const tr = document.createElement('tr');
      tr.appendChild(el('td', '', fmtDate(p.production_date)));
      tr.appendChild(el('td', 'num', `${p.quantity_kg} KG`));
      tr.appendChild(el('td', 'num', `${p.packets_produced} Pkts`));
      tr.appendChild(el('td', '', p.notes || '-'));

      const actTd = document.createElement('td', 'no-print');
      const delBtn = el('button', 'btn btn-danger-ghost btn-tiny', '🗑 Delete');
      delBtn.type = 'button';
      delBtn.addEventListener('click', () => {
        if (!window.confirm('Delete this production batch?')) return;
        try {
          DB.deleteProduction(p.id);
          showToast('Production batch deleted.');
          renderAll();
        } catch (err) {
          showToast(err.message, true);
        }
      });
      actTd.appendChild(delBtn);
      tr.appendChild(actTd);
      tbody.appendChild(tr);
    });
  }

  function getMonthlyFilterParams() {
    return {
      month: document.getElementById('mr-month').value,
      year: document.getElementById('mr-year').value,
      customer: document.getElementById('mr-customer').value,
      payment_method: document.getElementById('mr-method').value,
      payment_status: document.getElementById('mr-status').value,
      from_date: document.getElementById('mr-from').value,
      to_date: document.getElementById('mr-to').value
    };
  }

  function renderMonthlyReports() {
    const rep = DB.getMonthlyReport(getMonthlyFilterParams());
    const s = rep.summary;
    document.getElementById('mr-sum-prod').textContent = `${s.total_production_kg} KG / ${s.total_packets_produced}`;
    document.getElementById('mr-sum-sold').textContent = `${s.total_kg_sold} KG / ${s.total_packets_sold}`;
    document.getElementById('mr-sum-total').textContent = fmtRs(s.total_sales_amount);
    document.getElementById('mr-sum-cash').textContent = fmtRs(s.cash_payments);
    document.getElementById('mr-sum-online').textContent = fmtRs(s.online_payments);
    document.getElementById('mr-sum-rec').textContent = fmtRs(s.total_amount_received);
    document.getElementById('mr-sum-out').textContent = fmtRs(s.total_outstanding);
    document.getElementById('mr-sum-close').textContent = `${s.closing_stock_kg} KG / ${s.closing_stock_packets}`;

    const tbody = document.getElementById('mr-tbody');
    const empty = document.getElementById('mr-empty');
    tbody.replaceChildren();
    if (rep.sales.length === 0) {
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    rep.sales.forEach((r) => {
      const tr = document.createElement('tr');
      tr.appendChild(el('td', '', fmtDate(r.sale_date)));
      tr.appendChild(el('td', '', r.customer_name));
      tr.appendChild(el('td', 'num', String(r.packets_sold)));
      tr.appendChild(el('td', 'num', String(r.quantity_kg)));
      tr.appendChild(el('td', 'num', fmtRs(r.total_amount)));
      const mTd = document.createElement('td');
      mTd.appendChild(methodBadge(r.payment_method));
      tr.appendChild(mTd);
      tr.appendChild(el('td', 'num text-green', fmtRs(r.amount_received)));
      tr.appendChild(el('td', `num${r.remaining_balance > 0 ? ' text-red' : ''}`, fmtRs(r.remaining_balance)));
      const sTd = document.createElement('td');
      sTd.appendChild(statusBadge(r.payment_status));
      tr.appendChild(sTd);
      tbody.appendChild(tr);
    });
  }

  function getCustomerReportParams() {
    return {
      customer: document.getElementById('cr-customer').value,
      month: document.getElementById('cr-month').value,
      year: document.getElementById('cr-year').value
    };
  }

  function renderCustomerReports() {
    const params = getCustomerReportParams();
    const { rows, summary } = DB.querySales(params);
    document.getElementById('cr-sum-name').textContent =
      params.customer === 'all' ? 'All Customers' : params.customer;
    document.getElementById('cr-sum-qty').textContent = `${summary.total_packets} Pkts / ${summary.total_kg} KG`;
    document.getElementById('cr-sum-total').textContent = fmtRs(summary.total_amount);
    document.getElementById('cr-sum-paid').textContent = fmtRs(summary.total_received);
    document.getElementById('cr-sum-bal').textContent = fmtRs(summary.total_balance);

    const tbody = document.getElementById('cr-tbody');
    const empty = document.getElementById('cr-empty');
    tbody.replaceChildren();
    if (rows.length === 0) {
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    rows.forEach((r) => {
      const tr = document.createElement('tr');
      tr.appendChild(el('td', '', fmtDate(r.sale_date)));
      tr.appendChild(el('td', '', r.customer_name));
      tr.appendChild(el('td', 'num', String(r.packets_sold)));
      tr.appendChild(el('td', 'num', String(r.quantity_kg)));
      tr.appendChild(el('td', 'num', fmtRs(r.total_amount)));
      const mTd = document.createElement('td');
      mTd.appendChild(methodBadge(r.payment_method));
      tr.appendChild(mTd);
      tr.appendChild(el('td', 'num text-green', fmtRs(r.amount_received)));
      tr.appendChild(el('td', `num${r.remaining_balance > 0 ? ' text-red' : ''}`, fmtRs(r.remaining_balance)));
      const sTd = document.createElement('td');
      sTd.appendChild(statusBadge(r.payment_status));
      tr.appendChild(sTd);
      tbody.appendChild(tr);
    });
  }

  function renderSettings() {
    document.getElementById('set-default-rate').value = DB.getSettings().defaultRatePerPacket;
    refreshDataStoreUI();
  }

  function renderCurrentSection() {
    refreshHeaderAndSidebar();
    populateSelectors();
    if (currentSection === 'dashboard') renderDashboard();
    else if (currentSection === 'sales-history') renderSalesHistory();
    else if (currentSection === 'customers') renderCustomers();
    else if (currentSection === 'inventory') renderInventory();
    else if (currentSection === 'production-history') renderProductionHistory();
    else if (currentSection === 'monthly-reports') renderMonthlyReports();
    else if (currentSection === 'customer-reports') renderCustomerReports();
    else if (currentSection === 'settings') renderSettings();
  }

  function renderAll() {
    if (!isUnlocked) return;
    refreshHeaderAndSidebar();
    populateSelectors();
    renderDashboard();
    renderSalesHistory();
    renderCustomers();
    renderInventory();
    renderProductionHistory();
    renderMonthlyReports();
    renderCustomerReports();
    renderSettings();
  }

  // Sale Form Auto-Calculations
  function recalcSaleForm(source = 'packets') {
    const packets = Math.max(0, Math.round(Number(document.getElementById('sale-packets').value) || 0));
    const rate = Math.max(0, Number(document.getElementById('sale-rate').value) || 0);
    document.getElementById('sale-kg').value = `${DB.packetsToKg(packets)} KG`;

    if (source === 'packets' || source === 'rate' || !totalEditedManually) {
      const calcTotal = DB.roundMoney(packets * rate);
      document.getElementById('sale-total').value = calcTotal;
    }

    const total = Math.max(0, Number(document.getElementById('sale-total').value) || 0);
    const status = document.querySelector('input[name="payment_status"]:checked').value;
    const recEl = document.getElementById('sale-received');

    if (source === 'status' || status === 'paid' || status === 'unpaid') {
      if (status === 'paid') recEl.value = total;
      else if (status === 'unpaid') recEl.value = 0;
    }

    let received = Math.max(0, Number(recEl.value) || 0);
    if (received > total) {
      received = total;
      recEl.value = total;
    }

    if (source === 'received' && total > 0) {
      if (received === total) document.getElementById('ps-paid').checked = true;
      else if (received === 0) document.getElementById('ps-unpaid').checked = true;
      else document.getElementById('ps-partial').checked = true;
    }

    const balance = DB.roundMoney(Math.max(total - received, 0));
    document.getElementById('sale-balance').value = fmtRs(balance);
  }

  function resetSaleForm() {
    document.getElementById('sale-form').reset();
    document.getElementById('sale-edit-id').value = '';
    document.getElementById('sale-date').value = DB.getTodayISO();
    document.getElementById('sale-rate').value = DB.getSettings().defaultRatePerPacket;
    document.getElementById('pm-cash').checked = true;
    document.getElementById('ps-paid').checked = true;
    document.getElementById('sale-form-heading').textContent = 'Add New Sale (100g Ready to Cook Gravy)';
    document.getElementById('sale-submit-btn').textContent = 'Save Sale Record';
    document.getElementById('sale-cancel-edit').classList.add('hidden');
    totalEditedManually = false;
    recalcSaleForm('packets');
    saveUiStateNow();
  }

  function startEditSale(row) {
    document.getElementById('sale-edit-id').value = row.id;
    document.getElementById('sale-customer').value = row.customer_name;
    document.getElementById('sale-mobile').value = row.mobile || '';
    document.getElementById('sale-date').value = row.sale_date;
    document.getElementById('sale-packets').value = row.packets_sold;
    document.getElementById('sale-rate').value = row.rate_per_packet;
    document.getElementById('sale-total').value = row.total_amount;
    document.getElementById('sale-received').value = row.amount_received;
    document.getElementById('sale-notes').value = row.notes || '';
    document.querySelector(`input[name="payment_method"][value="${row.payment_method}"]`).checked = true;
    document.querySelector(`input[name="payment_status"][value="${row.payment_status}"]`).checked = true;
    totalEditedManually = true;
    recalcSaleForm('init');

    document.getElementById('sale-form-heading').textContent = 'Edit Sale Record';
    document.getElementById('sale-submit-btn').textContent = 'Update Sale Record';
    document.getElementById('sale-cancel-edit').classList.remove('hidden');
    navigateTo('add-sale');
  }

  function openPaymentModal(sale) {
    document.getElementById('pay-sale-id').value = sale.id;
    document.getElementById('pay-sale-info').textContent =
      `${sale.customer_name} • Total: ${fmtRs(sale.total_amount)} • Remaining: ${fmtRs(sale.remaining_balance)}`;
    document.getElementById('pay-amount').value = sale.remaining_balance;
    document.getElementById('pay-amount').max = sale.remaining_balance;
    document.getElementById('pay-method').value = sale.payment_method;
    document.getElementById('payment-modal').classList.remove('hidden');
  }

  function updateProdPreview(from = 'kg') {
    const kgInput = document.getElementById('prod-kg');
    const pktInput = document.getElementById('prod-packets');
    let pkts = 0;
    if (from === 'kg') {
      const kg = Number(kgInput.value) || 0;
      pkts = DB.kgToPackets(kg);
      pktInput.value = pkts > 0 ? pkts : '';
    } else {
      pkts = Math.round(Number(pktInput.value) || 0);
      kgInput.value = pkts > 0 ? DB.packetsToKg(pkts) : '';
    }
    const snap = DB.getStockSnapshot();
    const afterPkts = snap.available_packets + Math.max(0, pkts);
    document.getElementById('prod-preview-text').textContent =
      `${DB.packetsToKg(afterPkts)} KG (${afterPkts} Packets)`;
  }

  function bindEvents() {
    document.getElementById('open-sidebar-btn').addEventListener('click', () => {
      document.getElementById('sidebar').classList.add('open');
      document.getElementById('sidebar-backdrop').classList.remove('hidden');
    });
    document.getElementById('close-sidebar-btn').addEventListener('click', closeSidebar);
    document.getElementById('sidebar-backdrop').addEventListener('click', closeSidebar);

    document.querySelectorAll('.nav-link').forEach((btn) => {
      btn.addEventListener('click', () => navigateTo(btn.dataset.section));
    });
    document.querySelectorAll('[data-goto]').forEach((btn) => {
      btn.addEventListener('click', () => navigateTo(btn.dataset.goto));
    });

    document.getElementById('lang-toggle-btn').addEventListener('click', () => I18n.toggle());

    // Sale form bindings
    document.getElementById('sale-customer').addEventListener('input', (e) => {
      const val = e.target.value.trim().toLowerCase();
      const match = DB.getCustomers().find((c) => c.name.toLowerCase() === val);
      if (match && match.mobile && !document.getElementById('sale-mobile').value) {
        document.getElementById('sale-mobile').value = match.mobile;
      }
    });
    document.getElementById('sale-packets').addEventListener('input', () => recalcSaleForm('packets'));
    document.getElementById('sale-rate').addEventListener('input', () => recalcSaleForm('rate'));
    document.getElementById('sale-total').addEventListener('input', () => {
      totalEditedManually = true;
      recalcSaleForm('total');
    });
    document.getElementById('sale-received').addEventListener('input', () => recalcSaleForm('received'));
    document.querySelectorAll('input[name="payment_status"]').forEach((r) => {
      r.addEventListener('change', () => recalcSaleForm('status'));
    });

    document.getElementById('sale-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const editId = document.getElementById('sale-edit-id').value;
      const payload = {
        customer_name: document.getElementById('sale-customer').value.trim(),
        mobile: document.getElementById('sale-mobile').value.trim(),
        sale_date: document.getElementById('sale-date').value,
        packets_sold: Number(document.getElementById('sale-packets').value),
        rate_per_packet: Number(document.getElementById('sale-rate').value),
        total_amount: Number(document.getElementById('sale-total').value),
        payment_method: document.querySelector('input[name="payment_method"]:checked').value,
        payment_status: document.querySelector('input[name="payment_status"]:checked').value,
        amount_received: Number(document.getElementById('sale-received').value),
        notes: document.getElementById('sale-notes').value.trim()
      };
      try {
        if (editId) {
          DB.updateSale(editId, payload);
          showToast('Sale updated and stock recalculated!');
        } else {
          DB.addSale(payload);
          showToast('Sale saved and stock deducted!');
        }
        resetSaleForm();
        renderAll();
        navigateTo('sales-history');
      } catch (err) {
        showToast(err.message, true);
      }
    });
    document.getElementById('sale-cancel-edit').addEventListener('click', resetSaleForm);

    // Sales History filters
    ['sh-search', 'sh-status', 'sh-method', 'sh-sort'].forEach((id) => {
      document.getElementById(id).addEventListener('input', renderSalesHistory);
      document.getElementById(id).addEventListener('change', renderSalesHistory);
    });

    // Payment Modal
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById(btn.dataset.closeModal).classList.add('hidden');
      });
    });
    document.getElementById('payment-modal-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        DB.recordSalePayment(
          document.getElementById('pay-sale-id').value,
          Number(document.getElementById('pay-amount').value),
          document.getElementById('pay-method').value
        );
        document.getElementById('payment-modal').classList.add('hidden');
        showToast('Payment recorded!');
        renderAll();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Customer Form & Search
    document.getElementById('customer-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        DB.saveCustomerDetails({
          id: document.getElementById('cust-edit-id').value || null,
          name: document.getElementById('cust-name').value.trim(),
          mobile: document.getElementById('cust-mobile').value.trim(),
          address: document.getElementById('cust-address').value.trim()
        });
        document.getElementById('customer-form').reset();
        document.getElementById('cust-edit-id').value = '';
        document.getElementById('cust-form-title').textContent = 'Add / Edit Customer';
        document.getElementById('cust-cancel-btn').classList.add('hidden');
        showToast('Customer saved!');
        renderAll();
        saveUiStateNow();
      } catch (err) {
        showToast(err.message, true);
      }
    });
    document.getElementById('cust-cancel-btn').addEventListener('click', () => {
      document.getElementById('customer-form').reset();
      document.getElementById('cust-edit-id').value = '';
      document.getElementById('cust-form-title').textContent = 'Add / Edit Customer';
      document.getElementById('cust-cancel-btn').classList.add('hidden');
      saveUiStateNow();
    });
    document.getElementById('cust-search').addEventListener('input', renderCustomers);

    // Inventory Adjustment
    document.getElementById('adjustment-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        DB.addStockAdjustment({
          adjustment_date: document.getElementById('adj-date').value,
          adjustment_type: document.getElementById('adj-type').value,
          packets: Number(document.getElementById('adj-packets').value),
          reason: document.getElementById('adj-reason').value.trim()
        });
        document.getElementById('adjustment-form').reset();
        document.getElementById('adj-date').value = DB.getTodayISO();
        showToast('Stock adjustment recorded!');
        renderAll();
        saveUiStateNow();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Production Form
    document.getElementById('prod-kg').addEventListener('input', () => updateProdPreview('kg'));
    document.getElementById('prod-packets').addEventListener('input', () => updateProdPreview('packets'));
    document.querySelectorAll('[data-prod-kg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('prod-kg').value = btn.dataset.prodKg;
        updateProdPreview('kg');
        saveUiStateNow();
      });
    });
    document.getElementById('production-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        DB.addProduction({
          production_date: document.getElementById('prod-date').value,
          quantity_kg: Number(document.getElementById('prod-kg').value),
          packets_produced: Number(document.getElementById('prod-packets').value),
          notes: document.getElementById('prod-notes').value.trim()
        });
        document.getElementById('production-form').reset();
        document.getElementById('prod-date').value = DB.getTodayISO();
        updateProdPreview('kg');
        showToast('Production added to inventory!');
        renderAll();
        saveUiStateNow();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Monthly & Customer Reports filters
    ['mr-month', 'mr-year', 'mr-customer', 'mr-method', 'mr-status', 'mr-from', 'mr-to'].forEach((id) => {
      document.getElementById(id).addEventListener('change', renderMonthlyReports);
    });
    document.getElementById('mr-clear-dates').addEventListener('click', () => {
      document.getElementById('mr-from').value = '';
      document.getElementById('mr-to').value = '';
      renderMonthlyReports();
      saveUiStateNow();
    });
    document.getElementById('mr-export-xlsx').addEventListener('click', () => {
      Exporters.exportReportExcel('monthly', getMonthlyFilterParams(), DB);
    });
    document.getElementById('mr-export-pdf').addEventListener('click', () => {
      Exporters.exportReportPdf('monthly', getMonthlyFilterParams(), DB);
    });
    document.getElementById('mr-print-btn').addEventListener('click', () => window.print());

    ['cr-customer', 'cr-month', 'cr-year'].forEach((id) => {
      document.getElementById(id).addEventListener('change', renderCustomerReports);
    });
    document.getElementById('cr-export-xlsx').addEventListener('click', () => {
      Exporters.exportReportExcel('customer', getCustomerReportParams(), DB);
    });
    document.getElementById('cr-export-pdf').addEventListener('click', () => {
      Exporters.exportReportPdf('customer', getCustomerReportParams(), DB);
    });

    // 7-Report Export Hub
    document.querySelectorAll('[data-export-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.exportType;
        const fmt = btn.dataset.exportFmt;
        const params = {
          date: document.getElementById('exp-date').value || DB.getTodayISO(),
          month: document.getElementById('exp-month').value,
          year: document.getElementById('exp-year').value,
          customer: document.getElementById('exp-customer').value
        };
        if (fmt === 'xlsx') Exporters.exportReportExcel(type, params, DB);
        else Exporters.exportReportPdf(type, params, DB);
      });
    });

  const FILTER_FIELD_IDS = [
    'sh-search', 'sh-status', 'sh-method', 'sh-sort',
    'cust-search',
    'mr-month', 'mr-year', 'mr-customer', 'mr-method', 'mr-status', 'mr-from', 'mr-to',
    'cr-customer', 'cr-month', 'cr-year',
    'exp-date', 'exp-month', 'exp-year', 'exp-customer'
  ];

  function captureUiState() {
    const filters = {};
    FILTER_FIELD_IDS.forEach((id) => {
      const node = document.getElementById(id);
      if (node) filters[id] = node.value;
    });

    const pmChecked = document.querySelector('input[name="payment_method"]:checked');
    const psChecked = document.querySelector('input[name="payment_status"]:checked');

    return {
      updatedAt: Date.now(),
      currentSection,
      filters,
      drafts: {
        sale: {
          editId: document.getElementById('sale-edit-id').value,
          customer: document.getElementById('sale-customer').value,
          mobile: document.getElementById('sale-mobile').value,
          date: document.getElementById('sale-date').value,
          packets: document.getElementById('sale-packets').value,
          rate: document.getElementById('sale-rate').value,
          total: document.getElementById('sale-total').value,
          received: document.getElementById('sale-received').value,
          notes: document.getElementById('sale-notes').value,
          paymentMethod: pmChecked ? pmChecked.value : 'cash',
          paymentStatus: psChecked ? psChecked.value : 'paid',
          totalEditedManually
        },
        production: {
          date: document.getElementById('prod-date').value,
          kg: document.getElementById('prod-kg').value,
          packets: document.getElementById('prod-packets').value,
          notes: document.getElementById('prod-notes').value
        },
        adjustment: {
          date: document.getElementById('adj-date').value,
          type: document.getElementById('adj-type').value,
          packets: document.getElementById('adj-packets').value,
          reason: document.getElementById('adj-reason').value
        },
        customer: {
          editId: document.getElementById('cust-edit-id').value,
          name: document.getElementById('cust-name').value,
          mobile: document.getElementById('cust-mobile').value,
          address: document.getElementById('cust-address').value
        }
      }
    };
  }

  function saveUiStateNow() {
    if (!isUnlocked || isRestoringUi) return;
    cachedUiState = captureUiState();
    DB.saveUiState(cachedUiState);
  }

  function restoreUiState(ui) {
    if (!ui || typeof ui !== 'object') return;
    isRestoringUi = true;
    try {
      if (ui.filters && typeof ui.filters === 'object') {
        FILTER_FIELD_IDS.forEach((id) => {
          const val = ui.filters[id];
          const node = document.getElementById(id);
          if (!node || val === undefined || val === null) return;
          if (node.tagName === 'SELECT') {
            if ([...node.options].some((o) => o.value === String(val))) {
              node.value = String(val);
            }
          } else {
            node.value = String(val);
          }
        });
      }

      const d = ui.drafts || {};
      if (d.sale && typeof d.sale === 'object') {
        document.getElementById('sale-edit-id').value = d.sale.editId || '';
        document.getElementById('sale-customer').value = d.sale.customer || '';
        document.getElementById('sale-mobile').value = d.sale.mobile || '';
        if (d.sale.date) document.getElementById('sale-date').value = d.sale.date;
        document.getElementById('sale-packets').value = d.sale.packets ?? '';
        document.getElementById('sale-rate').value = d.sale.rate !== undefined && d.sale.rate !== ''
          ? d.sale.rate
          : DB.getSettings().defaultRatePerPacket;
        document.getElementById('sale-total').value = d.sale.total ?? '0';
        document.getElementById('sale-received').value = d.sale.received ?? '0';
        document.getElementById('sale-notes').value = d.sale.notes || '';

        const pmRadio = document.querySelector(`input[name="payment_method"][value="${d.sale.paymentMethod}"]`);
        if (pmRadio) pmRadio.checked = true;
        const psRadio = document.querySelector(`input[name="payment_status"][value="${d.sale.paymentStatus}"]`);
        if (psRadio) psRadio.checked = true;

        totalEditedManually = Boolean(d.sale.totalEditedManually);
        const pkts = Math.max(0, Math.round(Number(document.getElementById('sale-packets').value) || 0));
        const totalAmt = Math.max(0, Number(document.getElementById('sale-total').value) || 0);
        const recAmt = Math.max(0, Number(document.getElementById('sale-received').value) || 0);
        document.getElementById('sale-kg').value = `${DB.packetsToKg(pkts)} KG`;
        document.getElementById('sale-balance').value = fmtRs(DB.roundMoney(Math.max(totalAmt - recAmt, 0)));

        if (d.sale.editId) {
          document.getElementById('sale-form-heading').textContent = 'Edit Sale Record';
          document.getElementById('sale-submit-btn').textContent = 'Update Sale Record';
          document.getElementById('sale-cancel-edit').classList.remove('hidden');
        }
      }

      if (d.production && typeof d.production === 'object') {
        if (d.production.date) document.getElementById('prod-date').value = d.production.date;
        document.getElementById('prod-kg').value = d.production.kg ?? '';
        document.getElementById('prod-packets').value = d.production.packets ?? '';
        document.getElementById('prod-notes').value = d.production.notes || '';
        const snap = DB.getStockSnapshot();
        const pkts = Math.max(0, Math.round(Number(document.getElementById('prod-packets').value) || 0));
        const afterPkts = snap.available_packets + pkts;
        document.getElementById('prod-preview-text').textContent =
          `${DB.packetsToKg(afterPkts)} KG (${afterPkts} Packets)`;
      }

      if (d.adjustment && typeof d.adjustment === 'object') {
        if (d.adjustment.date) document.getElementById('adj-date').value = d.adjustment.date;
        if (d.adjustment.type) document.getElementById('adj-type').value = d.adjustment.type;
        document.getElementById('adj-packets').value = d.adjustment.packets ?? '';
        document.getElementById('adj-reason').value = d.adjustment.reason || '';
      }

      if (d.customer && typeof d.customer === 'object') {
        document.getElementById('cust-edit-id').value = d.customer.editId || '';
        document.getElementById('cust-name').value = d.customer.name || '';
        document.getElementById('cust-mobile').value = d.customer.mobile || '';
        document.getElementById('cust-address').value = d.customer.address || '';
        if (d.customer.editId) {
          document.getElementById('cust-form-title').textContent = 'Edit Customer Details';
          document.getElementById('cust-cancel-btn').classList.remove('hidden');
        }
      }
    } finally {
      isRestoringUi = false;
    }
  }

  // Settings
    document.getElementById('settings-defaults-form').addEventListener('submit', (e) => {
      e.preventDefault();
      DB.updateSettings({ defaultRatePerPacket: Number(document.getElementById('set-default-rate').value) });
      document.getElementById('sale-rate').value = DB.getSettings().defaultRatePerPacket;
      recalcSaleForm('rate');
      saveUiStateNow();
      showToast('Default selling price updated!');
    });

    document.getElementById('set-link-folder-btn').addEventListener('click', async () => {
      try {
        const res = await DB.linkDataFolder();
        refreshDataStoreUI();
        if (res.loadedFromFolder) {
          renderAll();
          showToast(`Linked "${res.folderName}/" and loaded existing records!`);
        } else {
          showToast(`Project folder "${res.folderName}/" linked!`);
        }
      } catch (err) {
        if (err?.name === 'AbortError') return;
        showToast(err.message || 'Could not link data/ folder.', true);
      }
    });

    document.getElementById('set-link-file-btn').addEventListener('click', async () => {
      try {
        const fileName = await DB.linkBackupFile();
        refreshDataStoreUI();
        showToast(`Auto-backup file linked: ${fileName}`);
      } catch (err) {
        if (err?.name === 'AbortError') return;
        showToast(err.message || 'Could not link backup file.', true);
      }
    });

    document.getElementById('set-backup-enc-btn').addEventListener('click', async () => {
      try {
        const encJson = await DB.exportEncryptedBackupJson();
        Exporters.exportJsonBackup(encJson, `encrypted-${fmtDate(DB.getTodayISO())}`);
        showToast('Encrypted backup downloaded!');
      } catch (err) {
        showToast(err.message || 'Could not export encrypted backup.', true);
      }
    });

    document.getElementById('set-backup-btn').addEventListener('click', () => {
      Exporters.exportJsonBackup(DB.exportBackupJson(), fmtDate(DB.getTodayISO()));
    });

    document.getElementById('set-restore-input').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        await DB.importBackupJson(await file.text());
        showToast('Backup restored and sorted successfully!');
        renderAll();
      } catch (err) {
        showToast(err.message, true);
      } finally {
        e.target.value = '';
      }
    });

    // Save in-progress form fields and filters automatically
    const appShellEl = document.getElementById('app-shell');
    appShellEl.addEventListener('input', () => saveUiStateNow());
    appShellEl.addEventListener('change', () => saveUiStateNow());

    window.addEventListener('beforeunload', () => {
      if (isUnlocked) saveUiStateNow();
      DB.flushPersist();
    });
    window.addEventListener('pagehide', () => {
      if (isUnlocked) saveUiStateNow();
      DB.flushPersist();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        if (isUnlocked) saveUiStateNow();
        DB.flushPersist();
      }
    });

    // Private Owner Lock
    const lockScreen = document.getElementById('owner-lock-view');
    const appShell = document.getElementById('app-shell');
    const unlockForm = document.getElementById('owner-unlock-form');
    const usernameInput = document.getElementById('owner-unlock-username');
    const passwordInput = document.getElementById('owner-unlock-password');
    const togglePasswordBtn = document.getElementById('toggle-password-btn');
    const unlockError = document.getElementById('owner-unlock-error');

    function resetPasswordVisibility() {
      passwordInput.type = 'password';
      togglePasswordBtn.textContent = '👁';
      togglePasswordBtn.setAttribute('aria-label', 'Show password');
    }

    async function lockWebsite() {
      if (isUnlocked) saveUiStateNow();
      await DB.flushPersist();
      DB.lockSession();
      isUnlocked = false;
      hasInitializedDashboard = false;
      [
        'sales-history-tbody',
        'customers-tbody',
        'inventory-ledger-tbody',
        'prod-history-tbody',
        'mr-tbody',
        'cr-tbody'
      ].forEach((id) => {
        const node = document.getElementById(id);
        if (node) node.replaceChildren();
      });
      appShell.classList.add('hidden');
      lockScreen.classList.remove('hidden');
      unlockForm.reset();
      unlockError.classList.add('hidden');
      unlockError.textContent = '';
      resetPasswordVisibility();
      usernameInput.focus();
    }

    function unlockWebsite() {
      isUnlocked = true;
      unlockError.classList.add('hidden');
      unlockError.textContent = '';
      unlockForm.reset();
      resetPasswordVisibility();
      lockScreen.classList.add('hidden');
      appShell.classList.remove('hidden');

      document.getElementById('sale-rate').value = DB.getSettings().defaultRatePerPacket;
      const today = DB.getTodayISO();
      populateSelectors();
      if (!hasInitializedDashboard) {
        document.getElementById('mr-month').value = today.slice(5, 7);
        document.getElementById('exp-month').value = today.slice(5, 7);
        if (cachedUiState) restoreUiState(cachedUiState);
        hasInitializedDashboard = true;
      }
      const targetSection = cachedUiState?.currentSection && SECTION_TITLES[cachedUiState.currentSection]
        ? cachedUiState.currentSection
        : currentSection;
      renderAll();
      navigateTo(targetSection);
      if (!cachedUiState?.drafts?.production?.packets && !cachedUiState?.drafts?.production?.kg) {
        updateProdPreview('kg');
      }
      if (!cachedUiState?.drafts?.sale?.packets && !cachedUiState?.drafts?.sale?.total) {
        recalcSaleForm('packets');
      }
      DB.syncLinkedFileNow();
      DB.syncDataFolderNow().then((r) => {
        if (r?.loaded) renderAll();
        refreshDataStoreUI();
      });
    }

    function showUnlockError(msg) {
      unlockError.textContent = msg;
      unlockError.classList.remove('hidden');
    }

    togglePasswordBtn.addEventListener('click', () => {
      const showing = passwordInput.type === 'text';
      passwordInput.type = showing ? 'password' : 'text';
      togglePasswordBtn.textContent = showing ? '👁' : '🙈';
      togglePasswordBtn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
      passwordInput.focus();
    });

    [usernameInput, passwordInput].forEach((input) => {
      input.addEventListener('input', () => {
        if (!unlockError.classList.contains('hidden')) {
          unlockError.classList.add('hidden');
          unlockError.textContent = '';
        }
      });
    });

    document.getElementById('lock-now-btn').addEventListener('click', lockWebsite);
    document.getElementById('settings-lock-now-btn').addEventListener('click', lockWebsite);

    document.getElementById('sidebar-sync-btn').addEventListener('click', linkOrSyncDataFolder);
    document.getElementById('topbar-folder-btn').addEventListener('click', linkOrSyncDataFolder);
    document.getElementById('folder-link-btn').addEventListener('click', async () => {
      try {
        const res = await DB.linkDataFolder();
        refreshDataStoreUI();
        if (res.loadedFromFolder) renderAll();
        showToast(`Project folder "${res.folderName}/" linked!`);
      } catch (err) {
        if (err?.name === 'AbortError') return;
        showToast(err.message || 'Could not link data/ folder.', true);
      }
    });
    document.getElementById('folder-sync-btn').addEventListener('click', linkOrSyncDataFolder);
    document.getElementById('folder-mode-select').addEventListener('change', async (e) => {
      const mode = await DB.setFolderMode(e.target.value);
      refreshDataStoreUI();
      showToast(
        mode === 'plain'
          ? 'Folder format set to Plain Sorted JSON.'
          : 'Folder format set to AES-256-GCM Encrypted (Private).'
      );
    });

    DB.onStorageStatusChange(() => {
      if (isUnlocked) refreshDataStoreUI();
    });

    unlockForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = usernameInput.value.trim();
      const password = passwordInput.value;

      const [userHash, passHash] = await Promise.all([
        DB.sha256(`nakshatra-user:${username}`),
        DB.sha256(`nakshatra-pass:${password}`)
      ]);

      if (userHash === OWNER_USERNAME_HASH && passHash === OWNER_PASSWORD_HASH) {
        await DB.unlockSession(password);
        unlockWebsite();
        showToast('Welcome! Private portal unlocked.');
      } else {
        showUnlockError('Invalid username or password. Please try again.');
        passwordInput.value = '';
        passwordInput.focus();
      }
    });
  }

  async function init() {
    await DB.init();
    cachedUiState = await DB.loadUiState();
    I18n.apply();
    bindEvents();

    const today = DB.getTodayISO();
    document.getElementById('sale-date').value = today;
    document.getElementById('prod-date').value = today;
    document.getElementById('adj-date').value = today;
    document.getElementById('exp-date').value = today;

    // Always start locked on the Private Owner Login window
    isUnlocked = false;
    document.getElementById('app-shell').classList.add('hidden');
    document.getElementById('owner-lock-view').classList.remove('hidden');
    document.getElementById('owner-unlock-username').focus();

    if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
