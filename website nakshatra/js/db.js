(() => {
  const STORAGE_KEY = 'nakshatra_masale_v2';
  const UI_STATE_KEY = 'nakshatra_ui_state_v1';
  const FOLDER_MODE_KEY = 'nakshatra_folder_mode_v1';
  const IDB_NAME = 'NakshatraMasaleDB';
  const IDB_STORE = 'vault';
  const IDB_RECORD_KEY = 'business_data';
  const IDB_UI_KEY = 'ui_state';
  const IDB_FILE_HANDLE_KEY = 'backup_file_handle';
  const IDB_DIR_HANDLE_KEY = 'data_folder_handle';
  const CACHE_STORE_NAME = 'nakshatra-datastore-v1';
  const CACHE_DATA_URL = '/__nakshatra_datastore_v2.json';

  const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
  const PACKETS_PER_KG = 10;
  const PBKDF2_ITERATIONS = 120000;

  let state = null;
  let sessionPassword = '';
  let isPersistentStorage = false;
  let linkedFileHandle = null;
  let linkedFileName = '';
  let linkedDirHandle = null;
  let linkedDirName = '';
  let folderWritePending = false;
  let folderWriteChain = Promise.resolve();
  let lastFolderSyncAt = '';
  let lastFolderError = '';
  let recentSubmissionKey = '';
  let recentSubmissionTime = 0;
  const storageListeners = new Set();

  function notifyStorageListeners() {
    const snap = getDataStoreStatus();
    storageListeners.forEach((cb) => {
      try {
        cb(snap);
      } catch {
        // Ignore listener errors
      }
    });
  }

  function getFolderMode() {
    try {
      const m = localStorage.getItem(FOLDER_MODE_KEY);
      return m === 'plain' ? 'plain' : 'encrypted';
    } catch {
      return 'encrypted';
    }
  }

  async function setFolderMode(mode) {
    const nextMode = mode === 'plain' ? 'plain' : 'encrypted';
    try {
      localStorage.setItem(FOLDER_MODE_KEY, nextMode);
    } catch {
      // Ignore storage error
    }
    await persistAsync(false);
    notifyStorageListeners();
    return nextMode;
  }

  function defaultData() {
    return {
      schemaVersion: 2,
      revision: 0,
      lastSavedAt: '',
      settings: {
        defaultRatePerPacket: window.NakshatraConfig?.defaultPacketPrice || 50,
        ownerLockEnabled: false,
        ownerPinHash: ''
      },
      nextIds: {
        customer: 1,
        production: 1,
        sale: 1,
        adjustment: 1
      },
      products: [
        {
          id: 1,
          name_en: 'Ready to Cook Gravy',
          name_mr: 'तयार ओला मसाला',
          packet_size_grams: 100,
          is_active: true
        }
      ],
      customers: [],
      productions: [],
      sales: [],
      adjustments: []
    };
  }

  function cleanText(val, maxLen = 200) {
    if (typeof val !== 'string') return '';
    return val.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
  }

  function isValidIsoDate(str) {
    if (typeof str !== 'string' || !DATE_REGEX.test(str)) return false;
    const [y, m, d] = str.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function formatDateDDMMYYYY(isoDate) {
    if (!isValidIsoDate(isoDate)) return isoDate || '-';
    const [y, m, d] = isoDate.split('-');
    return `${d}-${m}-${y}`;
  }

  function getTodayISO() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  }

  function roundKg(val) {
    return Math.round((Number(val) || 0) * 1000) / 1000;
  }

  function roundMoney(val) {
    return Math.round((Number(val) || 0) * 100) / 100;
  }

  function packetsToKg(packets) {
    return roundKg((Number(packets) || 0) / PACKETS_PER_KG);
  }

  function kgToPackets(kg) {
    return Math.round((Number(kg) || 0) * PACKETS_PER_KG);
  }

  function sortStateArrays(target) {
    if (!target || typeof target !== 'object') return target;
    target.customers.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id - b.id);
    target.productions.sort((a, b) => (a.production_date === b.production_date ? b.id - a.id : (a.production_date < b.production_date ? 1 : -1)));
    target.sales.sort((a, b) => (a.sale_date === b.sale_date ? b.id - a.id : (a.sale_date < b.sale_date ? 1 : -1)));
    target.adjustments.sort((a, b) => (a.adjustment_date === b.adjustment_date ? b.id - a.id : (a.adjustment_date < b.adjustment_date ? 1 : -1)));
    return target;
  }

  function sanitizeData(raw) {
    const base = defaultData();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

    base.revision = Math.max(0, Math.floor(Number(raw.revision) || 0));
    base.lastSavedAt = cleanText(raw.lastSavedAt || '', 40);

    if (raw.settings && typeof raw.settings === 'object') {
      const rate = Number(raw.settings.defaultRatePerPacket);
      if (Number.isFinite(rate) && rate >= 0) {
        base.settings.defaultRatePerPacket = roundMoney(rate);
      }
      base.settings.ownerLockEnabled = Boolean(raw.settings.ownerLockEnabled);
      base.settings.ownerPinHash = cleanText(raw.settings.ownerPinHash || '', 128);
    }

    if (Array.isArray(raw.customers)) {
      for (const c of raw.customers) {
        if (!c || typeof c !== 'object') continue;
        const id = Number(c.id);
        const name = cleanText(c.name, 120);
        if (!Number.isInteger(id) || id <= 0 || !name) continue;
        base.customers.push({
          id,
          name,
          mobile: cleanText(c.mobile || '', 20),
          address: cleanText(c.address || '', 240),
          first_purchase_date: isValidIsoDate(c.first_purchase_date) ? c.first_purchase_date : '',
          created_at: cleanText(c.created_at || '', 40)
        });
      }
    }

    if (Array.isArray(raw.productions)) {
      for (const p of raw.productions) {
        if (!p || typeof p !== 'object') continue;
        const id = Number(p.id);
        const dt = cleanText(p.production_date, 10);
        const packets = Math.round(Number(p.packets_produced));
        const kg = roundKg(p.quantity_kg);
        if (!Number.isInteger(id) || id <= 0 || !isValidIsoDate(dt) || !Number.isFinite(packets) || packets <= 0) continue;
        base.productions.push({
          id,
          product_id: 1,
          production_date: dt,
          quantity_kg: kg > 0 ? kg : packetsToKg(packets),
          packets_produced: packets,
          notes: cleanText(p.notes || '', 300),
          created_at: cleanText(p.created_at || '', 40)
        });
      }
    }

    if (Array.isArray(raw.sales)) {
      for (const s of raw.sales) {
        if (!s || typeof s !== 'object') continue;
        const id = Number(s.id);
        const name = cleanText(s.customer_name, 120);
        const dt = cleanText(s.sale_date, 10);
        const packets = Math.round(Number(s.packets_sold));
        const rate = roundMoney(s.rate_per_packet);
        const total = roundMoney(s.total_amount);
        const received = roundMoney(s.amount_received);
        const method = cleanText(s.payment_method, 10).toLowerCase();
        const status = cleanText(s.payment_status, 10).toLowerCase();
        if (
          !Number.isInteger(id) || id <= 0 || !name || !isValidIsoDate(dt) ||
          !Number.isFinite(packets) || packets <= 0 ||
          !['cash', 'online'].includes(method) ||
          !['paid', 'partial', 'unpaid'].includes(status)
        ) {
          continue;
        }
        base.sales.push({
          id,
          product_id: 1,
          customer_id: Number.isInteger(Number(s.customer_id)) ? Number(s.customer_id) : null,
          customer_name: name,
          mobile: cleanText(s.mobile || '', 20),
          sale_date: dt,
          packets_sold: packets,
          quantity_kg: packetsToKg(packets),
          rate_per_packet: rate >= 0 ? rate : 0,
          total_amount: total >= 0 ? total : 0,
          payment_method: method,
          payment_status: status,
          amount_received: Math.min(Math.max(received, 0), total >= 0 ? total : 0),
          remaining_balance: roundMoney(Math.max((total >= 0 ? total : 0) - Math.min(Math.max(received, 0), total >= 0 ? total : 0), 0)),
          notes: cleanText(s.notes || '', 300),
          created_at: cleanText(s.created_at || '', 40),
          updated_at: cleanText(s.updated_at || '', 40)
        });
      }
    }

    if (Array.isArray(raw.adjustments)) {
      for (const a of raw.adjustments) {
        if (!a || typeof a !== 'object') continue;
        const id = Number(a.id);
        const dt = cleanText(a.adjustment_date, 10);
        const type = cleanText(a.adjustment_type, 24);
        const delta = Math.round(Number(a.packets_delta));
        if (!Number.isInteger(id) || id <= 0 || !isValidIsoDate(dt) || !Number.isFinite(delta) || delta === 0) continue;
        base.adjustments.push({
          id,
          product_id: 1,
          adjustment_date: dt,
          adjustment_type: ['damaged', 'expired', 'correction_add', 'correction_sub'].includes(type) ? type : 'damaged',
          packets_delta: delta,
          quantity_kg_delta: packetsToKg(delta),
          reason: cleanText(a.reason || '', 300),
          created_at: cleanText(a.created_at || '', 40)
        });
      }
    }

    base.nextIds.customer = Math.max(Number(raw.nextIds?.customer) || 1, base.customers.reduce((m, c) => Math.max(m, c.id), 0) + 1);
    base.nextIds.production = Math.max(Number(raw.nextIds?.production) || 1, base.productions.reduce((m, p) => Math.max(m, p.id), 0) + 1);
    base.nextIds.sale = Math.max(Number(raw.nextIds?.sale) || 1, base.sales.reduce((m, s) => Math.max(m, s.id), 0) + 1);
    base.nextIds.adjustment = Math.max(Number(raw.nextIds?.adjustment) || 1, base.adjustments.reduce((m, a) => Math.max(m, a.id), 0) + 1);

    return sortStateArrays(base);
  }

  function countRecords(dataObj) {
    if (!dataObj || typeof dataObj !== 'object') return 0;
    return (
      (Array.isArray(dataObj.sales) ? dataObj.sales.length : 0) +
      (Array.isArray(dataObj.productions) ? dataObj.productions.length : 0) +
      (Array.isArray(dataObj.customers) ? dataObj.customers.length : 0) +
      (Array.isArray(dataObj.adjustments) ? dataObj.adjustments.length : 0)
    );
  }

  function pickBestSnapshot(candidates) {
    const valid = candidates
      .filter((c) => c && typeof c === 'object' && !Array.isArray(c))
      .map((raw) => sanitizeData(raw));
    if (!valid.length) return null;

    valid.sort((a, b) => {
      const countDiff = countRecords(b) - countRecords(a);
      if (countDiff !== 0) return countDiff;
      const timeA = a.lastSavedAt ? Date.parse(a.lastSavedAt) || 0 : 0;
      const timeB = b.lastSavedAt ? Date.parse(b.lastSavedAt) || 0 : 0;
      return timeB - timeA;
    });
    return valid[0];
  }

  function openIdb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('No IndexedDB'));
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPutKey(key, value) {
    try {
      const db = await openIdb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Fallback handled by localStorage
    }
  }

  async function idbGetKey(key) {
    try {
      const db = await openIdb();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  async function saveToCacheStore(jsonStr) {
    if (typeof caches === 'undefined' || !window.location.protocol.startsWith('http')) return;
    try {
      const cache = await caches.open(CACHE_STORE_NAME);
      await cache.put(
        CACHE_DATA_URL,
        new Response(jsonStr, { headers: { 'Content-Type': 'application/json' } })
      );
    } catch {
      // Ignore if Cache API unavailable
    }
  }

  async function loadFromCacheStore() {
    if (typeof caches === 'undefined' || !window.location.protocol.startsWith('http')) return null;
    try {
      const cache = await caches.open(CACHE_STORE_NAME);
      const res = await cache.match(CACHE_DATA_URL);
      if (!res) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async function syncToLinkedFile(jsonStr) {
    if (!linkedFileHandle) return false;
    try {
      const perm = await linkedFileHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') return false;
      const writable = await linkedFileHandle.createWritable();
      await writable.write(jsonStr);
      await writable.close();
      return true;
    } catch {
      return false;
    }
  }

  function bytesToBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(String(b64).replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  function isEncryptedEnvelope(obj) {
    return Boolean(
      obj &&
      typeof obj === 'object' &&
      obj.encrypted === true &&
      obj.alg === 'AES-256-GCM' &&
      typeof obj.salt === 'string' &&
      typeof obj.iv === 'string' &&
      typeof obj.ciphertext === 'string'
    );
  }

  async function deriveAesKey(password, saltBytes, iterations = PBKDF2_ITERATIONS) {
    const enc = new TextEncoder();
    const keyMat = await window.crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    return window.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations,
        hash: 'SHA-256'
      },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptDataEnvelope(plainObj, password) {
    if (!window.crypto?.subtle || !password) return plainObj;
    const salt = window.crypto.getRandomValues(new Uint8Array(16));
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(password, salt, PBKDF2_ITERATIONS);
    const plaintext = new TextEncoder().encode(JSON.stringify(plainObj));
    const cipherBuf = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      plaintext
    );
    return {
      encrypted: true,
      version: 1,
      alg: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA256',
      iterations: PBKDF2_ITERATIONS,
      updatedAt: plainObj.lastSavedAt || '',
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuf))
    };
  }

  async function decryptDataEnvelope(envelope, password) {
    if (!isEncryptedEnvelope(envelope)) return envelope;
    if (!window.crypto?.subtle) {
      throw new Error('Web Crypto API is unavailable in this browser context to decrypt private data.');
    }
    if (!password) {
      throw new Error('Owner password is required to decrypt private data.');
    }
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const cipherBytes = base64ToBytes(envelope.ciphertext);
    const key = await deriveAesKey(password, salt, Number(envelope.iterations) || PBKDF2_ITERATIONS);
    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      cipherBytes
    );
    const parsed = JSON.parse(new TextDecoder().decode(plainBuf));
    return parsed?.data ? parsed.data : parsed;
  }

  async function decodeCandidate(raw, password) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    try {
      if (isEncryptedEnvelope(raw)) {
        return await decryptDataEnvelope(raw, password);
      }
      if (raw.data && typeof raw.data === 'object') {
        if (isEncryptedEnvelope(raw.data)) {
          return await decryptDataEnvelope(raw.data, password);
        }
        return raw.data;
      }
      return raw;
    } catch {
      return null;
    }
  }

  async function writeFileToDir(dirHandle, fileName, textContent) {
    const fh = await dirHandle.getFileHandle(fileName, { create: true });
    const writable = await fh.createWritable();
    await writable.write(textContent);
    await writable.close();
  }

  async function readFileFromDir(dirHandle, fileName) {
    try {
      const fh = await dirHandle.getFileHandle(fileName, { create: false });
      const file = await fh.getFile();
      const text = await file.text();
      return text ? JSON.parse(text) : null;
    } catch {
      return null;
    }
  }

  async function syncToDataFolder(storedPayload, plainSnapshot) {
    if (!linkedDirHandle) return false;
    try {
      const perm = await linkedDirHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') return false;

      const mode = getFolderMode();
      if (mode === 'plain') {
        await writeFileToDir(linkedDirHandle, 'business-data.json', JSON.stringify(plainSnapshot, null, 2) + '\n');
        await writeFileToDir(linkedDirHandle, 'sales-sorted.json', JSON.stringify(plainSnapshot.sales, null, 2) + '\n');
        await writeFileToDir(linkedDirHandle, 'productions-sorted.json', JSON.stringify(plainSnapshot.productions, null, 2) + '\n');
        await writeFileToDir(linkedDirHandle, 'customers-sorted.json', JSON.stringify(getCustomers(), null, 2) + '\n');
        await writeFileToDir(
          linkedDirHandle,
          'inventory-sorted.json',
          JSON.stringify({ snapshot: getStockSnapshot(), ledger: getInventoryLedger() }, null, 2) + '\n'
        );
      } else {
        await writeFileToDir(linkedDirHandle, 'business-data.json', JSON.stringify(storedPayload, null, 2) + '\n');
      }

      lastFolderSyncAt = new Date().toISOString();
      lastFolderError = '';
      notifyStorageListeners();
      return true;
    } catch (err) {
      lastFolderError = err.message || 'Could not write to data/ folder.';
      notifyStorageListeners();
      return false;
    }
  }

  async function persistAsync(touchTimestamp = true) {
    if (!state) return;
    sortStateArrays(state);
    if (touchTimestamp) {
      state.revision = (Number(state.revision) || 0) + 1;
      state.lastSavedAt = new Date().toISOString();
    }

    const plainSnapshot = sanitizeData(state);
    let storedPayload = plainSnapshot;
    if (getFolderMode() === 'encrypted' && sessionPassword && window.crypto?.subtle) {
      try {
        storedPayload = await encryptDataEnvelope(plainSnapshot, sessionPassword);
      } catch {
        storedPayload = plainSnapshot;
      }
    }

    const serialized = JSON.stringify(storedPayload);
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      // Ignore quota errors if IndexedDB handles it
    }
    await idbPutKey(IDB_RECORD_KEY, storedPayload);
    await saveToCacheStore(serialized);

    const fileJson = getFolderMode() === 'encrypted' && isEncryptedEnvelope(storedPayload)
      ? JSON.stringify(storedPayload, null, 2)
      : JSON.stringify({
          exported_at: plainSnapshot.lastSavedAt || new Date().toISOString(),
          brand: window.NakshatraConfig?.brandName || 'Nakshatra Masale',
          data: plainSnapshot
        }, null, 2);

    syncToLinkedFile(fileJson);
    folderWriteChain = folderWriteChain.then(() => syncToDataFolder(storedPayload, plainSnapshot));
    await folderWriteChain;
    notifyStorageListeners();
  }

  function persist(touchTimestamp = true) {
    if (!state) return;
    sortStateArrays(state);
    if (touchTimestamp) {
      state.revision = (Number(state.revision) || 0) + 1;
      state.lastSavedAt = new Date().toISOString();
    }
    folderWritePending = true;
    persistAsync(false).finally(() => {
      folderWritePending = false;
    });
  }

  async function requestPersistentStorage() {
    try {
      if (navigator.storage?.persisted) {
        isPersistentStorage = await navigator.storage.persisted();
      }
      if (!isPersistentStorage && navigator.storage?.persist) {
        isPersistentStorage = await navigator.storage.persist();
      }
    } catch {
      isPersistentStorage = false;
    }
    return isPersistentStorage;
  }

  async function init() {
    await requestPersistentStorage();
    const [savedFileHandle, savedDirHandle] = await Promise.all([
      idbGetKey(IDB_FILE_HANDLE_KEY),
      idbGetKey(IDB_DIR_HANDLE_KEY)
    ]);

    if (savedFileHandle && typeof savedFileHandle === 'object' && savedFileHandle.name) {
      linkedFileHandle = savedFileHandle;
      linkedFileName = savedFileHandle.name;
    }
    if (savedDirHandle && typeof savedDirHandle === 'object' && savedDirHandle.name) {
      linkedDirHandle = savedDirHandle;
      linkedDirName = savedDirHandle.name;
    }
    return true;
  }

  async function unlockSession(password) {
    sessionPassword = String(password || '');

    let lsRaw = null;
    try {
      const ls = localStorage.getItem(STORAGE_KEY);
      if (ls) lsRaw = JSON.parse(ls);
    } catch {
      lsRaw = null;
    }

    let folderRaw = null;
    if (linkedDirHandle) {
      try {
        const perm = await linkedDirHandle.queryPermission({ mode: 'readwrite' });
        if (perm === 'granted') {
          folderRaw = await readFileFromDir(linkedDirHandle, 'business-data.json');
        }
      } catch {
        folderRaw = null;
      }
    }

    let staticFolderRaw = null;
    if (window.location.protocol.startsWith('http')) {
      try {
        const res = await fetch('./data/business-data.json', { cache: 'no-store' });
        if (res.ok) staticFolderRaw = await res.json();
      } catch {
        staticFolderRaw = null;
      }
    }

    const [idbRaw, cacheRaw] = await Promise.all([
      idbGetKey(IDB_RECORD_KEY),
      loadFromCacheStore()
    ]);

    const decodedCandidates = await Promise.all([
      decodeCandidate(lsRaw, sessionPassword),
      decodeCandidate(idbRaw, sessionPassword),
      decodeCandidate(cacheRaw, sessionPassword),
      decodeCandidate(folderRaw, sessionPassword),
      decodeCandidate(staticFolderRaw, sessionPassword)
    ]);

    const best = pickBestSnapshot(decodedCandidates);
    state = best || defaultData();

    await persistAsync(false);
    return state;
  }

  function lockSession() {
    sessionPassword = '';
    state = null;
  }

  function saveUiState(uiObj) {
    if (!uiObj || typeof uiObj !== 'object') return;
    try {
      localStorage.setItem(UI_STATE_KEY, JSON.stringify(uiObj));
    } catch {
      // Ignore quota errors
    }
    idbPutKey(IDB_UI_KEY, uiObj);
  }

  async function loadUiState() {
    let lsUi = null;
    try {
      const raw = localStorage.getItem(UI_STATE_KEY);
      if (raw) lsUi = JSON.parse(raw);
    } catch {
      lsUi = null;
    }
    const idbUi = await idbGetKey(IDB_UI_KEY);
    if (lsUi && idbUi) {
      return (Number(idbUi.updatedAt) || 0) > (Number(lsUi.updatedAt) || 0) ? idbUi : lsUi;
    }
    return lsUi || idbUi || null;
  }

  async function linkDataFolder() {
    if (typeof window.showDirectoryPicker !== 'function') {
      throw new Error('Folder linking requires Chrome/Edge on localhost or HTTPS. Use Link Auto-Backup File or Download Backup instead.');
    }
    const dirHandle = await window.showDirectoryPicker({
      id: 'nakshatra-data-folder',
      mode: 'readwrite'
    });
    linkedDirHandle = dirHandle;
    linkedDirName = dirHandle.name || 'data';
    await idbPutKey(IDB_DIR_HANDLE_KEY, dirHandle);

    const existingRaw = await readFileFromDir(dirHandle, 'business-data.json');
    let loadedFromFolder = false;
    if (existingRaw) {
      const decoded = await decodeCandidate(existingRaw, sessionPassword);
      if (decoded) {
        const folderSnap = sanitizeData(decoded);
        if (countRecords(folderSnap) > countRecords(state) || (countRecords(folderSnap) > 0 && isRemoteNewer(folderSnap, state))) {
          state = folderSnap;
          loadedFromFolder = true;
        }
      }
    }

    await persistAsync(false);
    notifyStorageListeners();
    return { folderName: linkedDirName, loadedFromFolder };
  }

  async function syncDataFolderNow() {
    if (!linkedDirHandle) return { ok: false, loaded: false, saved: false };
    try {
      let perm = await linkedDirHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted' && linkedDirHandle.requestPermission) {
        perm = await linkedDirHandle.requestPermission({ mode: 'readwrite' });
      }
      if (perm !== 'granted') return { ok: false, loaded: false, saved: false };

      let loaded = false;
      const existingRaw = await readFileFromDir(linkedDirHandle, 'business-data.json');
      if (existingRaw) {
        const decoded = await decodeCandidate(existingRaw, sessionPassword);
        if (decoded) {
          const folderSnap = sanitizeData(decoded);
          if (countRecords(folderSnap) > countRecords(state) || isRemoteNewer(folderSnap, state)) {
            state = folderSnap;
            loaded = true;
          }
        }
      }

      await persistAsync(false);
      return { ok: true, loaded, saved: true };
    } catch (err) {
      lastFolderError = err.message || 'Folder sync failed.';
      notifyStorageListeners();
      return { ok: false, loaded: false, saved: false, error: lastFolderError };
    }
  }

  function isRemoteNewer(remoteData, localData) {
    const rRev = Number(remoteData?.revision) || 0;
    const lRev = Number(localData?.revision) || 0;
    if (rRev !== lRev) return rRev > lRev;
    const rTime = remoteData?.lastSavedAt ? Date.parse(remoteData.lastSavedAt) || 0 : 0;
    const lTime = localData?.lastSavedAt ? Date.parse(localData.lastSavedAt) || 0 : 0;
    return rTime > lTime;
  }

  async function linkBackupFile() {
    if (typeof window.showSaveFilePicker !== 'function') {
      throw new Error('Direct file linking is not supported in this browser. Use Download Backup (JSON) instead.');
    }
    const handle = await window.showSaveFilePicker({
      suggestedName: 'business-data.json',
      types: [
        {
          description: 'JSON Data Store Backup',
          accept: { 'application/json': ['.json'] }
        }
      ]
    });
    linkedFileHandle = handle;
    linkedFileName = handle.name || 'business-data.json';
    await idbPutKey(IDB_FILE_HANDLE_KEY, handle);
    await persistAsync(false);
    return linkedFileName;
  }

  async function syncLinkedFileNow() {
    if (!linkedFileHandle || !state) return false;
    try {
      let perm = await linkedFileHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted' && linkedFileHandle.requestPermission) {
        perm = await linkedFileHandle.requestPermission({ mode: 'readwrite' });
      }
      if (perm !== 'granted') return false;
      await persistAsync(false);
      return true;
    } catch {
      return false;
    }
  }

  function getDataStoreStatus() {
    const s = state || defaultData();
    return {
      isPersistent: isPersistentStorage,
      lastSavedAt: s.lastSavedAt || '',
      linkedFileName,
      linkedDirName,
      lastFolderSyncAt,
      lastFolderError,
      folderPending: folderWritePending,
      folderMode: getFolderMode(),
      encryptionSupported: Boolean(window.crypto?.subtle),
      supportsFolderLink: typeof window.showDirectoryPicker === 'function',
      supportsFileLink: typeof window.showSaveFilePicker === 'function',
      counts: {
        sales: s.sales.length,
        productions: s.productions.length,
        customers: s.customers.length,
        adjustments: s.adjustments.length,
        total: s.sales.length + s.productions.length + s.customers.length + s.adjustments.length
      }
    };
  }

  function onStorageStatusChange(cb) {
    if (typeof cb !== 'function') return () => {};
    storageListeners.add(cb);
    return () => storageListeners.delete(cb);
  }

  function getStockSnapshot(upToIsoDate = null) {
    let producedPackets = 0;
    let soldPackets = 0;
    let adjustedPackets = 0;

    for (const p of state.productions) {
      if (upToIsoDate && p.production_date > upToIsoDate) continue;
      producedPackets += p.packets_produced;
    }
    for (const s of state.sales) {
      if (upToIsoDate && s.sale_date > upToIsoDate) continue;
      soldPackets += s.packets_sold;
    }
    for (const a of state.adjustments) {
      if (upToIsoDate && a.adjustment_date > upToIsoDate) continue;
      adjustedPackets += a.packets_delta;
    }

    const availablePackets = producedPackets - soldPackets + adjustedPackets;
    return {
      total_produced_packets: producedPackets,
      total_produced_kg: packetsToKg(producedPackets),
      total_sold_packets: soldPackets,
      total_sold_kg: packetsToKg(soldPackets),
      total_adjusted_packets: adjustedPackets,
      total_adjusted_kg: packetsToKg(adjustedPackets),
      available_packets: availablePackets,
      available_kg: packetsToKg(availablePackets)
    };
  }

  function getDashboardMetrics() {
    const today = getTodayISO();
    const currentMonth = today.slice(0, 7);
    const stock = getStockSnapshot();

    let todayProdPackets = 0;
    for (const p of state.productions) {
      if (p.production_date === today) todayProdPackets += p.packets_produced;
    }

    let todaySalesPackets = 0;
    let todaySalesAmount = 0;
    let totalPaidAmount = 0;
    let totalUnpaidAmount = 0;

    let monthSalesPackets = 0;
    let monthSalesAmount = 0;
    let monthReceivedAmount = 0;
    let monthUnpaidAmount = 0;
    let cashTotal = 0;
    let onlineTotal = 0;

    for (const s of state.sales) {
      totalPaidAmount += s.amount_received;
      totalUnpaidAmount += s.remaining_balance;
      if (s.payment_method === 'cash') cashTotal += s.amount_received;
      else onlineTotal += s.amount_received;

      if (s.sale_date === today) {
        todaySalesPackets += s.packets_sold;
        todaySalesAmount += s.total_amount;
      }
      if (s.sale_date.startsWith(currentMonth)) {
        monthSalesPackets += s.packets_sold;
        monthSalesAmount += s.total_amount;
        monthReceivedAmount += s.amount_received;
        monthUnpaidAmount += s.remaining_balance;
      }
    }

    const customersList = getCustomers();

    return {
      today,
      currentMonth,
      available_kg: stock.available_kg,
      available_packets: stock.available_packets,
      today_production_kg: packetsToKg(todayProdPackets),
      today_production_packets: todayProdPackets,
      today_sales_packets: todaySalesPackets,
      today_sales_kg: packetsToKg(todaySalesPackets),
      today_sales_amount: roundMoney(todaySalesAmount),
      total_paid_amount: roundMoney(totalPaidAmount),
      total_unpaid_amount: roundMoney(totalUnpaidAmount),
      total_customers: customersList.length,
      cash_received_total: roundMoney(cashTotal),
      online_received_total: roundMoney(onlineTotal),
      monthly_summary: {
        packets: monthSalesPackets,
        kg: packetsToKg(monthSalesPackets),
        amount: roundMoney(monthSalesAmount),
        received: roundMoney(monthReceivedAmount),
        unpaid: roundMoney(monthUnpaidAmount)
      }
    };
  }

  function ensureCustomerRecord(name, mobile = '', address = '', purchaseDate = '') {
    const cleanName = cleanText(name, 120);
    const cleanMobile = cleanText(mobile, 20);
    const cleanAddr = cleanText(address, 240);
    let existing = state.customers.find((c) => c.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) {
      if (cleanMobile && !existing.mobile) existing.mobile = cleanMobile;
      if (cleanAddr && !existing.address) existing.address = cleanAddr;
      if (purchaseDate && (!existing.first_purchase_date || purchaseDate < existing.first_purchase_date)) {
        existing.first_purchase_date = purchaseDate;
      }
      return existing;
    }
    const created = {
      id: state.nextIds.customer++,
      name: cleanName,
      mobile: cleanMobile,
      address: cleanAddr,
      first_purchase_date: purchaseDate || '',
      created_at: new Date().toISOString()
    };
    state.customers.push(created);
    return created;
  }

  function addProduction(payload) {
    const dt = cleanText(payload?.production_date, 10);
    if (!isValidIsoDate(dt)) throw new Error('Valid Production Date is required.');

    let packets = Math.round(Number(payload?.packets_produced));
    let kg = roundKg(payload?.quantity_kg);
    if (Number.isFinite(kg) && kg > 0 && (!Number.isFinite(packets) || packets <= 0)) {
      packets = kgToPackets(kg);
    }
    if (!Number.isFinite(packets) || packets <= 0 || packets > 10000000) {
      throw new Error('Production quantity must be at least 0.1 KG (1 packet).');
    }
    kg = packetsToKg(packets);
    const notes = cleanText(payload?.notes || '', 300);

    const dupKey = `prod:${dt}:${packets}:${notes}`;
    const nowMs = Date.now();
    if (dupKey === recentSubmissionKey && nowMs - recentSubmissionTime < 5000) {
      throw new Error('Duplicate production entry prevented. Please wait a few seconds.');
    }
    recentSubmissionKey = dupKey;
    recentSubmissionTime = nowMs;

    const entry = {
      id: state.nextIds.production++,
      product_id: 1,
      production_date: dt,
      quantity_kg: kg,
      packets_produced: packets,
      notes,
      created_at: new Date().toISOString()
    };
    state.productions.push(entry);
    persist();
    return entry;
  }

  function deleteProduction(id) {
    const idx = state.productions.findIndex((p) => p.id === Number(id));
    if (idx === -1) throw new Error('Production record not found.');
    const target = state.productions[idx];
    const snap = getStockSnapshot();
    if (snap.available_packets - target.packets_produced < 0) {
      throw new Error(
        `Cannot delete this production batch because ${target.packets_produced} packets were already sold or adjusted (Available: ${snap.available_packets} packets).`
      );
    }
    state.productions.splice(idx, 1);
    persist();
  }

  function validateAndNormalizeSale(payload, editingId = null) {
    const customerName = cleanText(payload?.customer_name, 120);
    if (!customerName) throw new Error('Customer Name is required.');

    const mobile = cleanText(payload?.mobile || '', 20);
    const address = cleanText(payload?.address || '', 240);
    const saleDate = cleanText(payload?.sale_date, 10);
    if (!isValidIsoDate(saleDate)) throw new Error('Valid Sale Date is required.');

    const packets = Math.round(Number(payload?.packets_sold));
    if (!Number.isFinite(packets) || packets <= 0 || packets > 10000000) {
      throw new Error('Number of 100g packets sold must be at least 1.');
    }

    const snap = getStockSnapshot();
    let allowedPackets = snap.available_packets;
    if (editingId !== null) {
      const existingSale = state.sales.find((s) => s.id === Number(editingId));
      if (!existingSale) throw new Error('Sale record not found.');
      allowedPackets += existingSale.packets_sold;
    }
    if (packets > allowedPackets) {
      throw new Error(
        `Insufficient stock! Available: ${allowedPackets} packets (${packetsToKg(allowedPackets)} KG). Cannot sell ${packets} packets.`
      );
    }

    const rate = roundMoney(payload?.rate_per_packet);
    if (!Number.isFinite(rate) || rate < 0) throw new Error('Selling price per packet must be 0 or greater.');

    const total = payload?.total_amount !== undefined && payload?.total_amount !== ''
      ? roundMoney(payload.total_amount)
      : roundMoney(packets * rate);
    if (!Number.isFinite(total) || total < 0) throw new Error('Total amount cannot be negative.');

    const method = cleanText(payload?.payment_method, 10).toLowerCase();
    if (!['cash', 'online'].includes(method)) throw new Error('Payment Method must be Cash or Online.');

    let status = cleanText(payload?.payment_status, 15).toLowerCase();
    if (!['paid', 'partial', 'unpaid'].includes(status)) {
      throw new Error('Payment Status must be Paid, Partially Paid, or Unpaid.');
    }

    let received = roundMoney(payload?.amount_received);
    if (status === 'paid') {
      received = total;
    } else if (status === 'unpaid') {
      received = 0;
    } else {
      if (!Number.isFinite(received) || received < 0 || received > total) {
        throw new Error('Amount Received must be between ₹0 and Total Amount.');
      }
      if (received === total && total > 0) status = 'paid';
      else if (received === 0 && total > 0) status = 'unpaid';
    }

    const balance = roundMoney(Math.max(total - received, 0));

    return {
      customer_name: customerName,
      mobile,
      address,
      sale_date: saleDate,
      packets_sold: packets,
      quantity_kg: packetsToKg(packets),
      rate_per_packet: rate,
      total_amount: total,
      payment_method: method,
      payment_status: status,
      amount_received: received,
      remaining_balance: balance,
      notes: cleanText(payload?.notes || '', 300)
    };
  }

  function addSale(payload) {
    const data = validateAndNormalizeSale(payload, null);
    const dupKey = `sale:${data.customer_name.toLowerCase()}:${data.sale_date}:${data.packets_sold}:${data.total_amount}`;
    const nowMs = Date.now();
    if (dupKey === recentSubmissionKey && nowMs - recentSubmissionTime < 15000) {
      throw new Error('Duplicate transaction detected! Same customer, date, packets, and amount submitted just now.');
    }
    recentSubmissionKey = dupKey;
    recentSubmissionTime = nowMs;

    const cust = ensureCustomerRecord(data.customer_name, data.mobile, data.address, data.sale_date);
    const now = new Date().toISOString();
    const entry = {
      id: state.nextIds.sale++,
      product_id: 1,
      customer_id: cust.id,
      customer_name: cust.name,
      mobile: data.mobile || cust.mobile || '',
      sale_date: data.sale_date,
      packets_sold: data.packets_sold,
      quantity_kg: data.quantity_kg,
      rate_per_packet: data.rate_per_packet,
      total_amount: data.total_amount,
      payment_method: data.payment_method,
      payment_status: data.payment_status,
      amount_received: data.amount_received,
      remaining_balance: data.remaining_balance,
      notes: data.notes,
      created_at: now,
      updated_at: now
    };
    state.sales.push(entry);
    persist();
    return entry;
  }

  function updateSale(id, payload) {
    const sale = state.sales.find((s) => s.id === Number(id));
    if (!sale) throw new Error('Sale record not found.');
    const data = validateAndNormalizeSale(payload, id);
    const cust = ensureCustomerRecord(data.customer_name, data.mobile, data.address, data.sale_date);

    sale.customer_id = cust.id;
    sale.customer_name = cust.name;
    sale.mobile = data.mobile || cust.mobile || '';
    sale.sale_date = data.sale_date;
    sale.packets_sold = data.packets_sold;
    sale.quantity_kg = data.quantity_kg;
    sale.rate_per_packet = data.rate_per_packet;
    sale.total_amount = data.total_amount;
    sale.payment_method = data.payment_method;
    sale.payment_status = data.payment_status;
    sale.amount_received = data.amount_received;
    sale.remaining_balance = data.remaining_balance;
    sale.notes = data.notes;
    sale.updated_at = new Date().toISOString();

    persist();
    return sale;
  }

  function deleteSale(id) {
    const idx = state.sales.findIndex((s) => s.id === Number(id));
    if (idx === -1) throw new Error('Sale record not found.');
    state.sales.splice(idx, 1);
    persist();
  }

  function recordSalePayment(id, additionalAmount, paymentMethod = null) {
    const sale = state.sales.find((s) => s.id === Number(id));
    if (!sale) throw new Error('Sale record not found.');
    const addAmt = roundMoney(additionalAmount);
    if (!Number.isFinite(addAmt) || addAmt <= 0) {
      throw new Error('Payment amount must be greater than 0.');
    }
    const nextReceived = roundMoney(Math.min(sale.amount_received + addAmt, sale.total_amount));
    sale.amount_received = nextReceived;
    sale.remaining_balance = roundMoney(Math.max(sale.total_amount - nextReceived, 0));
    sale.payment_status = sale.remaining_balance === 0 ? 'paid' : 'partial';
    if (paymentMethod && ['cash', 'online'].includes(paymentMethod)) {
      sale.payment_method = paymentMethod;
    }
    sale.updated_at = new Date().toISOString();
    persist();
    return sale;
  }

  function addStockAdjustment(payload) {
    const dt = cleanText(payload?.adjustment_date, 10);
    if (!isValidIsoDate(dt)) throw new Error('Valid Adjustment Date is required.');
    const type = cleanText(payload?.adjustment_type, 24);
    if (!['damaged', 'expired', 'correction_add', 'correction_sub'].includes(type)) {
      throw new Error('Invalid adjustment type.');
    }
    const rawPackets = Math.round(Number(payload?.packets));
    if (!Number.isFinite(rawPackets) || rawPackets <= 0) {
      throw new Error('Packets count must be at least 1.');
    }

    const delta = type === 'correction_add' ? rawPackets : -rawPackets;
    const snap = getStockSnapshot();
    if (snap.available_packets + delta < 0) {
      throw new Error(
        `Adjustment would make stock negative! Current available: ${snap.available_packets} packets.`
      );
    }

    const entry = {
      id: state.nextIds.adjustment++,
      product_id: 1,
      adjustment_date: dt,
      adjustment_type: type,
      packets_delta: delta,
      quantity_kg_delta: packetsToKg(delta),
      reason: cleanText(payload?.reason || '', 300),
      created_at: new Date().toISOString()
    };
    state.adjustments.push(entry);
    persist();
    return entry;
  }

  function deleteAdjustment(id) {
    const idx = state.adjustments.findIndex((a) => a.id === Number(id));
    if (idx === -1) throw new Error('Adjustment not found.');
    const target = state.adjustments[idx];
    const snap = getStockSnapshot();
    if (snap.available_packets - target.packets_delta < 0) {
      throw new Error('Cannot delete this positive adjustment because stock was already sold.');
    }
    state.adjustments.splice(idx, 1);
    persist();
  }

  function getInventoryLedger() {
    const events = [
      ...state.productions.map((p) => ({
        uid: `P-${p.id}`,
        id: p.id,
        type: 'production',
        order: 0,
        date: p.production_date,
        packets_delta: p.packets_produced,
        kg_delta: p.quantity_kg,
        party: 'Manufacturing Batch',
        notes: p.notes
      })),
      ...state.adjustments.map((a) => ({
        uid: `A-${a.id}`,
        id: a.id,
        type: a.adjustment_type,
        order: 1,
        date: a.adjustment_date,
        packets_delta: a.packets_delta,
        kg_delta: a.quantity_kg_delta,
        party: a.adjustment_type.replace('_', ' ').toUpperCase(),
        notes: a.reason
      })),
      ...state.sales.map((s) => ({
        uid: `S-${s.id}`,
        id: s.id,
        type: 'sale',
        order: 2,
        date: s.sale_date,
        packets_delta: -s.packets_sold,
        kg_delta: -s.quantity_kg,
        party: s.customer_name,
        notes: s.notes
      }))
    ].sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.order !== b.order) return a.order - b.order;
      return a.id - b.id;
    });

    let runningPackets = 0;
    const withBalance = events.map((ev) => {
      runningPackets += ev.packets_delta;
      return {
        ...ev,
        balance_packets: runningPackets,
        balance_kg: packetsToKg(runningPackets)
      };
    });

    return withBalance.reverse();
  }

  function getCustomers(search = '') {
    const q = cleanText(search, 120).toLowerCase();
    const map = new Map();

    for (const c of state.customers) {
      map.set(c.name.toLowerCase(), {
        id: c.id,
        name: c.name,
        mobile: c.mobile || '',
        address: c.address || '',
        first_purchase_date: c.first_purchase_date || '',
        last_purchase_date: '',
        orders_count: 0,
        total_packets: 0,
        total_kg: 0,
        total_amount: 0,
        total_paid: 0,
        outstanding_balance: 0
      });
    }

    for (const s of state.sales) {
      const key = s.customer_name.trim().toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          id: s.customer_id || 0,
          name: s.customer_name,
          mobile: s.mobile || '',
          address: '',
          first_purchase_date: s.sale_date,
          last_purchase_date: s.sale_date,
          orders_count: 0,
          total_packets: 0,
          total_kg: 0,
          total_amount: 0,
          total_paid: 0,
          outstanding_balance: 0
        });
      }
      const entry = map.get(key);
      if (s.mobile && !entry.mobile) entry.mobile = s.mobile;
      if (!entry.first_purchase_date || s.sale_date < entry.first_purchase_date) {
        entry.first_purchase_date = s.sale_date;
      }
      if (!entry.last_purchase_date || s.sale_date > entry.last_purchase_date) {
        entry.last_purchase_date = s.sale_date;
      }
      entry.orders_count += 1;
      entry.total_packets += s.packets_sold;
      entry.total_kg = packetsToKg(entry.total_packets);
      entry.total_amount = roundMoney(entry.total_amount + s.total_amount);
      entry.total_paid = roundMoney(entry.total_paid + s.amount_received);
      entry.outstanding_balance = roundMoney(entry.outstanding_balance + s.remaining_balance);
    }

    let list = Array.from(map.values());
    if (q) {
      list = list.filter(
        (c) => c.name.toLowerCase().includes(q) || c.mobile.toLowerCase().includes(q)
      );
    }
    return list.sort((a, b) => {
      if (b.outstanding_balance !== a.outstanding_balance) return b.outstanding_balance - a.outstanding_balance;
      return b.total_amount - a.total_amount || a.name.localeCompare(b.name);
    });
  }

  function saveCustomerDetails(payload) {
    const name = cleanText(payload?.name, 120);
    if (!name) throw new Error('Customer Name is required.');
    const mobile = cleanText(payload?.mobile || '', 20);
    const address = cleanText(payload?.address || '', 240);

    if (payload?.id) {
      const cust = state.customers.find((c) => c.id === Number(payload.id));
      if (cust) {
        const oldName = cust.name;
        cust.name = name;
        cust.mobile = mobile;
        cust.address = address;
        for (const s of state.sales) {
          if (s.customer_id === cust.id || s.customer_name.toLowerCase() === oldName.toLowerCase()) {
            s.customer_name = name;
            if (mobile) s.mobile = mobile;
          }
        }
        persist();
        return cust;
      }
    }

    const created = ensureCustomerRecord(name, mobile, address);
    created.mobile = mobile;
    created.address = address;
    persist();
    return created;
  }

  function querySales(filters = {}) {
    const searchLower = cleanText(filters.search || '', 120).toLowerCase();
    const custLower = cleanText(filters.customer || 'all', 120).toLowerCase();
    const yearFilter = cleanText(filters.year || 'all', 10);
    const monthFilter = cleanText(filters.month || 'all', 10);
    const fromDate = isValidIsoDate(filters.from_date) ? filters.from_date : '';
    const toDate = isValidIsoDate(filters.to_date) ? filters.to_date : '';

    let rows = state.sales.filter((s) => {
      if (yearFilter !== 'all' && !s.sale_date.startsWith(yearFilter)) return false;
      if (monthFilter !== 'all' && s.sale_date.slice(5, 7) !== monthFilter) return false;
      if (fromDate && s.sale_date < fromDate) return false;
      if (toDate && s.sale_date > toDate) return false;
      if (custLower !== 'all' && s.customer_name.trim().toLowerCase() !== custLower) return false;
      if (filters.payment_method && filters.payment_method !== 'all' && s.payment_method !== filters.payment_method) return false;
      if (filters.payment_status && filters.payment_status !== 'all' && s.payment_status !== filters.payment_status) return false;
      if (searchLower) {
        const hay = `${s.customer_name} ${s.mobile} ${s.notes}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    const sortBy = filters.sort_by || 'date_desc';
    rows.sort((a, b) => {
      switch (sortBy) {
        case 'date_asc':
          return a.sale_date === b.sale_date ? a.id - b.id : (a.sale_date < b.sale_date ? -1 : 1);
        case 'amount_desc':
          return b.total_amount - a.total_amount;
        case 'balance_desc':
          return b.remaining_balance - a.remaining_balance;
        case 'packets_desc':
          return b.packets_sold - a.packets_sold;
        case 'customer_asc':
          return a.customer_name.localeCompare(b.customer_name);
        case 'date_desc':
        default:
          return a.sale_date === b.sale_date ? b.id - a.id : (a.sale_date < b.sale_date ? 1 : -1);
      }
    });

    let totalPackets = 0;
    let totalAmount = 0;
    let totalReceived = 0;
    let totalBalance = 0;
    let cashPayments = 0;
    let onlinePayments = 0;

    for (const r of rows) {
      totalPackets += r.packets_sold;
      totalAmount += r.total_amount;
      totalReceived += r.amount_received;
      totalBalance += r.remaining_balance;
      if (r.payment_method === 'cash') cashPayments += r.amount_received;
      else onlinePayments += r.amount_received;
    }

    return {
      rows,
      summary: {
        count: rows.length,
        total_packets: totalPackets,
        total_kg: packetsToKg(totalPackets),
        total_amount: roundMoney(totalAmount),
        total_received: roundMoney(totalReceived),
        total_balance: roundMoney(totalBalance),
        cash_payments: roundMoney(cashPayments),
        online_payments: roundMoney(onlinePayments)
      }
    };
  }

  function queryProductions(filters = {}) {
    const yearFilter = cleanText(filters.year || 'all', 10);
    const monthFilter = cleanText(filters.month || 'all', 10);
    const fromDate = isValidIsoDate(filters.from_date) ? filters.from_date : '';
    const toDate = isValidIsoDate(filters.to_date) ? filters.to_date : '';
    const searchLower = cleanText(filters.search || '', 120).toLowerCase();

    const rows = state.productions
      .filter((p) => {
        if (yearFilter !== 'all' && !p.production_date.startsWith(yearFilter)) return false;
        if (monthFilter !== 'all' && p.production_date.slice(5, 7) !== monthFilter) return false;
        if (fromDate && p.production_date < fromDate) return false;
        if (toDate && p.production_date > toDate) return false;
        if (searchLower && !p.notes.toLowerCase().includes(searchLower)) return false;
        return true;
      })
      .sort((a, b) => (a.production_date === b.production_date ? b.id - a.id : (a.production_date < b.production_date ? 1 : -1)));

    const totalPackets = rows.reduce((sum, p) => sum + p.packets_produced, 0);
    return {
      rows,
      total_packets: totalPackets,
      total_kg: packetsToKg(totalPackets)
    };
  }

  function getMonthlyReport(filters = {}) {
    const salesRes = querySales(filters);
    const prodRes = queryProductions(filters);

    // Determine closing date boundary for Closing Stock
    let closingBoundary = null;
    if (isValidIsoDate(filters.to_date)) {
      closingBoundary = filters.to_date;
    } else if (filters.year && filters.year !== 'all') {
      const m = filters.month && filters.month !== 'all' ? filters.month : '12';
      const lastDay = new Date(Number(filters.year), Number(m), 0).getDate();
      closingBoundary = `${filters.year}-${m}-${String(lastDay).padStart(2, '0')}`;
    }

    const closingSnap = getStockSnapshot(closingBoundary);

    return {
      sales: salesRes.rows,
      productions: prodRes.rows,
      summary: {
        total_production_kg: prodRes.total_kg,
        total_packets_produced: prodRes.total_packets,
        total_packets_sold: salesRes.summary.total_packets,
        total_kg_sold: salesRes.summary.total_kg,
        total_sales_amount: salesRes.summary.total_amount,
        cash_payments: salesRes.summary.cash_payments,
        online_payments: salesRes.summary.online_payments,
        total_amount_received: salesRes.summary.total_received,
        total_outstanding: salesRes.summary.total_balance,
        closing_stock_kg: closingSnap.available_kg,
        closing_stock_packets: closingSnap.available_packets
      }
    };
  }

  function getAvailableYears() {
    const currentYear = getTodayISO().slice(0, 4);
    const set = new Set([currentYear]);
    for (const s of state.sales) set.add(s.sale_date.slice(0, 4));
    for (const p of state.productions) set.add(p.production_date.slice(0, 4));
    return Array.from(set).sort((a, b) => (a < b ? 1 : -1));
  }

  function getChartSeries() {
    // Last 7 days daily sales & production + monthly 6-month trend
    const today = new Date();
    const daily = [];
    for (let i = 6; i >= 0; i--) {
      const dt = new Date(today);
      dt.setDate(today.getDate() - i);
      const iso = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(dt);
      const label = `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
      const soldPackets = state.sales
        .filter((s) => s.sale_date === iso)
        .reduce((sum, s) => sum + s.packets_sold, 0);
      const prodPackets = state.productions
        .filter((p) => p.production_date === iso)
        .reduce((sum, p) => sum + p.packets_produced, 0);
      const salesAmount = state.sales
        .filter((s) => s.sale_date === iso)
        .reduce((sum, s) => sum + s.total_amount, 0);
      daily.push({ iso, label, soldPackets, prodPackets, salesAmount: roundMoney(salesAmount) });
    }
    return { daily };
  }

  function sha256Fallback(str) {
    const bytes = new TextEncoder().encode(str);
    const bitLen = bytes.length * 8;
    const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
    const buf = new Uint8Array(paddedLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const view = new DataView(buf.buffer);
    view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(paddedLen - 4, bitLen >>> 0, false);

    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const rotr = (n, x) => (x >>> n) | (x << (32 - n));
    const w = new Int32Array(64);

    for (let i = 0; i < paddedLen; i += 64) {
      for (let t = 0; t < 16; t++) w[t] = view.getInt32(i + t * 4, false);
      for (let t = 16; t < 64; t++) {
        const s0 = rotr(7, w[t - 15]) ^ rotr(18, w[t - 15]) ^ (w[t - 15] >>> 3);
        const s1 = rotr(17, w[t - 2]) ^ rotr(19, w[t - 2]) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let t = 0; t < 64; t++) {
        const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[t] + w[t]) | 0;
        const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
    }

    return [h0, h1, h2, h3, h4, h5, h6, h7]
      .map((n) => (n >>> 0).toString(16).padStart(8, '0'))
      .join('');
  }

  async function sha256(str) {
    if (window.crypto?.subtle) {
      try {
        const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
        return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
      } catch {
        // Fallback when subtle crypto is restricted
      }
    }
    return sha256Fallback(str);
  }

  async function hashPin(pin) {
    return sha256(`nakshatra:${pin}`);
  }

  window.NakshatraDB = {
    init,
    unlockSession,
    lockSession,
    getTodayISO,
    formatDateDDMMYYYY,
    packetsToKg,
    kgToPackets,
    roundMoney,
    getSettings: () => ({ ...state.settings }),
    updateSettings: (partial) => {
      if (partial.defaultRatePerPacket !== undefined) {
        const r = Number(partial.defaultRatePerPacket);
        if (Number.isFinite(r) && r >= 0) state.settings.defaultRatePerPacket = roundMoney(r);
      }
      if (partial.ownerLockEnabled !== undefined) {
        state.settings.ownerLockEnabled = Boolean(partial.ownerLockEnabled);
      }
      if (partial.ownerPinHash !== undefined) {
        state.settings.ownerPinHash = partial.ownerPinHash;
      }
      persist();
    },
    sha256,
    hashPin,
    flushPersist: () => persistAsync(false),
    saveUiState,
    loadUiState,
    linkDataFolder,
    syncDataFolderNow,
    getFolderMode,
    setFolderMode,
    linkBackupFile,
    syncLinkedFileNow,
    getDataStoreStatus,
    onStorageStatusChange,
    getStockSnapshot,
    getDashboardMetrics,
    addProduction,
    deleteProduction,
    queryProductions,
    addSale,
    updateSale,
    deleteSale,
    recordSalePayment,
    querySales,
    addStockAdjustment,
    deleteAdjustment,
    getAdjustments: () => [...state.adjustments].sort((a, b) => (a.adjustment_date < b.adjustment_date ? 1 : -1)),
    getInventoryLedger,
    getCustomers,
    saveCustomerDetails,
    getMonthlyReport,
    getAvailableYears,
    getChartSeries,
    exportBackupJson: () => JSON.stringify({
      exported_at: new Date().toISOString(),
      brand: window.NakshatraConfig.brandName,
      data: state
    }, null, 2),
    exportEncryptedBackupJson: async () => {
      const payload = sessionPassword && window.crypto?.subtle
        ? await encryptDataEnvelope(sanitizeData(state), sessionPassword)
        : {
            exported_at: new Date().toISOString(),
            brand: window.NakshatraConfig.brandName,
            data: state
          };
      return JSON.stringify(payload, null, 2);
    },
    importBackupJson: async (jsonText) => {
      let parsed;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        throw new Error('Invalid JSON backup file.');
      }
      const decoded = await decodeCandidate(parsed, sessionPassword);
      if (!decoded || typeof decoded !== 'object') {
        throw new Error('Backup format not recognized or password mismatch.');
      }
      state = sanitizeData(decoded);
      await persistAsync(true);
    }
  };
})();
