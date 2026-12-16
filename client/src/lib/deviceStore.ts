import { DecryptionError, decryptText, deriveKey, encryptText, newKdfParams, type KdfParams } from "./pinCrypto";

export type EntryFlow = "in" | "out";
export type EntryType = "statement" | "cash";
export type CategoryType = "income" | "expense" | "both";

export type Account = {
  id: number;
  name: string;
  institution: string;
  lastFour: string | null;
  openingBalance: string;
};

export type Category = {
  id: number;
  name: string;
  type: CategoryType;
  color: string;
};

export type Entry = {
  id: number;
  accountId: number;
  accountName: string | null;
  categoryId: number | null;
  categoryName: string | null;
  categoryColor: string | null;
  entryType: EntryType;
  flow: EntryFlow;
  amount: string;
  entryDate: string;
  description: string;
  remarks: string | null;
};

export type FinanceOverview = {
  accounts: Account[];
  categories: Category[];
  entries: Entry[];
};

export type NewAccount = Omit<Account, "id">;
export type NewCategory = Omit<Category, "id">;
export type NewEntry = Omit<Entry, "id" | "accountName" | "categoryName" | "categoryColor">;
export type StoredEntry = NewEntry & { id: number };

export type FinanceRecords = {
  accounts: Account[];
  categories: Category[];
  entries: StoredEntry[];
};

// Keep the existing database identity and schema. Existing iPhone/browser data is
// upgraded in place; no application update calls deleteDatabase().
// Version 2 only ADDS a small "meta" store that holds the optional PIN-lock settings.
const DATABASE_NAME = "ledgerly-device-data";
const DATABASE_VERSION = 2;
const META = "meta";
const SECURITY_KEY = "security";
const VERIFIER_TEXT = "ledgerly-pin-ok";
const FREE_ATTEMPTS = 5;
export const ENCRYPTED_BACKUP_FORMAT = "ledgerly-encrypted-backup";
const ACCOUNTS = "accounts";
const CATEGORIES = "categories";
const ENTRIES = "entries";
const STORE_NAMES = [ACCOUNTS, CATEGORIES, ENTRIES] as const;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("This browser does not support local IndexedDB storage."));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      // Add missing stores only. Never delete or recreate a store during upgrades.
      if (!db.objectStoreNames.contains(ACCOUNTS)) db.createObjectStore(ACCOUNTS, { keyPath: "id", autoIncrement: true });
      if (!db.objectStoreNames.contains(CATEGORIES)) db.createObjectStore(CATEGORIES, { keyPath: "id", autoIncrement: true });
      if (!db.objectStoreNames.contains(ENTRIES)) db.createObjectStore(ENTRIES, { keyPath: "id", autoIncrement: true });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: "key" });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error("Could not open local finance storage."));
    request.onblocked = () => reject(new Error("Local finance storage is busy in another tab. Close other Ledgerly tabs and try again."));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not read local finance storage."));
  });
}

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save local finance data."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Local finance save was cancelled."));
  });
}

export class StoreLockedError extends Error {
  constructor() {
    super("Ledgerly is locked. Enter your PIN to continue.");
    this.name = "StoreLockedError";
  }
}

export class WrongPinError extends Error {
  constructor() {
    super("Wrong PIN.");
    this.name = "WrongPinError";
  }
}

type SecurityMeta = {
  key: typeof SECURITY_KEY;
  enabled: boolean;
  kdf?: KdfParams;
  verifier?: string;
  failedAttempts: number;
  lockedUntil: number;
};

export type SecurityStatus = { enabled: boolean; failedAttempts: number; lockedUntil: number };
export type UnlockResult =
  | { ok: true }
  | { ok: false; reason: "wrong"; failedAttempts: number; attemptsLeft: number; lockedUntil: number }
  | { ok: false; reason: "waiting"; lockedUntil: number };

// The decryption key lives only in memory while the app is unlocked. It is never written anywhere.
let activeKey: CryptoKey | null = null;

type RawRow = { id?: number; enc?: string } & Record<string, unknown>;

