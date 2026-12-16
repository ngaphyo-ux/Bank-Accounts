import { Button } from "@/components/ui/button";
import { PinPad } from "@/components/PinPad";
import { useSecurity } from "@/components/LockGate";
import { changePin, disablePinLock, enablePinLock, verifyCurrentPin, WrongPinError } from "@/lib/deviceStore";
import { FileDown, Lock, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

type Mode = "menu" | "create" | "confirm" | "changeCurrent" | "changeNew" | "changeConfirm" | "disableCurrent" | "done";

/** Rejects PINs that are trivially easy to guess: 000000, 111111, 123456, 654321 and similar. */
function isWeakPin(pin: string): boolean {
  const digits = pin.split("").map(Number);
  const steps = digits.slice(1).map((digit, index) => digit - digits[index]);
  return steps.every(step => step === 0) || steps.every(step => step === 1) || steps.every(step => step === -1);
}

const PAD_TEXT: Record<Exclude<Mode, "menu" | "done">, { title: string; hint?: string }> = {
  create: { title: "Choose a 6-digit PIN", hint: "You will enter it again to confirm." },
  confirm: { title: "Confirm your PIN" },
  changeCurrent: { title: "Enter your current PIN" },
  changeNew: { title: "Choose a new PIN", hint: "Backups made after this use the new PIN." },
  changeConfirm: { title: "Confirm your new PIN" },
  disableCurrent: { title: "Enter your PIN", hint: "This turns the PIN lock off and decrypts your records." },
};

type SecurityDialogProps = {
  open: boolean;
  onClose: () => void;
  hasRecords: boolean;
  isBackedUp: boolean;
  isBackupBusy: boolean;
  onSaveBackup: () => Promise<void>;
  onSecurityChanged: () => void;
};

export function SecurityDialog({ open, onClose, hasRecords, isBackedUp, isBackupBusy, onSaveBackup, onSecurityChanged }: SecurityDialogProps) {
  const security = useSecurity();
  const [mode, setMode] = useState<Mode>("menu");
  const [firstPin, setFirstPin] = useState("");
  const [currentPin, setCurrentPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [padKey, setPadKey] = useState(0);

  const goTo = (next: Mode, message: string | null = null) => {
    setMode(next);
    setError(message);
    setPadKey(key => key + 1);
  };

  useEffect(() => {
    if (open) {
      setMode("menu");
      setFirstPin("");
      setCurrentPin("");
      setError(null);
      setBusy(false);
    }
  }, [open]);

  if (!open) return null;

  const close = () => {
    setFirstPin("");
    setCurrentPin("");
    onClose();
  };

  const handlePin = async (pin: string) => {
    try {
      switch (mode) {
        case "create":
        case "changeNew":
          if (isWeakPin(pin)) return goTo(mode, "That PIN is too easy to guess. Choose another.");
          if (mode === "changeNew" && pin === currentPin) return goTo(mode, "Choose a PIN different from your current one.");
          setFirstPin(pin);
          return goTo(mode === "create" ? "confirm" : "changeConfirm");
        case "confirm":
          if (pin !== firstPin) {
            setFirstPin("");
            return goTo("create", "The PINs did not match. Choose your PIN again.");
          }
          setBusy(true);
          await enablePinLock(pin);
          setFirstPin("");
          await security.refresh();
          onSecurityChanged();
          return goTo("done");
        case "changeCurrent":
          setBusy(true);
          if (!(await verifyCurrentPin(pin))) return goTo("changeCurrent", "Wrong PIN.");
          setCurrentPin(pin);
          return goTo("changeNew");
        case "changeConfirm":
          if (pin !== firstPin) {
            setFirstPin("");
            return goTo("changeNew", "The PINs did not match. Choose your new PIN again.");
          }
          setBusy(true);
          await changePin(currentPin, pin);
          setFirstPin("");
          setCurrentPin("");
          await security.refresh();
          onSecurityChanged();
          toast.success("PIN changed. Save a new backup so it uses the new PIN.");
          return close();
        case "disableCurrent":
          setBusy(true);
          await disablePinLock(pin);
          await security.refresh();
          onSecurityChanged();
          toast.success("PIN lock turned off.");
          return close();
        default:
          return undefined;
      }
    } catch (caught) {
      setError(caught instanceof WrongPinError ? "Wrong PIN." : caught instanceof Error ? caught.message : "Something went wrong. Nothing was changed.");
      setPadKey(key => key + 1);
      return undefined;
    } finally {
      setBusy(false);
    }
  };

  const needsBackupFirst = hasRecords && !isBackedUp;
  const padText = mode !== "menu" && mode !== "done" ? PAD_TEXT[mode] : null;

  return (
    <div className="backup-dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy && mode === "menu") close(); }}>
      <section className="backup-dialog" role="dialog" aria-modal="true" aria-labelledby="security-dialog-title">
        <div className="backup-dialog-heading">
          <span className="backup-dialog-icon"><Lock size={18} /></span>
          <div><p className="eyebrow">SECURITY</p><h2 id="security-dialog-title">PIN lock</h2></div>
          <button type="button" className="icon-button" aria-label="Close PIN lock" disabled={busy} onClick={close}><X size={17} /></button>
        </div>

        {padText && (
          <PinPad
            title={padText.title}
            hint={padText.hint}
            error={error}
            busy={busy}
            resetKey={padKey}
            onComplete={pin => void handlePin(pin)}
            onCancel={() => goTo("menu")}
          />
        )}

        {mode === "menu" && !security.enabled && (
          <>
            <p className="backup-dialog-copy">Lock Ledgerly with a 6-digit PIN. Your records are encrypted on this phone and can only be read after you enter it. Backups are encrypted with the same PIN.</p>
            <p className="backup-dialog-warning strong">If you forget the PIN there is no reset. You would have to erase the app and restore a backup, which also needs this PIN. Write it down somewhere safe, away from your phone.</p>
            {needsBackupFirst && (
              <div className="security-step">
                <p className="backup-dialog-copy">First, save a backup so you can recover your records if anything goes wrong. This backup is not encrypted yet, so keep the file private.</p>
                <Button variant="outline" onClick={() => void onSaveBackup()} disabled={isBackupBusy}><FileDown size={16} /> Save backup first</Button>
              </div>
            )}
            <div className="backup-dialog-actions">
              <Button onClick={() => goTo("create")} disabled={needsBackupFirst || isBackupBusy}><Lock size={16} /> Turn on PIN lock</Button>
            </div>
          </>
        )}

        {mode === "menu" && security.enabled && (
          <>
            <p className="backup-dialog-copy">PIN lock is on. Ledgerly locks each time you open it, and after 1 minute away from the app.</p>
            <div className="backup-dialog-actions">
              <Button onClick={() => { close(); security.lockNow(); }}><Lock size={16} /> Lock now</Button>
              <Button variant="outline" onClick={() => goTo("changeCurrent")}>Change PIN</Button>
              <Button variant="outline" onClick={() => goTo("disableCurrent")}>Turn off PIN lock</Button>
            </div>
            <p className="backup-dialog-warning">Forgot the PIN? Open the app, then use "Forgot PIN?" on the lock screen. It erases the data on this phone so you can restore a backup.</p>
          </>
        )}

        {mode === "done" && (
          <>
            <p className="backup-dialog-copy"><strong>PIN lock is on.</strong> Your records are now encrypted. The backup you saved earlier is not, so save an encrypted one now.</p>
            <div className="backup-dialog-actions">
              <Button onClick={() => { void onSaveBackup().then(close); }} disabled={isBackupBusy}><FileDown size={16} /> Save encrypted backup</Button>
              <Button variant="outline" onClick={close}>Done</Button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

type PinPromptDialogProps = {
  open: boolean;
  title: string;
  hint?: string;
  error?: string | null;
  busy?: boolean;
  resetKey?: number;
  onSubmit: (pin: string) => void;
  onCancel: () => void;
};

/** A small window with the keypad, used to ask for the PIN an encrypted backup was made with. */
export function PinPromptDialog({ open, title, hint, error, busy, resetKey, onSubmit, onCancel }: PinPromptDialogProps) {
  if (!open) return null;
  return (
    <div className="backup-dialog-backdrop" role="presentation">
      <section className="backup-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <PinPad title={title} hint={hint} error={error} busy={busy} resetKey={resetKey} onComplete={onSubmit} onCancel={onCancel} />
      </section>
    </div>
  );
}
