function decimalIdentity(token: string): string {
  const [mantissa, exponent = "0"] = token.toLowerCase().split("e");
  const negative = mantissa.startsWith("-");
  const [integer, fraction = ""] = (negative ? mantissa.slice(1) : mantissa).split(".");
  const digits = (integer + fraction).replace(/^0+/, "");
  if (!digits) return negative ? "-0" : "0";
  let end = digits.length;
  while (digits.charCodeAt(end - 1) === 48) end--;
  return (negative ? "-" : "") + digits.slice(0, end) + "e" +
    (Number(exponent) - fraction.length + digits.length - end);
}

export function unsafeJsonNumber(token: string): boolean {
  const value = Number(token);
  return !Number.isFinite(value) ||
    decimalIdentity(token.replace(/^\+/, "")) !== decimalIdentity(JSON.stringify(value));
}

/** Intended for valid JSON source. Quoted digits, including escaped quotes, aren't numbers. */
export function requiresRawNumbers(text: string): boolean {
  const number = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  let index = 0;
  while (index < text.length) {
    const character = text.charCodeAt(index);
    if (character === 34) { // quoted string, including escaped quotes
      while (++index < text.length) {
        const quoted = text.charCodeAt(index);
        if (quoted === 92) index++;
        else if (quoted === 34) { index++; break; }
      }
    } else if (character === 45 || character >= 48 && character <= 57) {
      number.lastIndex = index;
      const token = number.exec(text)?.[0];
      if (!token) { index++; continue; }
      if (unsafeJsonNumber(token)) return true;
      index = number.lastIndex;
    } else {
      index++;
    }
  }
  return false;
}
