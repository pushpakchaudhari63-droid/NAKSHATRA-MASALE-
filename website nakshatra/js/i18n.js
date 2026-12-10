const TRANSLATIONS = {
  en: {
    navDashboard: 'Dashboard',
    navAddSale: 'Add New Sale',
    navSalesHistory: 'Sales History',
    navCustomers: 'Customers',
    navInventory: 'Inventory',
    navAddProduction: 'Add Production',
    navProdHistory: 'Production History',
    navMonthlyReports: 'Monthly Reports',
    navCustomerReports: 'Customer Reports',
    navExports: 'PDF / Excel Export',
    navSettings: 'Settings',
    sideStockLabel: 'Available Stock',
    kpiAvailKg: 'Total Available Stock (KG)',
    kpiTodayProd: "Today's Production",
    kpiTodaySales: "Today's Sales",
    kpiPaidTotal: 'Total Paid Amount',
    kpiReceivedSub: 'Received from customers',
    kpiUnpaidTotal: 'Total Unpaid Amount',
    kpiOutstandingSub: 'Outstanding balance',
    kpiTotalCustomers: 'Total Customers',
    kpiActiveCustomers: 'Registered buyers'
  },
  mr: {
    navDashboard: 'डॅशबोर्ड',
    navAddSale: 'नवीन विक्री नोंद',
    navSalesHistory: 'विक्री इतिहास',
    navCustomers: 'ग्राहक यादी',
    navInventory: 'स्टॉक / इन्व्हेंटरी',
    navAddProduction: 'नवीन उत्पादन भरा',
    navProdHistory: 'उत्पादन इतिहास',
    navMonthlyReports: 'मासिक अहवाल',
    navCustomerReports: 'ग्राहक अहवाल',
    navExports: 'PDF / Excel डाउनलोड',
    navSettings: 'सेटिंग्ज',
    sideStockLabel: 'शिल्लक स्टॉक',
    kpiAvailKg: 'एकूण शिल्लक स्टॉक (KG)',
    kpiTodayProd: 'आजचे उत्पादन',
    kpiTodaySales: 'आजची विक्री',
    kpiPaidTotal: 'एकूण जमा रक्कम',
    kpiReceivedSub: 'ग्राहकांकडून मिळालेली',
    kpiUnpaidTotal: 'एकूण बाकी येणे',
    kpiOutstandingSub: 'उधारी शिल्लक',
    kpiTotalCustomers: 'एकूण ग्राहक',
    kpiActiveCustomers: 'नोंदणीकृत ग्राहक'
  }
};

window.NakshatraI18n = {
  lang: localStorage.getItem('nakshatra_lang') || 'en',
  t(key) {
    return (TRANSLATIONS[this.lang] || TRANSLATIONS.en)[key] ?? TRANSLATIONS.en[key] ?? key;
  },
  toggle() {
    this.lang = this.lang === 'en' ? 'mr' : 'en';
    localStorage.setItem('nakshatra_lang', this.lang);
    this.apply();
  },
  apply() {
    document.documentElement.lang = this.lang;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.getAttribute('data-i18n');
      if (k) el.textContent = this.t(k);
    });
  }
};
