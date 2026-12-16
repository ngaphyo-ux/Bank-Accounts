// Helpers that make backing up easy and visible: a one-tap "Save backup" that opens the phone's
// share sheet (Files, iCloud Drive, WhatsApp...), and a small marker that remembers whether the
// current records have been backed up yet.

export type BackupMark = { at: string; fingerprint: string };

const BACKUP_MARK_KEY = "ledgerly-last-backup";

/** A short fingerprint of the records, used only to tell whether anything changed since the last backup. */
export function fingerprintRecords(records: { accounts: unknown[]; categories: unknown[]; entries: unknown[] }): string {
  const text = JSON.stringify([records.accounts, records.categories, records.entries]);
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) hash = ((hash * 33) ^ text.charCodeAt(index)) >>> 0;
  return `${text.length}-${hash.toString(36)}`;
}

export function readBackupMark(): BackupMark | null {
  try {
    const raw = localStorage.getItem(BACKUP_MARK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BackupMark>;
    return typeof parsed.at === "string" && typeof parsed.fingerprint === "string" ? { at: parsed.at, fingerprint: parsed.fingerprint } : null;
  } catch {
    return null;
  }
}

export function writeBackupMark(mark: BackupMark): void {
  try {
    localStorage.setItem(BACKUP_MARK_KEY, JSON.stringify(mark));
  } catch {
    // The backup file itself is what matters; the marker is only a convenience.
  }
}

export function clearBackupMark(): void {
  try {
    localStorage.removeItem(BACKUP_MARK_KEY);
  } catch {
    // Nothing to clear if storage is blocked.
  }
}

type ShareNavigator = Navigator & { canShare?: (data: ShareData) => boolean };

/**
 * Saves the backup through the share sheet when the browser supports sharing files
 * (iPhone: "Save to Files" or iCloud Drive), otherwise downloads it as a normal file.
 */
export async function saveBackupFile(json: string, fileName: string): Promise<"shared" | "downloaded" | "cancelled"> {
  const nav = navigator as ShareNavigator;
  if (typeof nav.share === "function" && typeof nav.canShare === "function") {
    for (const type of ["application/json", "text/plain"]) {
      const file = new File([json], fileName, { type });
      if (!nav.canShare({ files: [file] })) continue;
      try {
        await nav.share({ files: [file], title: "Ledgerly backup" });
        return "shared";
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
        break; // Sharing was refused (for example the tap expired): fall back to a normal download.
      }
    }
  }
  const url = URL.createObjectURL(new Blob([json], { type: "application/json;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "downloaded";
}
