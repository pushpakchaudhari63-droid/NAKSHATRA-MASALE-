# Chaudhari Bandhu – Nakshatra Masale (Private Frontend Portal)

Private, frontend-only sales, production, customer, inventory, and reporting portal for **Nakshatra Masale (100g Ready to Cook Gravy)** — no backend server and no external database required.

## Key Features

- **Login Window at Startup**: Always starts locked (`#owner-lock-view`) requiring your private owner username and password.
- **Project `data/` Folder Storage**: Link the project's `data/` folder directly from the website (`showDirectoryPicker`) to automatically save all business records inside `data/` in sorted order (`customers` A–Z, `productions` newest first, `sales` newest first, `adjustments` newest first).
- **Private & Encrypted Data**: Uses Web Crypto **AES-256-GCM** (PBKDF2-SHA256) by default to encrypt your business data at rest in browser storage (`IndexedDB` + `localStorage`) and inside `data/business-data.json` using your login password.
- **Sorted Views & Exports**: Interactive sorted tables, 7-day charts, monthly & customer reports, and one-click Excel (`.xlsx`), PDF (`.pdf`), and JSON backup exports.