async function readSecurityMeta(db: IDBDatabase): Promise<SecurityMeta | undefined> {
  const transaction = db.transaction(META, "readonly");
  const completed = transactionComplete(transaction);
  const meta = await requestResult(transaction.objectStore(META).get(SECURITY_KEY) as IDBRequest<SecurityMeta | undefined>);
  await completed;
  return meta;
}

/** Returns the key to encrypt writes with, or null when the PIN lock is off. Throws if it is on but locked. */
async function writeCipher(db: IDBDatabase): Promise<CryptoKey | null> {
  const meta = await readSecurityMeta(db);
  if (!meta?.enabled) return null;
  if (!activeKey) throw new StoreLockedError();
  return activeKey;
}

async function encodeRow(key: CryptoKey, value: object): Promise<RawRow> {
  const { id, ...rest } = value as { id?: number };
  const row: RawRow = { enc: await encryptText(key, JSON.stringify(rest)) };
  if (id !== undefined) row.id = id;
  return row;
}

async function decodeRowWith<T>(key: CryptoKey | null, row: unknown): Promise<T> {
  const raw = row as RawRow;
  if (typeof raw.enc !== "string") return row as T;
  if (!key) throw new StoreLockedError();
  const parsed = JSON.parse(await decryptText(key, raw.enc)) as object;
  return { ...parsed, id: raw.id } as T;
}

const decodeRow = <T>(row: unknown) => decodeRowWith<T>(activeKey, row);

async function getRawRows(db: IDBDatabase): Promise<[RawRow[], RawRow[], RawRow[]]> {
  const transaction = db.transaction([...STORE_NAMES], "readonly");
  const completed = transactionComplete(transaction);
  const requests = STORE_NAMES.map(name => requestResult(transaction.objectStore(name).getAll() as IDBRequest<RawRow[]>));
  const [accounts, categories, entries] = await Promise.all(requests);
  await completed;
  return [accounts, categories, entries];
}

async function readAll<T>(storeName: string): Promise<T[]> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction(storeName, "readonly");
    const completed = transactionComplete(transaction);
    const rows = await requestResult(transaction.objectStore(storeName).getAll() as IDBRequest<unknown[]>);
    await completed;
    return await Promise.all(rows.map(row => decodeRow<T>(row)));
  } finally {
    db.close();
  }
}

async function writeRecord(storeName: string, value: object): Promise<number> {
  const db = await openDatabase();
  try {
    const key = await writeCipher(db);
    const stored = key ? await encodeRow(key, value) : value;
    const transaction = db.transaction(storeName, "readwrite");
    const completed = transactionComplete(transaction);
    const id = await requestResult(transaction.objectStore(storeName).put(stored));
    await completed;
    return Number(id);
  } finally {
    db.close();
  }
}

const DEFAULT_CATEGORIES: NewCategory[] = [
  { name: "Salary", type: "income", color: "#6EE7B7" },
  { name: "Transfer in", type: "income", color: "#7DD3FC" },
  { name: "Groceries", type: "expense", color: "#F4B942" },
  { name: "Bills", type: "expense", color: "#FB7185" },
  { name: "Transport", type: "expense", color: "#C4B5FD" },
  { name: "Other", type: "both", color: "#A7F3D0" },
];

export async function loadFinanceOverview(): Promise<FinanceOverview> {
  const [accounts, categories, entries] = await Promise.all([
    readAll<Account>(ACCOUNTS),
    readAll<Category>(CATEGORIES),
    readAll<StoredEntry>(ENTRIES),
  ]);

  // Seed defaults only for a brand-new empty ledger, not for a restored ledger.
  if (categories.length === 0 && accounts.length === 0 && entries.length === 0) {
    for (const category of DEFAULT_CATEGORIES) await writeRecord(CATEGORIES, category);
    return loadFinanceOverview();
  }

  const accountById = new Map(accounts.map(account => [account.id, account]));
  const categoryById = new Map(categories.map(category => [category.id, category]));
  const joinedEntries: Entry[] = entries.map(entry => {
    const category = entry.categoryId == null ? undefined : categoryById.get(entry.categoryId);
    return {
      ...entry,
      accountName: accountById.get(entry.accountId)?.name ?? null,
      categoryName: category?.name ?? null,
      categoryColor: category?.color ?? null,
    };
  });

  return {
    accounts: accounts.sort((a, b) => a.name.localeCompare(b.name)),
    categories: categories.sort((a, b) => a.name.localeCompare(b.name)),
    entries: joinedEntries.sort((a, b) => b.entryDate.localeCompare(a.entryDate) || b.id - a.id),
  };
}

