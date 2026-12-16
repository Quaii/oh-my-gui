/** Detect settings tokens that a Number round-trip cannot safely preserve. */
function decimalIdentity(token: string) {
  const [mantissa, exponent = "0"] = token.toLowerCase().split("e");
  const negative = mantissa.startsWith("-");
  const [integer, fraction = ""] = (negative ? mantissa.slice(1) : mantissa).split(".");
  const digits = (integer + fraction).replace(/^0+/, "");
  if (!digits) return negative ? "-0" : "0";
  const significant = digits.replace(/0+$/, "");
  return (negative ? "-" : "") + significant + "e" +
    (Number(exponent) - fraction.length + digits.length - significant.length);
}

export function unsafeJsonNumber(token: string) {
  const value = Number(token);
  return !Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)) ||
    decimalIdentity(token.replace(/^\+/, "")) !== decimalIdentity(String(value));
}

export function requiresRawNumbers(text: string) {
  // Match a quoted JSON string as one token, so numbers inside strings are ignored.
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    if (token[0] !== '"' && unsafeJsonNumber(token)) return true;
  }
  return false;
}

