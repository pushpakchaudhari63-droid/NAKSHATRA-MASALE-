# Nakshatra Masale – Local Business Data Folder

All business records are stored inside this `data/` folder in sorted order — no database required.

- `business-data.json`: Master sorted business data store (`customers` A–Z, `productions` newest first, `sales` newest first, `adjustments` newest first). When encryption is enabled in the app (default), this file is encrypted with AES-256-GCM using your owner login password.
- If you switch `data/` folder format to **Plain Sorted JSON** in **Settings**, the app also writes sorted `sales-sorted.json`, `productions-sorted.json`, `customers-sorted.json`, and `inventory-sorted.json` files inside this folder.

To save directly into this folder from the website:
1. Open the website and log in with your owner username and password.
2. Click **Link `data/` Folder** (in the sidebar or **Settings**) and select this `data` folder.
3. Every sale, production batch, payment, customer edit, and stock adjustment automatically saves here in sorted form.
