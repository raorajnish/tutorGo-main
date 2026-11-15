const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function below1000(n: number): string {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n >= 20) {
    parts.push(TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : ""));
  } else if (n > 0) {
    parts.push(ONES[n]);
  }
  return parts.join(" ");
}

/** "Rupees Twelve Thousand Five Hundred and Fifty Paise Only" — Indian
 * numbering (lakh/crore), the form printed on Indian fee receipts. */
export function amountInWords(value: string | number): string {
  const total = Math.round(Number(value) * 100);
  if (!Number.isFinite(total) || total < 0) return "";
  let rupees = Math.floor(total / 100);
  const paise = total % 100;
  if (rupees === 0 && paise === 0) return "Rupees Zero Only";

  const groups: [number, string][] = [[10000000, "Crore"], [100000, "Lakh"], [1000, "Thousand"]];
  const parts: string[] = [];
  for (const [size, label] of groups) {
    if (rupees >= size) {
      parts.push(`${below1000(Math.floor(rupees / size))} ${label}`);
      rupees %= size;
    }
  }
  if (rupees > 0) parts.push(below1000(rupees));

  let out = parts.length ? `Rupees ${parts.join(" ")}` : "Rupees Zero";
  if (paise) out += ` and ${below1000(paise)} Paise`;
  return `${out} Only`;
}