export async function loadFinanceRecords(): Promise<FinanceRecords> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction([...STORE_NAMES], "readonly");
    const completed = transactionComplete(transaction);
    const accountsRequest = transaction.objectStore(ACCOUNTS).getAll() as IDBRequest<unknown[]>;
    const categoriesRequest = transaction.objectStore(CATEGORIES).getAll() as IDBRequest<unknown[]>;
    const entriesRequest = transaction.objectStore(ENTRIES).getAll() as IDBRequest<unknown[]>;
    const [accountRows, categoryRows, entryRows] = await Promise.all([
      requestResult(accountsRequest),
      requestResult(categoriesRequest),
      requestResult(entriesRequest),
    ]);
    await completed;
    return {
      accounts: await Promise.all(accountRows.map(row => decodeRow<Account>(row))),
      categories: await Promise.all(categoryRows.map(row => decodeRow<Category>(row))),
      entries: await Promise.all(entryRows.map(row => decodeRow<StoredEntry>(row))),
    };
  } finally {
    db.close();
  }
}

/** Replace all three stores in a single atomic transaction after the caller validates and confirms. */
export async function replaceFinanceRecords(records: FinanceRecords): Promise<void> {
  const db = await openDatabase();
  try {
    const key = await writeCipher(db);
    const prepare = async (items: object[]): Promise<object[]> => (key ? Promise.all(items.map(item => encodeRow(key, item))) : items);
    const accounts = await prepare(records.accounts);
    const categories = await prepare(records.categories);
    const entries = await prepare(records.entries);
    const transaction = db.transaction([...STORE_NAMES], "readwrite");
    const completed = transactionComplete(transaction);
    for (const storeName of STORE_NAMES) transaction.objectStore(storeName).clear();
    for (const account of accounts) transaction.objectStore(ACCOUNTS).put(account);
    for (const category of categories) transaction.objectStore(CATEGORIES).put(category);
    for (const entry of entries) transaction.objectStore(ENTRIES).put(entry);
    await completed;
  } finally {
    db.close();
  }
}

