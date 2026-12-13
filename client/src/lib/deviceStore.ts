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
// upgraded in place; no application update calls deleteDatabase() or clears stores.
const DATABASE_NAME = "ledgerly-device-data";
const DATABASE_VERSION = 1;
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
    };
    request.onsuccess = () => resolve(request.result);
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

async function readAll<T>(storeName: string): Promise<T[]> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction(storeName, "readonly");
    const completed = transactionComplete(transaction);
    const result = await requestResult(transaction.objectStore(storeName).getAll() as IDBRequest<T[]>);
    await completed;
    return result;
  } finally {
    db.close();
  }
}

async function writeRecord(storeName: string, value: object): Promise<number> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction(storeName, "readwrite");
    const completed = transactionComplete(transaction);
    const id = await requestResult(transaction.objectStore(storeName).put(value));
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
    const accountsRequest = transaction.objectStore(ACCOUNTS).getAll() as IDBRequest<Account[]>;
    const categoriesRequest = transaction.objectStore(CATEGORIES).getAll() as IDBRequest<Category[]>;
    const entriesRequest = transaction.objectStore(ENTRIES).getAll() as IDBRequest<StoredEntry[]>;
    const [accounts, categories, entries] = await Promise.all([
      requestResult(accountsRequest),
      requestResult(categoriesRequest),
      requestResult(entriesRequest),
    ]);
    await completed;
    return { accounts, categories, entries };
  } finally {
    db.close();
  }
}

/** Replace all three stores in a single atomic transaction after the caller validates and confirms. */
export async function replaceFinanceRecords(records: FinanceRecords): Promise<void> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction([...STORE_NAMES], "readwrite");
    const completed = transactionComplete(transaction);
    for (const storeName of STORE_NAMES) transaction.objectStore(storeName).clear();
    for (const account of records.accounts) transaction.objectStore(ACCOUNTS).put(account);
    for (const category of records.categories) transaction.objectStore(CATEGORIES).put(category);
    for (const entry of records.entries) transaction.objectStore(ENTRIES).put(entry);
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
