import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useSecurity } from "@/components/LockGate";
import { PinPromptDialog, SecurityDialog } from "@/components/SecurityDialog";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Check,
  ChevronRight,
  CloudOff,
  Download,
  FileDown,
  FileSpreadsheet,
  Filter,
  Edit3,
  Landmark,
  LayoutDashboard,
  ListFilter,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Tag,
  Trash2,
  Upload,
  WalletCards,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  createAccount as storeCreateAccount,
  createCategory as storeCreateCategory,
  createEntry as storeCreateEntry,
  deleteAccount as storeDeleteAccount,
  deleteCategory as storeDeleteCategory,
  decryptBackupText,
  deleteEntry as storeDeleteEntry,
  isEncryptedBackupText,
  loadFinanceOverview,
  loadFinanceRecords,
  protectBackupText,
  replaceFinanceRecords,
  requestPersistentStorage,
  updateAccount as storeUpdateAccount,
  updateCategory as storeUpdateCategory,
  updateEntry as storeUpdateEntry,
  type FinanceOverview,
  type NewAccount,
  type NewCategory,
  type NewEntry,
  WrongPinError,
} from "@/lib/deviceStore";
import { parseFinanceBackup, serializeFinanceBackup } from "@/lib/financeBackup";
import { createActivityCsv, EMPTY_ACTIVITY_FILTERS, filterActivityEntries, type ActivityFilters } from "@/lib/activityStatement";
import { createStatementPdf } from "@/lib/statementPdf";
import { clearBackupMark, fingerprintRecords, readBackupMark, saveBackupFile, writeBackupMark, type BackupMark } from "@/lib/backupStatus";
import { formattedAmountCursor, formatGroupedAmount, normalizeAmountInput } from "@/lib/amountInput";
import { toast } from "sonner";

type View = "overview" | "entries" | "accounts" | "categories";
type EntryFlow = "in" | "out";
type EntryType = "statement" | "cash";
type CategoryType = "income" | "expense" | "both";

function handleGroupedAmountChange(event: ChangeEvent<HTMLInputElement>, update: (value: string) => void) {
  const input = event.currentTarget;
  const cursor = input.selectionStart ?? input.value.length;
  const formatted = formatGroupedAmount(input.value);
  const formattedCursor = formattedAmountCursor(input.value, cursor);
  update(formatted);
  requestAnimationFrame(() => input.setSelectionRange(formattedCursor, formattedCursor));
}

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type EntryDraft = {
  id?: number;
  accountId: string;
  categoryId: string;
  entryType: EntryType;
  flow: EntryFlow;
  amount: string;
  entryDate: string;
  description: string;
  remarks: string;
};

type AccountDraft = {
  id?: number;
  name: string;
  institution: string;
  lastFour: string;
  openingBalance: string;
};

type CategoryDraft = {
  id?: number;
  name: string;
  type: CategoryType;
  color: string;
};

const today = new Date().toISOString().slice(0, 10);
const emptyEntry: EntryDraft = {
  accountId: "",
  categoryId: "",
  entryType: "cash",
  flow: "out",
  amount: "",
  entryDate: today,
  description: "",
  remarks: "",
};
const emptyAccount: AccountDraft = {
  name: "",
  institution: "",
  lastFour: "",
  openingBalance: "0",
};
const emptyCategory: CategoryDraft = {
  name: "",
  type: "both",
  color: "#F4B942",
};

const CURRENCY_CODE = "MMK";

