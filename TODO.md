# TODO

## Local-only privacy and persistence — Open
- The website has no sign-in requirement, login screen, or user account controls.
- IndexedDB is the primary persistent local database. All application records are saved locally on the iPhone/browser profile on that device; no Supabase, Firebase, cloud database, or remote server stores application records, and records are not shared with other visitors or synchronized across devices.
- Existing records in `ledgerly-device-data` retain their IDs and account/category/activity contents across this change. Schema upgrades are additive only; application/service-worker updates never automatically clear or delete IndexedDB records.
- Locally saved records remain usable when the device is offline. The interface explains that browser site-data deletion can remove the records and does not claim browser storage is encrypted.
- Records remain available after closing and reopening the installed PWA, subject to the user or operating system clearing its browser/app data.

## Personal finance workspace — Open
- The website preserves the supplied Ledgerly identity and finance workspace, including Overview, Activity, Accounts, and Categories, in a mobile-first layout.
- A visitor can manually create, view, edit/update, and delete bank or cash accounts, opening balances, income/expense bank-statement entries, cash movements, and categories without an internet connection. Destructive deletion is explicit; deleting a category does not delete its activity, and deleting an account warns before deleting linked activity.
- Overview balances are derived from opening balances and recorded income/expense movements; account balances and income/expense summaries reflect the locally stored records.
- The website does not connect to banks or offer statement import or upload.

## Offline app shell and printable activity — Open
- The app shell is installable as a PWA in standalone Home Screen mode; after initial installation and loading, the HTML and all required compiled JavaScript, styles, fonts and icons are available offline, including on a cold reopen. The service worker does not store personal finance records.
- Updating the PWA may replace old static shell caches but never clears/deletes local finance records.
- Activity can be opened in a print-optimized view and saved as PDF through the browser's print/share flow.

## Manual backup and restore — Open
- Users can manually export all locally stored accounts, categories, and activity records to a versioned JSON backup file; IDs and account/category references are preserved.
- Users can manually import a valid backup to restore records. The app validates the complete file before storage changes, clearly confirms that restore replaces current local records, and commits all store replacements in one IndexedDB transaction; invalid files or failed restores leave existing records unchanged.
- Backup and restore run on-device and do not automatically send records to an online service.

## Filtered statement and exports — Complete
- In Activity, filter the personal ledger statement by account, category, cash in/cash out direction, and From/To dates selected from calendar controls.
- The activity list, record count, net movement summary, CSV export, and print-ready statement all reflect the same current filters; date bounds are inclusive.
- Export CSV downloads the filtered records as a `.csv` file.
- Print opens a print-ready personal-ledger statement that the browser can save as a PDF; it must not be described as an official bank-issued statement.
- Clear filters restores all accounts, categories, cash-in-and-out activity, and the full date range.

## Phone shortcut and grouped currency input — Complete
- Installed phone shortcuts use the supplied bank-building artwork; the iOS Apple touch icon is a PNG and the visible shortcut label remains `L to Bank`.
- Transaction amounts and account opening balances display comma separators after every three digits while typing; underlying stored amounts remain plain numeric strings.

## Permanent public website — Open
- A static website build is configured for publication, with `/` as the Ledgerly page route.
- The public site serves the app shell while each visitor's finance data remains local to that visitor's browser and is not uploaded to shared online storage.
