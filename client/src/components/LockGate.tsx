import { Landmark } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PinPad } from "@/components/PinPad";
import { clearBackupMark } from "@/lib/backupStatus";
import { eraseAllLocalData, getSecurityStatus, isStoreUnlocked, lockStore, unlockStore } from "@/lib/deviceStore";

/** The app locks again after this long in the background. */
const AUTO_LOCK_MS = 60_000;

type SecurityContextValue = {
  /** True when the PIN lock is switched on. */
  enabled: boolean;
  /** Locks immediately. Does nothing when the PIN lock is off. */
  lockNow: () => void;
  /** Re-reads the PIN lock state after it was turned on, off or changed. */
  refresh: () => Promise<void>;
};

const SecurityContext = createContext<SecurityContextValue>({ enabled: false, lockNow: () => undefined, refresh: async () => undefined });

export function useSecurity(): SecurityContextValue {
  return useContext(SecurityContext);
}

type Phase = "checking" | "locked" | "unlocked";

/** Shows the PIN screen instead of the app while the PIN lock is on and the app is locked. */
export function LockGate({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>("checking");
  const [enabled, setEnabled] = useState(false);
  const enabledRef = useRef(false);
  const hiddenAt = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    try {
      const status = await getSecurityStatus();
      enabledRef.current = status.enabled;
      setEnabled(status.enabled);
      setPhase(status.enabled && !isStoreUnlocked() ? "locked" : "unlocked");
    } catch {
      // If the lock state cannot be read, show the app. Encrypted records stay unreadable without the PIN anyway.
      enabledRef.current = false;
      setEnabled(false);
      setPhase("unlocked");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const lockNow = useCallback(() => {
    if (!enabledRef.current) return;
    lockStore();
    setPhase("locked");
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt.current = Date.now();
        return;
      }
      const since = hiddenAt.current;
      hiddenAt.current = null;
      if (since !== null && Date.now() - since > AUTO_LOCK_MS) lockNow();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [enabled, lockNow]);

  const value = useMemo(() => ({ enabled, lockNow, refresh }), [enabled, lockNow, refresh]);

  if (phase === "checking") return <div className="lock-screen" aria-busy="true" />;
  if (phase === "locked") return <LockScreen onUnlocked={() => setPhase("unlocked")} onErased={() => void refresh()} />;
  return <SecurityContext.Provider value={value}>{children}</SecurityContext.Provider>;
}

function LockScreen({ onUnlocked, onErased }: { onUnlocked: () => void; onErased: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [padKey, setPadKey] = useState(0);
  const [forgot, setForgot] = useState(false);

  const waitSeconds = Math.max(0, Math.ceil((lockedUntil - now) / 1000));
  const waiting = waitSeconds > 0;

  useEffect(() => {
    getSecurityStatus().then(status => setLockedUntil(status.lockedUntil)).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!waiting) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [waiting]);

  const handleComplete = async (pin: string) => {
    if (busy || waiting) {
      setPadKey(key => key + 1);
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const result = await unlockStore(pin);
      if (result.ok) {
        onUnlocked();
        return;
      }
      setLockedUntil(result.lockedUntil);
      setNow(Date.now());
      if (result.reason === "wrong") {
        setMessage(result.attemptsLeft > 0 ? `Wrong PIN. ${result.attemptsLeft} ${result.attemptsLeft === 1 ? "try" : "tries"} left before a short wait.` : "Wrong PIN. Please wait before trying again.");
      } else {
        setMessage("Too many wrong tries. Please wait.");
      }
    } catch {
      setMessage("Could not unlock. Please try again.");
    } finally {
      setBusy(false);
      setPadKey(key => key + 1);
    }
  };

  return (
    <div className="lock-screen">
      <div className="lock-card">
        <div className="lock-brand"><span className="brand-mark"><Landmark size={18} /></span><span>LEDGERLY</span></div>
        {forgot ? (
          <ForgotPanel onCancel={() => setForgot(false)} onErased={onErased} />
        ) : (
          <>
            <PinPad
              title="Enter your PIN"
              hint={waiting ? undefined : "Your records are encrypted on this phone."}
              error={waiting ? `Too many wrong tries. Try again in ${Math.floor(waitSeconds / 60)}:${String(waitSeconds % 60).padStart(2, "0")}.` : message}
              busy={busy}
              resetKey={padKey}
              onComplete={pin => void handleComplete(pin)}
            />
            <button type="button" className="pin-link" onClick={() => setForgot(true)}>Forgot PIN?</button>
          </>
        )}
      </div>
    </div>
  );
}

function ForgotPanel({ onCancel, onErased }: { onCancel: () => void; onErased: () => void }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const erase = async () => {
    setBusy(true);
    setError(null);
    try {
      await eraseAllLocalData();
      clearBackupMark();
      onErased();
    } catch {
      setError("Could not erase the data. Please try again.");
      setBusy(false);
    }
  };

  return (
    <div className="forgot-panel">
      <h2 className="pin-title">Forgot your PIN?</h2>
      <p className="pin-hint">There is no reset. The only way back in is to <strong>erase all Ledgerly data on this phone</strong> and then restore a backup file. A backup also needs the PIN it was made with.</p>
      <label className="forgot-label" htmlFor="forgot-confirm">Type ERASE to confirm</label>
      <input id="forgot-confirm" className="forgot-input" value={typed} autoCapitalize="characters" autoCorrect="off" onChange={event => setTyped(event.target.value)} disabled={busy} />
      {error && <p className="pin-error">{error}</p>}
      <button type="button" className="forgot-erase" disabled={busy || typed.trim().toUpperCase() !== "ERASE"} onClick={() => void erase()}>{busy ? "Erasing…" : "Erase everything"}</button>
      <button type="button" className="pin-link" disabled={busy} onClick={onCancel}>Back to PIN</button>
    </div>
  );
}
