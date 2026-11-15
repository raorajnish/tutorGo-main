"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { DatePicker } from "./DatePicker";
import { TimePicker } from "./TimePicker";

/** Wall-clock datetime value (YYYY-MM-DDTHH:mm). The caller owns timezone
 * conversion, as with a native datetime-local field. Partial selections stay
 * local until both date and time are chosen. */
export function DateTimePicker({ value = "", onChange, label, id, error, disabled, required, requiredStar, min, max, className = "" }: {
  value?: string; onChange: (value: string) => void; label?: ReactNode; id?: string; error?: string;
  disabled?: boolean; required?: boolean; requiredStar?: boolean; min?: string; max?: string; className?: string;
}) {
  const generatedId = useId();
  const fieldId = id ?? `datetime-${generatedId}`;
  const [date, setDate] = useState(value.split("T")[0] ?? "");
  const [time, setTime] = useState(value.split("T")[1]?.slice(0, 5) ?? "");
  useEffect(() => {
    setDate(value.split("T")[0] ?? "");
    setTime(value.split("T")[1]?.slice(0, 5) ?? "");
  }, [value]);
  function select(nextDate: string, nextTime: string) {
    setDate(nextDate); setTime(nextTime);
    onChange(nextDate && nextTime ? `${nextDate}T${nextTime}` : "");
  }
  const constraintError = value && ((min && value < min) || (max && value > max)) ? "Choose a date and time within the allowed range." : undefined;
  return <div role="group" aria-labelledby={label ? `${fieldId}-label` : undefined} className={`min-w-0 space-y-2 ${className}`}>
    {label && <p id={`${fieldId}-label`} className="flex items-center gap-1 text-sm font-medium text-foreground">{label}{(requiredStar ?? required) && <span className="text-accent" aria-hidden="true">*</span>}</p>}
    <div className="grid min-w-0 grid-cols-2 gap-3">
      <DatePicker id={`${fieldId}-date`} label="Date" value={date} onChange={nextDate => select(nextDate, time)} disabled={disabled} min={min?.slice(0, 10)} max={max?.slice(0, 10)} />
      <TimePicker id={`${fieldId}-time`} label="Time" value={time} onChange={nextTime => select(date, nextTime)} disabled={disabled} />
    </div>
    {(error || constraintError) && <p role="alert" className="text-xs text-danger">{error ?? constraintError}</p>}
  </div>;
}
