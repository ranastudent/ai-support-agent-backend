const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const BENGALI_ZERO = 0x09e6;

/** Bengali digits become 0 to 9. */
export function toLatinDigits(text: string): string {
  return text.replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - BENGALI_ZERO));
}

type Contact = { type: 'email' | 'phone'; value: string };

/** Returns null when the text is neither an email nor a phone number. */
export function readContact(text: string): Contact | null {
  const value = toLatinDigits(text.normalize('NFKC')).trim();
  if (EMAIL.test(value)) return { type: 'email', value: value.toLowerCase() };
  const digits = value.replace(/[\s().-]/g, '');
  return /^\+?\d{7,15}$/.test(digits) ? { type: 'phone', value: digits.replace('+', '') } : null;
}

/** A phone number is compared by its last ten digits, because 01712… and +880 1712… are the same. */
const PHONE_DIGITS = 10;

export function isSameContact(typed: string, email: string | null, phone: string): boolean {
  const contact = readContact(typed);
  if (!contact) return false;
  if (contact.type === 'email') return contact.value === email?.toLowerCase();
  const known = phone.replace(/\D/g, '');
  return (
    contact.value.length >= PHONE_DIGITS &&
    known.length >= PHONE_DIGITS &&
    contact.value.slice(-PHONE_DIGITS) === known.slice(-PHONE_DIGITS)
  );
}