function formatAmount(value: number | string) {
  const amount = Number(value || 0);
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function initials(name?: string | null) {
  return (name || "You")
    .split(" ")
    .map(part => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(
    new Date(`${value}T12:00:00`)
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <label className="field-label">{children}</label>;
}

function EmptyState({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-state-icon"><WalletCards size={20} /></div>
      <div>
        <p className="empty-state-title">{title}</p>
        <p className="empty-state-copy">{description}</p>
      </div>
      {action}
    </div>
  );
}

type LocalMutationCallbacks = {
  onSuccess?: () => void;
  onError?: (error: unknown) => void;
};

function useLocalMutation<T>(action: (input: T) => Promise<void>, reload: () => Promise<void>) {
  const [isPending, setIsPending] = useState(false);
  const run = async (input: T) => {
    setIsPending(true);
    try {
      await action(input);
      await reload();
      return true;
    } finally {
      setIsPending(false);
    }
  };
  const mutate = (input: T, callbacks?: LocalMutationCallbacks) => {
    void run(input)
      .then(() => callbacks?.onSuccess?.())
      .catch(error => {
        if (callbacks?.onError) callbacks.onError(error);
        else toast.error(error instanceof Error ? error.message : "Could not save this record on this device.");
      });
  };
  return { isPending, mutate, mutateAsync: run };
}

export default function Home() {
  const [activeView, setActiveView] = useState<View>("overview");
  const [entryDraft, setEntryDraft] = useState<EntryDraft>(emptyEntry);
  const [accountDraft, setAccountDraft] = useState<AccountDraft>(emptyAccount);
  const [categoryDraft, setCategoryDraft] = useState<CategoryDraft>(emptyCategory);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [isOnline, setIsOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  const [overview, setOverview] = useState<FinanceOverview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [activityFilters, setActivityFilters] = useState<ActivityFilters>({ ...EMPTY_ACTIVITY_FILTERS });
  const [backupDialogOpen, setBackupDialogOpen] = useState(false);
  const [isBackupBusy, setIsBackupBusy] = useState(false);
  const [isPdfBusy, setIsPdfBusy] = useState(false);
  const security = useSecurity();
  const [securityOpen, setSecurityOpen] = useState(false);
  const [pendingEncryptedBackup, setPendingEncryptedBackup] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restorePadKey, setRestorePadKey] = useState(0);
  const [isRestoreBusy, setIsRestoreBusy] = useState(false);
  const [isStandalone] = useState(
    () => typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches === true || (navigator as Navigator & { standalone?: boolean }).standalone === true),
  );
  const [backupMark, setBackupMark] = useState<BackupMark | null>(() => readBackupMark());
  const [liveRecords, setLiveRecords] = useState<{ fingerprint: string; hasRecords: boolean } | null>(null);
  useEffect(() => {
    if (!overview) return;
    let cancelled = false;
    void loadFinanceRecords()
      .then(records => {
        if (cancelled) return;
        setLiveRecords({ fingerprint: fingerprintRecords(records), hasRecords: records.accounts.length + records.entries.length > 0 });
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [overview]);
  const needsBackup = Boolean(liveRecords?.hasRecords && backupMark?.fingerprint !== liveRecords.fingerprint);
  const isBackedUp = Boolean(liveRecords?.hasRecords && backupMark && backupMark.fingerprint === liveRecords.fingerprint);
  const backupFileInputRef = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    try {
      const data = await loadFinanceOverview();
      setOverview(data);
      setLoadError(false);
    } catch (error) {
      setLoadError(true);
      throw error;
    }
  };

  const createEntry = useLocalMutation<NewEntry>(storeCreateEntry, refresh);
  const updateEntry = useLocalMutation<{ id: number; data: NewEntry }>(storeUpdateEntry, refresh);
  const createAccount = useLocalMutation<NewAccount>(storeCreateAccount, refresh);
  const updateAccount = useLocalMutation<{ id: number; data: NewAccount }>(storeUpdateAccount, refresh);
  const createCategory = useLocalMutation<NewCategory>(storeCreateCategory, refresh);
  const updateCategory = useLocalMutation<{ id: number; data: NewCategory }>(storeUpdateCategory, refresh);

  useEffect(() => {
    void refresh().catch(error => console.warn("[Local storage] Could not load Ledgerly data", error)).finally(() => setIsLoading(false));
    void requestPersistentStorage().then(persisted => {
      if (persisted === false) console.info("[Local storage] The browser did not grant persistent-storage protection; export backups regularly.");
    });
  }, []);

  const accounts = overview?.accounts ?? [];
  const categories = overview?.categories ?? [];
  const entries = overview?.entries ?? [];
  const filteredEntries = useMemo(() => filterActivityEntries(entries, activityFilters), [entries, activityFilters]);
  const invalidActivityDateRange = Boolean(activityFilters.fromDate && activityFilters.toDate && activityFilters.fromDate > activityFilters.toDate);
  const filteredTotals = useMemo(() => {
    const totalIn = filteredEntries.filter(entry => entry.flow === "in").reduce((sum, entry) => sum + Number(entry.amount), 0);
    const totalOut = filteredEntries.filter(entry => entry.flow === "out").reduce((sum, entry) => sum + Number(entry.amount), 0);
    return { totalIn, totalOut, net: totalIn - totalOut };
  }, [filteredEntries]);

  const totals = useMemo(() => {
    const totalIn = entries.filter(entry => entry.flow === "in").reduce((sum, entry) => sum + Number(entry.amount), 0);
    const totalOut = entries.filter(entry => entry.flow === "out").reduce((sum, entry) => sum + Number(entry.amount), 0);
    const accountBalances = accounts.map(account => {
      const movement = entries
        .filter(entry => entry.accountId === account.id)
        .reduce((sum, entry) => sum + (entry.flow === "in" ? Number(entry.amount) : -Number(entry.amount)), 0);
      return { ...account, balance: Number(account.openingBalance) + movement };
    });
    return { totalIn, totalOut, net: totalIn - totalOut, accountBalances };
  }, [accounts, entries]);

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const exportActivityCsv = () => {
    if (invalidActivityDateRange) return toast.error("Choose a From date that is on or before the To date.");
    const blob = new Blob([createActivityCsv(filteredEntries)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ledgerly-statement-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(`CSV downloaded with ${filteredEntries.length} record${filteredEntries.length === 1 ? "" : "s"}.`);
  };

  const downloadActivityPdf = async () => {
    if (invalidActivityDateRange) return toast.error("Choose a From date that is on or before the To date.");
    if (isPdfBusy) return;
    setIsPdfBusy(true);
    try {
      const { totalIn, totalOut, net: netMovement } = filteredTotals;
      const accountLabel = activityFilters.accountId ? accounts.find(account => String(account.id) === activityFilters.accountId)?.name || "Selected account" : "All accounts";
      const categoryLabel = activityFilters.categoryId === "uncategorized" ? "Uncategorized" : activityFilters.categoryId ? categories.find(category => String(category.id) === activityFilters.categoryId)?.name || "Selected category" : "All categories";
      const directionLabel = activityFilters.direction === "in" ? "Cash in" : activityFilters.direction === "out" ? "Cash out" : "Cash in & out";
      const dateLabel = `${activityFilters.fromDate ? formatDate(activityFilters.fromDate) : "Any date"} – ${activityFilters.toDate ? formatDate(activityFilters.toDate) : "Any date"}`;
      const recordCount = filteredEntries.length;
      const blob = await createStatementPdf({
        title: "Ledgerly statement",
        disclaimer: "Personal ledger · Not an official bank-issued statement",
        generatedAt: `Generated ${new Date().toLocaleString()} · ${recordCount} record${recordCount === 1 ? "" : "s"}`,
        filterSummary: `Account: ${accountLabel} · Category: ${categoryLabel} · Type: ${directionLabel} · Dates: ${dateLabel}`,
        summary: {
          records: String(recordCount),
          cashIn: `${CURRENCY_CODE} ${formatAmount(totalIn)}`,
          cashOut: `${CURRENCY_CODE} ${formatAmount(totalOut)}`,
          net: `${netMovement < 0 ? "−" : ""}${CURRENCY_CODE} ${formatAmount(Math.abs(netMovement))}`,
          netNegative: netMovement < 0,
        },
        rows: filteredEntries.map(entry => ({
          date: formatDate(entry.entryDate),
          description: String(entry.description ?? ""),
          account: entry.accountName || "Unassigned account",
          category: entry.categoryName || "Uncategorized",
          recordType: entry.entryType === "statement" ? "Bank statement" : "Cash movement",
          direction: entry.flow === "in" ? "Cash in" : "Cash out",
          flow: entry.flow,
          amount: `${entry.flow === "in" ? "+" : "−"} ${CURRENCY_CODE} ${formatAmount(entry.amount)}`,
          remarks: entry.remarks || "",
        })),
        footerNote: "Personal records are stored only in this browser on this device.",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `ledgerly-statement-${new Date().toISOString().slice(0, 10)}.pdf`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(`PDF downloaded with ${recordCount} record${recordCount === 1 ? "" : "s"}.`);
    } catch (error) {
      console.error("[Statement] PDF export failed", error);
      toast.error("Could not create the PDF. Please try again.");
    } finally {
      setIsPdfBusy(false);
    }
  };

  const exportFinanceBackup = async () => {
    setIsBackupBusy(true);
    try {
      const records = await loadFinanceRecords();
      const fileName = `ledgerly-backup-${new Date().toISOString().slice(0, 10)}.json`;
      const backupText = await protectBackupText(serializeFinanceBackup(records));
      const isEncrypted = isEncryptedBackupText(backupText);
      const result = await saveBackupFile(backupText, isEncrypted ? fileName.replace(".json", "-encrypted.json") : fileName);
      if (result === "cancelled") return;
      const mark = { at: new Date().toISOString(), fingerprint: fingerprintRecords(records) };
      writeBackupMark(mark);
      setBackupMark(mark);
      toast.success(
        isEncrypted
          ? "Encrypted backup saved. You need your PIN to restore it."
          : result === "shared" ? "Backup saved. Keep the file in Files or iCloud Drive." : "Backup downloaded. Keep the JSON file somewhere safe.",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the local backup.");
    } finally {
      setIsBackupBusy(false);
    }
  };

  const restoreFromText = async (text: string) => {
    setIsBackupBusy(true);
    try {
      const records = parseFinanceBackup(text);
      const recordCount = records.accounts.length + records.categories.length + records.entries.length;
      const confirmed = window.confirm(
        `Restore ${records.accounts.length} account(s), ${records.categories.length} categor${records.categories.length === 1 ? "y" : "ies"}, and ${records.entries.length} activity record(s)?\n\nThis replaces every current local account, category, and activity record on this iPhone. Export a backup first if you want to keep the current ledger. Nothing is uploaded.`
      );
      if (!confirmed) return;
      await replaceFinanceRecords(records);
      await refresh();
      setBackupDialogOpen(false);
      toast.success(`Restored ${recordCount} local record${recordCount === 1 ? "" : "s"} from backup.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not restore this backup. Your current data was not replaced.");
    } finally {
      setIsBackupBusy(false);
    }
  };

  const importFinanceBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error("This backup is larger than the 25 MB import limit.");
      const text = await file.text();
      if (isEncryptedBackupText(text)) {
        setRestoreError(null);
        setRestorePadKey(key => key + 1);
        setPendingEncryptedBackup(text);
        return;
      }
      await restoreFromText(text);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not restore this backup. Your current data was not replaced.");
    } finally {
      input.value = "";
    }
  };

  const unlockEncryptedBackup = async (pin: string) => {
    if (!pendingEncryptedBackup) return;
    setIsRestoreBusy(true);
    setRestoreError(null);
    try {
      const text = await decryptBackupText(pendingEncryptedBackup, pin);
      setPendingEncryptedBackup(null);
      await restoreFromText(text);
    } catch (error) {
      if (error instanceof WrongPinError) {
        setRestoreError("Wrong PIN for this backup.");
        setRestorePadKey(key => key + 1);
      } else {
        setPendingEncryptedBackup(null);
        toast.error(error instanceof Error ? error.message : "Could not open this backup.");
      }
    } finally {
      setIsRestoreBusy(false);
    }
  };

  const confirmLocalDelete = async (message: string, action: () => Promise<void>, successMessage: string, afterDelete?: () => void) => {
    if (!window.confirm(message)) return;
    try {
      await action();
      await refresh();
      afterDelete?.();
      toast.success(successMessage);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete this local record.");
    }
  };

  const deleteEntryRecord = (entry: { id: number; description: string }) => confirmLocalDelete(
    `Delete the activity record “${entry.description}”? This cannot be undone.`,
    () => storeDeleteEntry(entry.id),
    "Activity record deleted.",
    () => { if (entryDraft.id === entry.id) resetEntry(); }
  );

  const deleteAccountRecord = (account: { id: number; name: string }) => {
    const linkedCount = entries.filter(entry => entry.accountId === account.id).length;
    const linkedWarning = linkedCount ? ` This also permanently deletes ${linkedCount} linked activity record${linkedCount === 1 ? "" : "s"}.` : "";
    return confirmLocalDelete(
      `Delete account “${account.name}”?${linkedWarning} Export a backup first if you need to keep these records.`,
      () => storeDeleteAccount(account.id),
      "Account and its linked records deleted.",
      () => {
        if (accountDraft.id === account.id) resetAccount();
        if (entryDraft.accountId === String(account.id)) resetEntry();
      }
    );
  };

  const deleteCategoryRecord = (category: { id: number; name: string }) => confirmLocalDelete(
    `Delete category “${category.name}”? Its activity will be kept and moved to Uncategorized.`,
    () => storeDeleteCategory(category.id),
    "Category deleted. Activity records were kept as uncategorized.",
    () => { if (categoryDraft.id === category.id) resetCategory(); }
  );

  const handleInstall = async () => {
    if (!installPrompt) {
      toast.info("Use your browser menu and choose Add to Home Screen to install Ledgerly.");
      return;
    }
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === "accepted") toast.success("Ledgerly is ready on your home screen.");
    setInstallPrompt(null);
  };

  const resetEntry = () => setEntryDraft({ ...emptyEntry, accountId: accounts[0] ? String(accounts[0].id) : "" });
  const resetAccount = () => setAccountDraft(emptyAccount);
  const resetCategory = () => setCategoryDraft(emptyCategory);

  const handleEntrySubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!entryDraft.accountId) return toast.error("Add a bank account before recording a transaction.");
    const cleanAmount = normalizeAmountInput(entryDraft.amount);
    if (!cleanAmount || !Number.isFinite(Number(cleanAmount)) || Number(cleanAmount) <= 0) return toast.error("Enter an amount greater than zero.");
    const payload = {
      accountId: Number(entryDraft.accountId),
      categoryId: entryDraft.categoryId ? Number(entryDraft.categoryId) : null,
      entryType: entryDraft.entryType,
      flow: entryDraft.flow,
      amount: cleanAmount,
      entryDate: entryDraft.entryDate,
      description: entryDraft.description.trim(),
      remarks: entryDraft.remarks.trim() || null,
    };
    if (!payload.description) return toast.error("Add a short description for this record.");

    const onSuccess = () => {
      toast.success(entryDraft.id ? "Record updated on this device." : "Record saved on this device.");
      resetEntry();
    };
    if (entryDraft.id) updateEntry.mutate({ id: entryDraft.id, data: payload }, { onSuccess });
    else createEntry.mutate(payload, { onSuccess });
  };

  const handleAccountSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!accountDraft.name.trim() || !accountDraft.institution.trim()) return toast.error("Add an account name and institution.");
    const openingBalance = normalizeAmountInput(accountDraft.openingBalance || "0");
    if (!openingBalance || !Number.isFinite(Number(openingBalance)) || Number(openingBalance) < 0) return toast.error("Enter a valid opening balance of zero or more.");
    const payload = {
      name: accountDraft.name.trim(),
      institution: accountDraft.institution.trim(),
      lastFour: accountDraft.lastFour.trim() || null,
      openingBalance,
    };
    const onSuccess = () => {
      toast.success(accountDraft.id ? "Bank account updated on this device." : "Bank account saved on this device.");
      resetAccount();
    };
    if (accountDraft.id) updateAccount.mutate({ id: accountDraft.id, data: payload }, { onSuccess });
    else createAccount.mutate(payload, { onSuccess });
  };

  const handleCategorySubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!categoryDraft.name.trim()) return toast.error("Name this category first.");
    const payload = { ...categoryDraft, name: categoryDraft.name.trim() };
    const onSuccess = () => {
      toast.success(categoryDraft.id ? "Category updated on this device." : "Category saved on this device.");
      resetCategory();
    };
    if (categoryDraft.id) updateCategory.mutate({ id: categoryDraft.id, data: payload }, { onSuccess });
    else createCategory.mutate(payload, { onSuccess });
  };

  if (isLoading) {
    return <div className="app-loading"><RefreshCw className="spin" size={22} /><span>Loading your on-device ledger…</span></div>;
  }

  const navItems: { id: View; label: string; icon: typeof LayoutDashboard }[] = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "entries", label: "Activity", icon: ListFilter },
    { id: "accounts", label: "Accounts", icon: Landmark },
    { id: "categories", label: "Categories", icon: Tag },
  ];

  const renderEntryForm = () => {
    const isSaving = createEntry.isPending || updateEntry.isPending;
    const compatibleCategories = categories.filter(category => category.type === "both" || (entryDraft.flow === "in" ? category.type === "income" : category.type === "expense"));
    return (
      <Card className="composer-card" id="entry-form">
        <CardHeader className="composer-header">
          <div><div className="eyebrow">{entryDraft.id ? "EDIT RECORD" : "QUICK CAPTURE"}</div><CardTitle>{entryDraft.id ? "Update movement" : "Add a transaction"}</CardTitle></div>
          {entryDraft.id && <Button variant="ghost" size="icon" onClick={resetEntry} aria-label="Cancel editing"><X size={18} /></Button>}
        </CardHeader>
        <CardContent>
          <form className="form-stack" onSubmit={handleEntrySubmit}>
            <div className="segmented-control">
              <button type="button" className={entryDraft.entryType === "cash" ? "selected" : ""} onClick={() => setEntryDraft(prev => ({ ...prev, entryType: "cash" }))}><Banknote size={15} /> Cash movement</button>
              <button type="button" className={entryDraft.entryType === "statement" ? "selected" : ""} onClick={() => setEntryDraft(prev => ({ ...prev, entryType: "statement" }))}><Landmark size={15} /> Bank statement</button>
            </div>
            <div className="flow-toggle">
              <button type="button" className={entryDraft.flow === "in" ? "in selected" : "in"} onClick={() => setEntryDraft(prev => ({ ...prev, flow: "in", categoryId: "" }))}><ArrowDownLeft size={16} /> Cash in</button>
              <button type="button" className={entryDraft.flow === "out" ? "out selected" : "out"} onClick={() => setEntryDraft(prev => ({ ...prev, flow: "out", categoryId: "" }))}><ArrowUpRight size={16} /> Cash out</button>
            </div>
            <div className="form-grid two">
              <div><FieldLabel>Amount</FieldLabel><div className="amount-input"><span>MMK</span><input required aria-label="Cash amount" inputMode="decimal" type="text" placeholder="0.00" value={formatGroupedAmount(entryDraft.amount)} onChange={event => handleGroupedAmountChange(event, value => setEntryDraft(prev => ({ ...prev, amount: value })))} /></div></div>
              <div><FieldLabel>Date</FieldLabel><input required className="field-input" type="date" value={entryDraft.entryDate} onChange={event => setEntryDraft(prev => ({ ...prev, entryDate: event.target.value }))} /></div>
            </div>
            <div className="form-grid two">
              <div><FieldLabel>Bank account</FieldLabel><select required className="field-select" value={entryDraft.accountId} onChange={event => setEntryDraft(prev => ({ ...prev, accountId: event.target.value }))}><option value="">Select account</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name} · {account.institution}</option>)}</select></div>
              <div><FieldLabel>Category</FieldLabel><select className="field-select" value={entryDraft.categoryId} onChange={event => setEntryDraft(prev => ({ ...prev, categoryId: event.target.value }))}><option value="">Uncategorized</option>{compatibleCategories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>
            </div>
            <div><FieldLabel>{entryDraft.entryType === "statement" ? "Statement description" : "What was this for?"}</FieldLabel><input required className="field-input" placeholder={entryDraft.entryType === "statement" ? "e.g. ATM withdrawal, salary credit" : "e.g. Lunch, freelance payment"} value={entryDraft.description} onChange={event => setEntryDraft(prev => ({ ...prev, description: event.target.value }))} /></div>
            <div><FieldLabel>Remarks <span className="optional">OPTIONAL</span></FieldLabel><textarea className="field-input field-textarea" rows={3} placeholder="Add context for your future self…" value={entryDraft.remarks} onChange={event => setEntryDraft(prev => ({ ...prev, remarks: event.target.value }))} /></div>
            <Button type="submit" className="wide-button" disabled={isSaving || accounts.length === 0}>{isSaving ? <RefreshCw className="spin" size={16} /> : <Plus size={17} />}{entryDraft.id ? "Update record" : "Save record"}</Button>
            {accounts.length === 0 && <p className="form-hint">Add a bank account first, then you can assign records to it.</p>}
          </form>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="app-shell">
      <aside className="desktop-rail">
        <div className="rail-brand"><div className="brand-mark"><Landmark size={18} /></div><span>LEDGERLY</span></div>
        <div className="rail-section-label">WORKSPACE</div>
        <nav className="rail-nav">{navItems.map(item => { const Icon = item.icon; return <button key={item.id} className={activeView === item.id ? "active" : ""} onClick={() => setActiveView(item.id)}><Icon size={17} /><span>{item.label}</span>{activeView === item.id && <ChevronRight className="nav-arrow" size={15} />}</button>; })}</nav>
        <div className="rail-spacer" />
        <div className="rail-status"><span className={isOnline ? "status-dot online" : "status-dot"} />{isOnline ? "DEVICE STORAGE" : "OFFLINE MODE"}<span className="status-line" /></div>
        <div className="rail-account"><span className="avatar"><ShieldCheck size={15} /></span><span className="account-copy"><strong>On this device</strong><small>Private browser storage</small></span></div>
      </aside>

      <main className="main-canvas">
        <header className="topbar">
          <div className="mobile-brand">
            <div className="brand-mark"><Landmark size={17} /></div>
            <span>LEDGERLY</span>
          </div>
          <div className="topbar-meta">
            <span className={isOnline ? "online-label" : "offline-label"}>
              {isOnline ? <Check size={13} /> : <CloudOff size={13} />}
              {isOnline ? "SAVED ON THIS DEVICE" : "OFFLINE · LOCAL DATA"}
            </span>
            {!isStandalone && (
              <Button variant="outline" size="sm" className="install-app-button" onClick={handleInstall}>
                <Download size={15} /> Install app
              </Button>
            )}

          </div>
        </header>
        <div className="mobile-nav">{navItems.map(item => { const Icon = item.icon; return <button key={item.id} className={activeView === item.id ? "active" : ""} onClick={() => setActiveView(item.id)}><Icon size={17} /><span>{item.label}</span></button>; })}</div>

        <div className="page-wrap">
          <section className="page-heading"><div><p className="eyebrow">PERSONAL FINANCE / {new Intl.DateTimeFormat("en", { month: "short", year: "numeric" }).format(new Date()).toUpperCase()}</p><h1>{activeView === "overview" ? "PW9 Bank Accounts Balance" : activeView === "entries" ? "Transactions & statement" : activeView === "accounts" ? "Bank accounts" : "Categories"}</h1><p className="heading-copy">{activeView === "overview" ? "A clean read on where your money stands today." : activeView === "entries" ? "Review the records you entered. This personal ledger is not an official bank-issued statement." : activeView === "accounts" ? "Keep every individual account visible and assignable." : "Make your own language for cash in and cash out."}</p><p className="local-data-note"><ShieldCheck size={13} /> Records stay in this browser only. No cross-device sync; clearing browser site data may erase them.</p></div><div className="heading-actions"><div className="action-stack"><Button variant="outline" size="sm" onClick={() => setBackupDialogOpen(true)} aria-label="Open backup and restore"><FileDown size={15} /> Backup</Button><Button variant="outline" size="sm" onClick={() => setSecurityOpen(true)} aria-label="PIN lock"><Lock size={15} /> {security.enabled ? "PIN lock on" : "PIN lock"}</Button></div><Button size="sm" onClick={() => { setActiveView("entries"); resetEntry(); document.getElementById("entry-form")?.scrollIntoView({ behavior: "smooth" }); }}><Plus size={15} /> Add record</Button></div></section>

          {loadError && !overview && <div className="error-strip">This browser could not open local storage. Check browser storage settings, then reload. <button onClick={() => { void refresh().catch(() => undefined); }}>Try again</button></div>}

          {needsBackup && <div className="backup-banner" role="status"><span>{backupMark ? "You have changes that are not backed up yet." : "No backup yet. Your records exist only on this phone."}</span><Button size="sm" onClick={() => void exportFinanceBackup()} disabled={isBackupBusy}><FileDown size={15} /> Save backup</Button></div>}
          {isBackedUp && backupMark && <div className="backup-banner ok" role="status"><span>Backed up · {new Date(backupMark.at).toLocaleString()}</span></div>}

          {activeView === "overview" && <>
            <section className="overview-balance-section">
              <Card className="overview-balance-card">
                <CardContent>
                  <div className="overview-balance-top"><div><span className="overview-kicker">TOTAL BALANCE</span><p className="overview-balance-caption">Your money recorded on this device</p></div><span className="overview-balance-icon"><span className="overview-balance-currency">MMK</span></span></div>
                  <div className="overview-balance-value">MMK {formatAmount(totals.accountBalances.reduce((sum, account) => sum + account.balance, 0))}</div>
                  <div className="overview-balance-foot">{accounts.length} account{accounts.length === 1 ? "" : "s"} included in your total</div>
                </CardContent>
              </Card>
              <div className="overview-flow-grid">
                <Card className="overview-flow-card income-card"><CardContent><div className="overview-flow-heading"><span className="overview-flow-icon"><ArrowDownLeft size={18} /></span><span>INCOME</span></div><div className="overview-flow-value">MMK {formatAmount(totals.totalIn)}</div><p>Recorded money in</p></CardContent></Card>
                <Card className="overview-flow-card expense-card"><CardContent><div className="overview-flow-heading"><span className="overview-flow-icon"><ArrowUpRight size={18} /></span><span>EXPENSES</span></div><div className="overview-flow-value">MMK {formatAmount(totals.totalOut)}</div><p>Recorded money out</p></CardContent></Card>
              </div>
            </section>

            <Card className="panel-card overview-accounts-card">
              <CardHeader className="panel-heading"><div><div className="eyebrow">YOUR MONEY, ACCOUNT BY ACCOUNT</div><CardTitle>Individual account balances</CardTitle></div><button className="text-action" onClick={() => setActiveView("accounts")}>Manage accounts <ChevronRight size={14} /></button></CardHeader>
              <CardContent className="flush-content">{accounts.length === 0 ? <EmptyState title="No accounts yet" description="Add your first bank or cash account to see its balance here." action={<Button size="sm" onClick={() => setActiveView("accounts")}><Plus size={14} /> Add account</Button>} /> : <div className="overview-account-grid">{totals.accountBalances.map(account => <div className="overview-account-item" key={account.id}><span className="overview-account-icon"><Landmark size={18} /></span><span className="overview-account-details"><strong>{account.name}</strong><small>{account.institution}{account.lastFour ? ` ··${account.lastFour}` : ""}</small></span><strong className="overview-account-amount">MMK {formatAmount(account.balance)}</strong></div>)}</div>}</CardContent>
            </Card>

            <section className="dashboard-grid overview-lower-grid">
              <div className="dashboard-main">
                <Card className="panel-card">
                  <CardHeader className="panel-heading"><div><div className="eyebrow">LATEST SIGNALS</div><CardTitle>Recent activity</CardTitle></div><button className="text-action" onClick={() => setActiveView("entries")}>View all <ChevronRight size={14} /></button></CardHeader>
                  <CardContent className="flush-content">
                    {entries.length === 0 ? <EmptyState title="Your timeline is clear" description="Add a bank account, then capture your first statement or cash movement." action={<Button size="sm" onClick={() => setActiveView("accounts")}><Plus size={14} /> Add account</Button>} /> : (
                      <div className="entry-list">{entries.slice(0, 6).map(entry => <EntryRow key={entry.id} entry={entry} onEdit={() => { setEntryDraft({ id: entry.id, accountId: String(entry.accountId), categoryId: entry.categoryId ? String(entry.categoryId) : "", entryType: entry.entryType, flow: entry.flow, amount: String(entry.amount), entryDate: entry.entryDate, description: entry.description, remarks: entry.remarks || "" }); setActiveView("entries"); setTimeout(() => document.getElementById("entry-form")?.scrollIntoView({ behavior: "smooth" }), 50); }} onDelete={() => void deleteEntryRecord(entry)} />)}</div>
                    )}
                  </CardContent>
                </Card>
              </div>
              <div className="dashboard-side">{renderEntryForm()}</div>
            </section>
          </>}

          {activeView === "entries" && (
            <>
              <Card className="panel-card statement-card">
                <CardHeader className="panel-heading statement-heading">
                  <div className="statement-heading-main">
                    <span className="statement-icon"><FileDown size={19} /></span>
                    <div><div className="eyebrow">STATEMENT VIEW</div><CardTitle>Personal ledger statement</CardTitle><p className="statement-disclaimer">Your personal records · Not an official bank-issued statement</p></div>
                  </div>
                </CardHeader>
                <CardContent className="statement-content">
                  <div className="statement-export-actions">
                    <Button variant="outline" onClick={exportActivityCsv} disabled={invalidActivityDateRange}><FileSpreadsheet size={17} /> Export CSV</Button>
                    <Button variant="outline" onClick={() => void downloadActivityPdf()} disabled={invalidActivityDateRange || isPdfBusy}><FileDown size={17} /> {isPdfBusy ? "Creating PDF…" : "Download PDF"}</Button>
                  </div>
                  <div className="statement-summary">
                    <span>{filteredEntries.length} record{filteredEntries.length === 1 ? "" : "s"}</span>
                    <span>Net movement <strong className={filteredTotals.net < 0 ? "negative" : ""}>{filteredTotals.net < 0 ? "−" : ""}MMK {formatAmount(Math.abs(filteredTotals.net))}</strong></span>
                  </div>
                </CardContent>
              </Card>

              <Card className="panel-card statement-filter-card">
                <CardHeader className="panel-heading statement-filter-heading">
                  <div className="filter-title"><Filter size={16} /><CardTitle>Filter statement</CardTitle></div>
                  <button type="button" className="text-action" onClick={() => setActivityFilters({ ...EMPTY_ACTIVITY_FILTERS })}>Clear filters</button>
                </CardHeader>
                <CardContent className="activity-filter-grid">
                  <div><FieldLabel>Account</FieldLabel><select className="field-select" value={activityFilters.accountId} onChange={event => setActivityFilters(current => ({ ...current, accountId: event.target.value }))}><option value="">All accounts</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name}{account.institution ? ` · ${account.institution}` : ""}</option>)}</select></div>
                  <div><FieldLabel>Type</FieldLabel><select className="field-select" value={activityFilters.direction} onChange={event => setActivityFilters(current => ({ ...current, direction: event.target.value as ActivityFilters["direction"] }))}><option value="all">Cash in &amp; out</option><option value="in">Cash in</option><option value="out">Cash out</option></select></div>
                  <div><FieldLabel>Category</FieldLabel><select className="field-select" value={activityFilters.categoryId} onChange={event => setActivityFilters(current => ({ ...current, categoryId: event.target.value }))}><option value="">All categories</option><option value="uncategorized">Uncategorized</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>
                  <div><FieldLabel>From</FieldLabel><input className="field-input activity-date-input" aria-label="From date" type="date" value={activityFilters.fromDate} max={activityFilters.toDate || undefined} onChange={event => setActivityFilters(current => ({ ...current, fromDate: event.target.value }))} /></div>
                  <div><FieldLabel>To</FieldLabel><input className="field-input activity-date-input" aria-label="To date" type="date" value={activityFilters.toDate} min={activityFilters.fromDate || undefined} onChange={event => setActivityFilters(current => ({ ...current, toDate: event.target.value }))} /></div>
                  {invalidActivityDateRange && <p className="activity-filter-error" role="alert">The From date must be on or before the To date.</p>}
                </CardContent>
              </Card>

              <section className="content-grid activity-results-grid">
                <div className="content-main">
                  <Card className="panel-card">
                    <CardHeader className="panel-heading">
                      <div><div className="eyebrow">{activityFilters.accountId ? accounts.find(account => String(account.id) === activityFilters.accountId)?.name.toUpperCase() || "SELECTED ACCOUNT" : "ALL ACCOUNTS"}</div><CardTitle>Recorded activity</CardTitle></div>
                      <div className="entry-count">{filteredEntries.length} ROW{filteredEntries.length === 1 ? "" : "S"}</div>
                    </CardHeader>
                    <CardContent className="flush-content">
                      {filteredEntries.length === 0 ? <EmptyState title={entries.length === 0 ? "No activity recorded" : "No records match these filters"} description={entries.length === 0 ? "Use the capture panel to add a bank statement or cash movement." : "Try another account, category, direction, or date range."} /> : (
                        <div className="entry-list">{filteredEntries.map(entry => <EntryRow key={entry.id} entry={entry} onEdit={() => setEntryDraft({ id: entry.id, accountId: String(entry.accountId), categoryId: entry.categoryId ? String(entry.categoryId) : "", entryType: entry.entryType, flow: entry.flow, amount: String(entry.amount), entryDate: entry.entryDate, description: entry.description, remarks: entry.remarks || "" })} onDelete={() => void deleteEntryRecord(entry)} />)}</div>
                      )}
                    </CardContent>
                  </Card>
                </div>
                <div className="content-side">{renderEntryForm()}</div>
              </section>
            </>
          )}

          {activeView === "accounts" && <section className="content-grid"><div className="content-main"><Card className="panel-card"><CardHeader className="panel-heading"><div><div className="eyebrow">LOCAL ACCOUNTS</div><CardTitle>Every bank in one view</CardTitle></div><div className="entry-count">{accounts.length} ACCOUNT{accounts.length === 1 ? "" : "S"}</div></CardHeader><CardContent className="flush-content">{accounts.length === 0 ? <EmptyState title="Start with an account" description="Add your current or savings account so every future record has a home." /> : <div className="account-cards">{totals.accountBalances.map(account => <div className="account-card" key={account.id}><div className="account-card-top"><span className="account-icon large"><Landmark size={19} /></span><div className="account-card-actions"><button className="icon-button" aria-label={`Edit ${account.name}`} onClick={() => setAccountDraft({ id: account.id, name: account.name, institution: account.institution, lastFour: account.lastFour || "", openingBalance: String(account.openingBalance) })}><Edit3 size={15} /></button><button className="icon-button delete-action" aria-label={`Delete ${account.name}`} onClick={() => void deleteAccountRecord(account)}><Trash2 size={15} /></button></div></div><div className="account-card-name">{account.name}</div><div className="account-card-institution">{account.institution}{account.lastFour ? ` ··${account.lastFour}` : ""}</div><div className="account-card-balance">MMK {formatAmount(account.balance)}</div><div className="account-card-foot"><span>Opening balance</span><span>MMK {formatAmount(account.openingBalance)}</span></div></div>)}</div>}</CardContent></Card></div><div className="content-side"><AccountForm draft={accountDraft} setDraft={setAccountDraft} onSubmit={handleAccountSubmit} onCancel={resetAccount} saving={createAccount.isPending || updateAccount.isPending} /></div></section>}

          {activeView === "categories" && <section className="content-grid"><div className="content-main"><Card className="panel-card"><CardHeader className="panel-heading"><div><div className="eyebrow">YOUR VOCABULARY</div><CardTitle>Categories</CardTitle></div><div className="entry-count">{categories.length} TAG{categories.length === 1 ? "" : "S"}</div></CardHeader><CardContent className="flush-content"><div className="category-list">{categories.map(category => <div className="category-row" key={category.id}><span className="category-dot" style={{ background: category.color }} /><span className="category-name">{category.name}</span><span className={`category-type ${category.type}`}>{category.type === "both" ? "IN + OUT" : category.type.toUpperCase()}</span><button className="icon-button" onClick={() => setCategoryDraft({ id: category.id, name: category.name, type: category.type, color: category.color })} aria-label={`Edit ${category.name}`}><Edit3 size={15} /></button><button className="icon-button delete-action" onClick={() => void deleteCategoryRecord(category)} aria-label={`Delete ${category.name}`}><Trash2 size={15} /></button></div>)}</div></CardContent></Card></div><div className="content-side"><CategoryForm draft={categoryDraft} setDraft={setCategoryDraft} onSubmit={handleCategorySubmit} onCancel={resetCategory} saving={createCategory.isPending || updateCategory.isPending} /></div></section>}
        </div>
      </main>
      {backupDialogOpen && <div className="backup-dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !isBackupBusy) setBackupDialogOpen(false); }}><section className="backup-dialog" role="dialog" aria-modal="true" aria-labelledby="backup-dialog-title"><div className="backup-dialog-heading"><span className="backup-dialog-icon"><ShieldCheck size={18} /></span><div><p className="eyebrow">ON-DEVICE DATA</p><h2 id="backup-dialog-title">Backup &amp; restore</h2></div><button type="button" className="icon-button" aria-label="Close backup and restore" disabled={isBackupBusy} onClick={() => setBackupDialogOpen(false)}><X size={17} /></button></div><p className="backup-dialog-copy">Export a portable JSON backup of your accounts, categories, and activity. It is saved by your browser and is never uploaded by Ledgerly.</p><div className="backup-dialog-actions"><Button onClick={() => void exportFinanceBackup()} disabled={isBackupBusy}><FileDown size={16} /> Save backup</Button><Button variant="outline" onClick={() => backupFileInputRef.current?.click()} disabled={isBackupBusy}><Upload size={16} /> Import &amp; restore</Button></div><p className="backup-dialog-warning">Restoring replaces all current local records after a confirmation. Export a backup first if you want to keep them.</p><input ref={backupFileInputRef} className="backup-file-input" type="file" accept=".json,application/json" aria-label="Choose Ledgerly JSON backup" onChange={event => void importFinanceBackup(event)} />{isBackupBusy && <p className="backup-dialog-progress">Working with your local backup…</p>}</section></div>}
      <SecurityDialog
        open={securityOpen}
        onClose={() => setSecurityOpen(false)}
        hasRecords={Boolean(liveRecords?.hasRecords)}
        isBackedUp={isBackedUp}
        isBackupBusy={isBackupBusy}
        onSaveBackup={exportFinanceBackup}
        onSecurityChanged={() => { clearBackupMark(); setBackupMark(null); }}
      />
      <PinPromptDialog
        open={pendingEncryptedBackup !== null}
        title="Enter the backup's PIN"
        hint="This backup is encrypted. Enter the PIN it was made with."
        error={restoreError}
        busy={isRestoreBusy}
        resetKey={restorePadKey}
        onSubmit={pin => void unlockEncryptedBackup(pin)}
        onCancel={() => setPendingEncryptedBackup(null)}
      />
    </div>
  );
}

function EntryRow({ entry, onEdit, onDelete }: { entry: { id: number; accountName: string | null; categoryName: string | null; categoryColor: string | null; entryType: EntryType; flow: EntryFlow; amount: string; entryDate: string; description: string; remarks: string | null }; onEdit: () => void; onDelete: () => void }) {
  return <div className="entry-row"><span className={`entry-icon ${entry.flow}`}><>{entry.flow === "in" ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}</></span><span className="entry-info"><strong>{entry.description}</strong><small>{entry.accountName || "Unassigned account"} · {entry.categoryName || "Uncategorized"} · {entry.entryType === "statement" ? "Statement" : "Cash"}</small></span><span className="entry-date">{formatDate(entry.entryDate)}</span><strong className={`entry-amount ${entry.flow}`}>{entry.flow === "in" ? "+" : "−"}MMK {formatAmount(entry.amount)}</strong><span className="entry-row-actions"><button className="icon-button edit-entry" onClick={onEdit} aria-label={`Edit ${entry.description}`}><Edit3 size={14} /></button><button className="icon-button delete-action" onClick={onDelete} aria-label={`Delete ${entry.description}`}><Trash2 size={14} /></button></span></div>;
}

function AccountForm({ draft, setDraft, onSubmit, onCancel, saving }: { draft: AccountDraft; setDraft: (value: AccountDraft) => void; onSubmit: (event: FormEvent) => void; onCancel: () => void; saving: boolean }) {
  return <Card className="composer-card"><CardHeader className="composer-header"><div><div className="eyebrow">{draft.id ? "EDIT ACCOUNT" : "NEW ACCOUNT"}</div><CardTitle>{draft.id ? "Update account" : "Add bank account"}</CardTitle></div>{draft.id && <Button variant="ghost" size="icon" onClick={onCancel}><X size={18} /></Button>}</CardHeader><CardContent><form className="form-stack" onSubmit={onSubmit}><div><FieldLabel>Account name</FieldLabel><input required className="field-input" placeholder="e.g. Daily spending" value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></div><div><FieldLabel>Bank or institution</FieldLabel><input required className="field-input" placeholder="e.g. Metro Bank" value={draft.institution} onChange={event => setDraft({ ...draft, institution: event.target.value })} /></div><div className="form-grid two"><div><FieldLabel>Last 4 digits <span className="optional">OPTIONAL</span></FieldLabel><input className="field-input" inputMode="numeric" maxLength={4} placeholder="4821" value={draft.lastFour} onChange={event => setDraft({ ...draft, lastFour: event.target.value.replace(/\D/g, "").slice(0, 4) })} /></div><div><FieldLabel>Opening balance</FieldLabel><input required aria-label="Opening balance" className="field-input" inputMode="decimal" type="text" value={formatGroupedAmount(draft.openingBalance)} onChange={event => handleGroupedAmountChange(event, value => setDraft({ ...draft, openingBalance: value }))} /></div></div><Button type="submit" className="wide-button" disabled={saving}>{saving ? <RefreshCw className="spin" size={16} /> : <Plus size={17} />}{draft.id ? "Update account" : "Save account"}</Button></form></CardContent></Card>;
}

function CategoryForm({ draft, setDraft, onSubmit, onCancel, saving }: { draft: CategoryDraft; setDraft: (value: CategoryDraft) => void; onSubmit: (event: FormEvent) => void; onCancel: () => void; saving: boolean }) {
  return <Card className="composer-card"><CardHeader className="composer-header"><div><div className="eyebrow">{draft.id ? "EDIT CATEGORY" : "NEW CATEGORY"}</div><CardTitle>{draft.id ? "Update category" : "Add category"}</CardTitle></div>{draft.id && <Button variant="ghost" size="icon" onClick={onCancel}><X size={18} /></Button>}</CardHeader><CardContent><form className="form-stack" onSubmit={onSubmit}><div><FieldLabel>Category name</FieldLabel><input required className="field-input" placeholder="e.g. Subscriptions" value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></div><div><FieldLabel>Used for</FieldLabel><select className="field-select" value={draft.type} onChange={event => setDraft({ ...draft, type: event.target.value as CategoryType })}><option value="both">Cash in + cash out</option><option value="income">Cash in only</option><option value="expense">Cash out only</option></select></div><div><FieldLabel>Accent color</FieldLabel><div className="color-row"><input className="color-input" type="color" value={draft.color} onChange={event => setDraft({ ...draft, color: event.target.value })} /><span>{draft.color}</span></div></div><Button type="submit" className="wide-button" disabled={saving}>{saving ? <RefreshCw className="spin" size={16} /> : <Plus size={17} />}{draft.id ? "Update category" : "Save category"}</Button></form></CardContent></Card>;
}
