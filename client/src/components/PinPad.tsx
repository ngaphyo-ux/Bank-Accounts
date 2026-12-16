import { Delete } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export const PIN_LENGTH = 6;

type PinPadProps = {
  title: string;
  hint?: string;
  error?: string | null;
  busy?: boolean;
  /** Change this number to clear the dots (for example after a wrong PIN). */
  resetKey?: number;
  onComplete: (pin: string) => void;
  onCancel?: () => void;
};

/** A 6-digit numeric keypad. Calls onComplete as soon as the sixth digit is entered. */
export function PinPad({ title, hint, error, busy = false, resetKey = 0, onComplete, onCancel }: PinPadProps) {
  const [digits, setDigits] = useState("");
  const completeRef = useRef(onComplete);
  completeRef.current = onComplete;

  useEffect(() => {
    setDigits("");
  }, [resetKey]);

  useEffect(() => {
    if (digits.length === PIN_LENGTH) completeRef.current(digits);
  }, [digits]);

  const addDigit = (digit: string) => {
    if (busy) return;
    setDigits(previous => (previous.length >= PIN_LENGTH ? previous : previous + digit));
  };
  const removeDigit = () => {
    if (busy) return;
    setDigits(previous => previous.slice(0, -1));
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (/^[0-9]$/.test(event.key)) addDigit(event.key);
      else if (event.key === "Backspace") removeDigit();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy]);

  return (
    <div className="pin-pad">
      <h2 className="pin-title">{title}</h2>
      {hint && <p className="pin-hint">{hint}</p>}
      <div className="pin-dots" role="status" aria-label={`${digits.length} of ${PIN_LENGTH} digits entered`}>
        {Array.from({ length: PIN_LENGTH }, (_, index) => (
          <span key={index} className={index < digits.length ? "pin-dot filled" : "pin-dot"} />
        ))}
      </div>
      <p className="pin-error" role="alert">{busy ? "Checking…" : error ?? "\u00a0"}</p>
      <div className="pin-keys">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(digit => (
          <button key={digit} type="button" className="pin-key" disabled={busy} onClick={() => addDigit(digit)}>{digit}</button>
        ))}
        <span className="pin-key spacer" aria-hidden="true" />
        <button type="button" className="pin-key" disabled={busy} onClick={() => addDigit("0")}>0</button>
        <button type="button" className="pin-key action" aria-label="Delete last digit" disabled={busy} onClick={removeDigit}><Delete size={24} /></button>
      </div>
      {onCancel && <button type="button" className="pin-link" disabled={busy} onClick={onCancel}>Cancel</button>}
    </div>
  );
}
