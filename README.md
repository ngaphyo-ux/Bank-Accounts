# Ledgerly — PW9 Bank Accounts Balance

A mobile-first finance workspace for manually recording bank and cash accounts, activity, and categories. No sign-in is required. Ledgerly stores account, category, and activity records in IndexedDB in the current browser profile only; they are not sent to the website server and do not sync across browsers or devices. Clearing this site's browser data may delete the records. Browser storage is not encrypted by this app.

The app does not connect to banks or import/upload statements. Activity includes account, category, cash-in/cash-out, and date-range filters; the filtered statement can be downloaded as CSV or opened in a print-ready view and saved as PDF through the browser's print/share flow. Amount inputs add comma group separators while values remain numeric when saved. The installable PWA uses the supplied bank-building phone icon with the `L to Bank` shortcut label and is cached for offline access; personal finance records remain in browser storage, not in the service worker cache.

## Development and checks

- `pnpm dev:static` — start the Vite app on `PORT` (default 3000).
- `pnpm build:static` — build the static site into `dist/public`.
- `pnpm check` — run TypeScript checks.
- `pnpm test` — run the project test suite.

The managed project also has Server and Database capabilities enabled from initial setup, but this app does not use them to store or transmit finance records. Static publication serves the built frontend.

## Deploying to GitHub Pages

The workflow in `.github/workflows/deploy.yml` builds with `pnpm run build:static` and publishes `dist/public`. In the repository, Settings → Pages → Source must be set to "GitHub Actions". The workflow sets `GITHUB_PAGES=true`, which makes Vite use `/<repository-name>/` as its base path (for example `/Bank-Accounts/`); local development still uses `/`. The router, manifest, service worker and icons all follow that base path.
