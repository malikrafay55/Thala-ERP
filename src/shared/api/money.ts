// Keep paisa as integers until the decimal point is inserted for display.
export function decimalPkr(paisa: number, grouped = false) {
  if (!Number.isSafeInteger(paisa))
    throw Error("Amount outside the supported range.");
  const digits = Math.abs(paisa).toString().padStart(3, "0");
  const whole = digits.slice(0, -2);
  return (
    (paisa < 0 ? "-" : "") +
    (grouped ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : whole) +
    "." +
    digits.slice(-2)
  );
}

export function toPaisa(value: string) {
  if (!/^\d+(?:\.\d{0,2})?$/.test(value))
    throw Error("Use up to two decimal places.");
  const [whole, fraction = ""] = value.split(".");
  const amount = Number(whole + fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(amount))
    throw Error("Amount outside the supported range.");
  return amount;
}