export async function requestPersistentStorage(): Promise<boolean | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist || !navigator.storage.persisted) return null;
  try {
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function createAccount(input: NewAccount): Promise<void> {
  await writeRecord(ACCOUNTS, input);
}

export async function updateAccount(input: { id: number; data: NewAccount }): Promise<void> {
  await writeRecord(ACCOUNTS, { ...input.data, id: input.id });
}

export async function deleteAccount(id: number): Promise<void> {
  const db = await openDatabase();
  try {
    const key = await writeCipher(db);
    if (key) {
      // Encrypted rows cannot be inspected inside the transaction, so decide what to delete first.
      const readTx = db.transaction(ENTRIES, "readonly");
      const readDone = transactionComplete(readTx);
      const rows = await requestResult(readTx.objectStore(ENTRIES).getAll() as IDBRequest<unknown[]>);
      await readDone;
      const entries = await Promise.all(rows.map(row => decodeRow<StoredEntry>(row)));
      const doomed = entries.filter(entry => entry.accountId === id).map(entry => entry.id);
      const writeTx = db.transaction([ACCOUNTS, ENTRIES], "readwrite");
      const writeDone = transactionComplete(writeTx);
      writeTx.objectStore(ACCOUNTS).delete(id);
      for (const entryId of doomed) writeTx.objectStore(ENTRIES).delete(entryId);
      await writeDone;
      return;
    }
    const transaction = db.transaction([ACCOUNTS, ENTRIES], "readwrite");
    const completed = transactionComplete(transaction);
    transaction.objectStore(ACCOUNTS).delete(id);
    const entries = transaction.objectStore(ENTRIES).openCursor();
    entries.onsuccess = () => {
      const cursor = entries.result;
      if (!cursor) return;
      if ((cursor.value as StoredEntry).accountId === id) cursor.delete();
      cursor.continue();
    };
    await completed;
  } finally {
    db.close();
  }
}

export async function createCategory(input: NewCategory): Promise<void> {
  await writeRecord(CATEGORIES, input);
}

export async function updateCategory(input: { id: number; data: NewCategory }): Promise<void> {
  await writeRecord(CATEGORIES, { ...input.data, id: input.id });
}

/** Remove a category while keeping its historical activity as uncategorized. */
export async function deleteCategory(id: number): Promise<void> {
  const db = await openDatabase();
  try {
    const key = await writeCipher(db);
    if (key) {
      const readTx = db.transaction(ENTRIES, "readonly");
      const readDone = transactionComplete(readTx);
      const rows = await requestResult(readTx.objectStore(ENTRIES).getAll() as IDBRequest<unknown[]>);
      await readDone;
      const entries = await Promise.all(rows.map(row => decodeRow<StoredEntry>(row)));
      const updated = await Promise.all(entries.filter(entry => entry.categoryId === id).map(entry => encodeRow(key, { ...entry, categoryId: null })));
      const writeTx = db.transaction([CATEGORIES, ENTRIES], "readwrite");
      const writeDone = transactionComplete(writeTx);
      writeTx.objectStore(CATEGORIES).delete(id);
      for (const row of updated) writeTx.objectStore(ENTRIES).put(row);
      await writeDone;
      return;
    }
    const transaction = db.transaction([CATEGORIES, ENTRIES], "readwrite");
    const completed = transactionComplete(transaction);
    transaction.objectStore(CATEGORIES).delete(id);
    const entries = transaction.objectStore(ENTRIES).openCursor();
    entries.onsuccess = () => {
      const cursor = entries.result;
      if (!cursor) return;
      const entry = cursor.value as StoredEntry;
      if (entry.categoryId === id) cursor.update({ ...entry, categoryId: null });
      cursor.continue();
    };
    await completed;
  } finally {
    db.close();
  }
}

export async function createEntry(input: NewEntry): Promise<void> {
  await writeRecord(ENTRIES, input);
}

export async function updateEntry(input: { id: number; data: NewEntry }): Promise<void> {
  await writeRecord(ENTRIES, { ...input.data, id: input.id });
}

export async function deleteEntry(id: number): Promise<void> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction(ENTRIES, "readwrite");
    const completed = transactionComplete(transaction);
    transaction.objectStore(ENTRIES).delete(id);
    await completed;
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------------------------------------
// Optional PIN lock: records are encrypted at rest with a key derived from the PIN.
// Turning it on, off, or changing the PIN rewrites every record in ONE atomic transaction,
// so the data is never left half-encrypted.
// ---------------------------------------------------------------------------------------------

export function isStoreUnlocked(): boolean {
  return activeKey !== null;
}

/** Forgets the key. Nothing readable remains in memory after this. */
export function lockStore(): void {
  activeKey = null;
}

export async function getSecurityStatus(): Promise<SecurityStatus> {
  const db = await openDatabase();
  try {
    const meta = await readSecurityMeta(db);
    return { enabled: meta?.enabled === true, failedAttempts: meta?.failedAttempts ?? 0, lockedUntil: meta?.lockedUntil ?? 0 };
  } finally {
    db.close();
  }
}

async function keyFromPin(meta: SecurityMeta, pin: string): Promise<CryptoKey> {
  if (!meta.kdf || !meta.verifier) throw new Error("PIN lock settings are incomplete.");
  const key = await deriveKey(pin, meta.kdf);
  try {
    if ((await decryptText(key, meta.verifier)) !== VERIFIER_TEXT) throw new WrongPinError();
  } catch (error) {
    if (error instanceof WrongPinError || error instanceof DecryptionError) throw new WrongPinError();
    throw error;
  }
  return key;
}

function waitSecondsAfter(failedAttempts: number): number {
  return Math.min(60 * 2 ** (Math.floor(failedAttempts / FREE_ATTEMPTS) - 1), 3600);
}

async function saveMeta(db: IDBDatabase, meta: SecurityMeta): Promise<void> {
  const transaction = db.transaction(META, "readwrite");
  const completed = transactionComplete(transaction);
  transaction.objectStore(META).put(meta);
  await completed;
}

export async function unlockStore(pin: string, now: number = Date.now()): Promise<UnlockResult> {
  const db = await openDatabase();
  try {
    const meta = await readSecurityMeta(db);
    if (!meta?.enabled) return { ok: true };
    if (now < meta.lockedUntil) return { ok: false, reason: "waiting", lockedUntil: meta.lockedUntil };
    try {
      activeKey = await keyFromPin(meta, pin);
    } catch (error) {
      if (!(error instanceof WrongPinError)) throw error;
      const failedAttempts = meta.failedAttempts + 1;
      const lockedUntil = failedAttempts % FREE_ATTEMPTS === 0 ? now + waitSecondsAfter(failedAttempts) * 1000 : 0;
      await saveMeta(db, { ...meta, failedAttempts, lockedUntil });
      return { ok: false, reason: "wrong", failedAttempts, attemptsLeft: FREE_ATTEMPTS - (failedAttempts % FREE_ATTEMPTS), lockedUntil };
    }
    if (meta.failedAttempts !== 0 || meta.lockedUntil !== 0) await saveMeta(db, { ...meta, failedAttempts: 0, lockedUntil: 0 });
    return { ok: true };
  } finally {
    db.close();
  }
}

async function writeAllRows(db: IDBDatabase, rows: [object[], object[], object[]], meta: SecurityMeta): Promise<void> {
  const transaction = db.transaction([...STORE_NAMES, META], "readwrite");
  const completed = transactionComplete(transaction);
  STORE_NAMES.forEach((name, index) => {
    const store = transaction.objectStore(name);
    store.clear();
    for (const row of rows[index]) store.put(row);
  });
  transaction.objectStore(META).put(meta);
  await completed;
}

/** Encrypts every record with a key made from the PIN and switches the PIN lock on. */
export async function enablePinLock(pin: string): Promise<void> {
  const db = await openDatabase();
  try {
    const current = await readSecurityMeta(db);
    if (current?.enabled) throw new Error("PIN lock is already on.");
    const rawRows = await getRawRows(db);
    if (rawRows.some(rows => rows.some(row => typeof row.enc === "string"))) throw new Error("Stored records are in an unexpected state. Nothing was changed.");
    const kdf = newKdfParams();
    const key = await deriveKey(pin, kdf);
    const verifier = await encryptText(key, VERIFIER_TEXT);
    if ((await decryptText(key, verifier)) !== VERIFIER_TEXT) throw new Error("Encryption self-check failed. Nothing was changed.");
    const encoded = (await Promise.all(rawRows.map(rows => Promise.all(rows.map(row => encodeRow(key, row)))))) as [object[], object[], object[]];
    await writeAllRows(db, encoded, { key: SECURITY_KEY, enabled: true, kdf, verifier, failedAttempts: 0, lockedUntil: 0 });
    activeKey = key;
  } finally {
    db.close();
  }
}

/** Decrypts every record again and switches the PIN lock off. Needs the current PIN. */
export async function disablePinLock(pin: string): Promise<void> {
  const db = await openDatabase();
  try {
    const meta = await readSecurityMeta(db);
    if (!meta?.enabled) return;
    const key = await keyFromPin(meta, pin);
    const rawRows = await getRawRows(db);
    const plain = (await Promise.all(rawRows.map(rows => Promise.all(rows.map(row => decodeRowWith<object>(key, row)))))) as [object[], object[], object[]];
    await writeAllRows(db, plain, { key: SECURITY_KEY, enabled: false, failedAttempts: 0, lockedUntil: 0 });
    activeKey = null;
  } finally {
    db.close();
  }
}

/** Re-encrypts every record under a new PIN. Needs the current PIN. */
export async function changePin(currentPin: string, newPin: string): Promise<void> {
  const db = await openDatabase();
  try {
    const meta = await readSecurityMeta(db);
    if (!meta?.enabled) throw new Error("PIN lock is not on.");
    const oldKey = await keyFromPin(meta, currentPin);
    const rawRows = await getRawRows(db);
    const plain = await Promise.all(rawRows.map(rows => Promise.all(rows.map(row => decodeRowWith<object>(oldKey, row)))));
    const kdf = newKdfParams();
    const newKey = await deriveKey(newPin, kdf);
    const verifier = await encryptText(newKey, VERIFIER_TEXT);
    const encoded = (await Promise.all(plain.map(rows => Promise.all(rows.map(row => encodeRow(newKey, row)))))) as [object[], object[], object[]];
    await writeAllRows(db, encoded, { key: SECURITY_KEY, enabled: true, kdf, verifier, failedAttempts: 0, lockedUntil: 0 });
    activeKey = newKey;
  } finally {
    db.close();
  }
}

/** Last resort when the PIN is forgotten: removes every record and the PIN lock. Restore a backup afterwards. */
export async function eraseAllLocalData(): Promise<void> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction([...STORE_NAMES, META], "readwrite");
    const completed = transactionComplete(transaction);
    for (const name of [...STORE_NAMES, META]) transaction.objectStore(name).clear();
    await completed;
    activeKey = null;
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------------------------------------
// Encrypted backup files
// ---------------------------------------------------------------------------------------------

type EncryptedBackupFile = { format: typeof ENCRYPTED_BACKUP_FORMAT; version: 1; kdf: KdfParams; data: string };

/** With the PIN lock on, wraps the backup text in encryption (same PIN). Otherwise returns it unchanged. */
export async function protectBackupText(text: string): Promise<string> {
  const db = await openDatabase();
  let meta: SecurityMeta | undefined;
  try {
    meta = await readSecurityMeta(db);
  } finally {
    db.close();
  }
  if (!meta?.enabled || !meta.kdf) return text;
  if (!activeKey) throw new StoreLockedError();
  const file: EncryptedBackupFile = { format: ENCRYPTED_BACKUP_FORMAT, version: 1, kdf: meta.kdf, data: await encryptText(activeKey, text) };
  return JSON.stringify(file);
}

function parseEncryptedBackup(text: string): EncryptedBackupFile | null {
  try {
    const parsed = JSON.parse(text) as Partial<EncryptedBackupFile>;
    if (parsed.format !== ENCRYPTED_BACKUP_FORMAT || typeof parsed.data !== "string" || !parsed.kdf) return null;
    if (typeof parsed.kdf.salt !== "string" || typeof parsed.kdf.iterations !== "number") return null;
    return parsed as EncryptedBackupFile;
  } catch {
    return null;
  }
}

export function isEncryptedBackupText(text: string): boolean {
  return parseEncryptedBackup(text) !== null;
}

/** Decrypts an encrypted backup file with the PIN it was made with. Throws WrongPinError if the PIN is wrong. */
export async function decryptBackupText(text: string, pin: string): Promise<string> {
  const file = parseEncryptedBackup(text);
  if (!file) throw new Error("This is not an encrypted Ledgerly backup.");
  const key = await deriveKey(pin, file.kdf);
  try {
    return await decryptText(key, file.data);
  } catch (error) {
    if (error instanceof DecryptionError) throw new WrongPinError();
    throw error;
  }
}

/** Checks a PIN without unlocking or counting a failed attempt. Used before changing the PIN. */
export async function verifyCurrentPin(pin: string): Promise<boolean> {
  const db = await openDatabase();
  try {
    const meta = await readSecurityMeta(db);
    if (!meta?.enabled) return false;
    try {
      await keyFromPin(meta, pin);
      return true;
    } catch (error) {
      if (error instanceof WrongPinError) return false;
      throw error;
    }
  } finally {
    db.close();
  }
}
