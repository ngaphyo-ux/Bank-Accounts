# Ledgerly website plan

## Product scope

Turn the supplied Ledgerly finance tracker into a permanently hosted, mobile-first website with **no sign-in**. Keep the user's selected storage model: financial records live only in that visitor's browser on that device; they are not sent to or synchronized through the website's server. A visitor's records are not shared with other visitors. The website itself remains publicly reachable.

## Implementation approach

- Use the supplied React/Vite interface and existing finance-oriented screens as the source of truth, replacing the starter screen rather than redesigning the product.
- Reuse the current Ledgerly identity and styling: deep navy surfaces, restrained amber accents, compact dashboard navigation, clear account and movement summaries, and a responsive mobile layout.
- Keep the current browser-only IndexedDB as the primary source of truth for accounts, categories, and activity; do not use Supabase, Firebase, cloud databases, or remote servers to store records. Preserve the existing database name (`ledgerly-device-data`), object stores (`accounts`, `categories`, `entries`), record IDs, and contents. This release needs no destructive migration: if a later schema change is necessary, upgrade additively with guarded object-store creation and never clear/delete existing stores or database on app/service-worker update. Keep all record operations local and derive balances from local data.
- Preserve existing features and visual design. Complete local CRUD so users can view, create, edit/update, and delete activity and manage accounts/categories while offline. Deleting an activity record requires confirmation; account deletion must warn and explicitly confirm any linked-activity deletion; deleting a category leaves linked activity intact by making it uncategorized.
- Preserve the app's core manual finance workflow: overview, account management, activity entry/editing, category management, and a filtered personal-ledger statement in the Activity tab. Provide account, category, cash-in/cash-out direction, and inclusive From/To calendar filters; the visible activity, downloaded CSV, and print-ready PDF view all use the same selected records. Print uses the browser's Save as PDF/print flow, and the statement clearly remains a personal ledger rather than an official bank-issued statement. Keep the no-bank-connection/no-statement-import boundary.
- Keep the installable PWA in standalone Home Screen mode. Make a clean initial install precache the HTML shell and every compiled JavaScript/CSS/font/icon/manifest asset needed to run; navigation and asset requests must have an offline cache path. Keep static-shell cache lifecycle separate from IndexedDB: worker updates may replace old shell caches, but must never delete or clear finance records. Do not cache finance data in the service worker.
- Add a manual versioned JSON Export Backup / Import Restore flow for local accounts, categories, and activity. Include record IDs and preserve references. Validate imported JSON and references before touching storage; require explicit confirmation that restore replaces current local records; perform replacement for all stores in one IndexedDB readwrite transaction so invalid input or a failed transaction does not partially replace the current ledger. No automatic/cloud backup or restore.
- Request persistent browser storage where supported, while explaining that users remain responsible for keeping a backup and that browser/device data clearing can still erase records.
- Use the supplied bank-building mark as the phone shortcut artwork, with an iOS-compatible Apple touch PNG and the existing `L to Bank` home-screen label; version the app-shell cache so updated icons can be fetched.
- Format transaction amounts and account opening balances with thousands separators while typing, but strip display commas before persisting numeric values.
- Add concise privacy/storage guidance in the interface: records are local to this browser/device, do not sync to another device, and can be lost if browser site data is cleared. Do not claim browser storage is encrypted.
- Configure the managed project to publish the Vite static build (`dist/public`) and keep `/` as the only app page route. Preview uses the configured port 3000.

## Infrastructure and boundaries

The managed project was initialized with Server and Database enabled before the no-sign-in/device-only choice was clarified. Those capabilities cannot be disabled in this project configuration; the app will not call them for finance records, and the static published app will not send personal financial data to them. Do not add or use a login flow, account system, bank connection, statement upload, remote record sync, or shared online ledger.

## Project structure

- `client/src/pages/Home.tsx`: dashboard and local-first account/activity/category interactions.
- `client/src/lib/activityStatement.ts`: Activity filtering and CSV serialization shared by the list and export actions.
- `client/src/lib/amountInput.ts`: grouped currency display, caret preservation, and removal of formatting separators before saving.
- `client/src/lib/deviceStore.ts`: IndexedDB schema and safe CRUD helpers for browser-local finance data.
- `client/src/lib/financeBackup.ts`: versioned backup serialization, validation, and safe restore orchestration.
- `client/src/lib/`: existing shared client helpers; remove or leave unused auth/tRPC/offline-queue modules only where safe.
- `client/src/components/` and `client/src/index.css`: existing reusable controls and the preserved Ledgerly visual system.
- `client/public/`: app icons, PWA manifest, service worker, and `manus-routes.json`.
- `vite.config.ts` and the static build scripts: inject the built asset list into the service worker so the complete compiled shell is precached at install. Space Grotesk is bundled locally instead of fetched from Google Fonts.
- `client/index.html` and `package.json`: static client entry and build setup.
- `server/`, `drizzle/`, and server configuration: retained as initialized project scaffolding but not used by the static Ledgerly app or for personal financial data.

## Design direction

Reuse the supplied app's visual design rather than introducing a new aesthetic. Its dark navy and amber treatment frames a restrained personal finance workspace; the layout favors a persistent navigation rail on desktop and compact navigation on mobile, with balances and quick-entry forms prioritized over decorative imagery.
