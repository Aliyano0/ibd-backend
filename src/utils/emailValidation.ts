/**
 * Email Domain Validation Utility
 * Blocks disposable/temporary email services commonly used by bots
 */

// Common disposable email domains that should be blocked
const DISPOSABLE_EMAIL_DOMAINS = [
  // Popular temporary email services
  "10minutemail.com",
  "10minutemail.net",
  "guerrillamail.com",
  "guerrillamail.net",
  "guerrillamail.biz",
  "guerrillamail.org",
  "guerrillamailblock.com",
  "mailinator.com",
  "tempmail.com",
  "temp-mail.org",
  "throwaway.email",
  "trashmail.com",
  "getnada.com",
  "temp-mail.io",
  "yopmail.com",
  "maildrop.cc",
  "sharklasers.com",
  "grr.la",
  "spam4.me",
  "mohmal.com",
  "emailondeck.com",
  "fakeinbox.com",
  "throwawaymail.com",
  "mytrashmail.com",
  "mailnesia.com",
  "mailcatch.com",
  "mintemail.com",
  "mytemp.email",
  "dispostable.com",
  "tempinbox.com",
  "spamgourmet.com",
  "jetable.org",
  "discard.email",
  "discardmail.com",
  "meltmail.com",
  "tempsky.com",
  "mailtemp.info",
  "fakemailgenerator.com",
  "33mail.com",
  "anonbox.net",
  "disposableemailaddresses.com",
  "getairmail.com",
  "incognitomail.com",
  "inboxalias.com",
  "mailexpire.com",
  "mailforspam.com",
  "mailfreeonline.com",
  "mailin8r.com",
  "mailmoat.com",
  "mailnull.com",
  "mailsac.com",
  "mailscrap.com",
  "mailslite.com",
  "mailzi.ru",
  "nospam.ze.tc",
  "pookmail.com",
  "proxymail.eu",
  "putthisinyourspamdatabase.com",
  "recode.me",
  "sendspamhere.com",
  "sogetthis.com",
  "spam.la",
  "spamavert.com",
  "spambob.com",
  "spambog.com",
  "spambooger.com",
  "spambox.us",
  "spamcowboy.com",
  "spamex.com",
  "spamfree24.com",
  "spamgourmet.net",
  "spamherelots.com",
  "spamhereplease.com",
  "spamhole.com",
  "spamify.com",
  "spaminator.de",
  "spamkill.info",
  "spaml.com",
  "spammotel.com",
  "spamobox.com",
  "spamspot.com",
  "spamthis.co.uk",
  "spamtrap.co",
  "supergreatmail.com",
  "superrito.com",
  "tempemail.com",
  "tempemail.net",
  "tempemailaddress.com",
  "tempmail.it",
  "tempomail.fr",
  "temporaryemail.net",
  "temporaryemail.us",
  "temporaryforwarding.com",
  "temporaryinbox.com",
  "thankyou2010.com",
  "thisisnotmyrealemail.com",
  "throwawayemailaddress.com",
  "tittbit.in",
  "tradermail.info",
  "trash-mail.at",
  "trash-mail.com",
  "trash-mail.de",
  "trash2009.com",
  "trashemail.de",
  "trashmail.at",
  "trashmail.me",
  "trashmail.net",
  "trashmail.org",
  "trashmail.ws",
  "trashymail.com",
  "trillianpro.com",
  "twinmail.de",
  "tyldd.com",
  "uggsrock.com",
  "wegwerfmail.de",
  "wegwerfmail.net",
  "wegwerfmail.org",
  "wh4f.org",
  "whatiaas.com",
  "whatpaas.com",
  "whyspam.me",
  "willselfdestruct.com",
  "winemaven.info",
  "wronghead.com",
  "wuzupmail.net",
  "xemaps.com",
  "xents.com",
  "yaqp.com",
  "yopmail.fr",
  "yopmail.net",
  "yuurok.com",
  "zehnminuten.de",
  "zippymail.info",
  "0-mail.com",
  "1mail.ml",
  "20email.eu",
  "2prong.com",
  "3d-painting.com",
  "4warding.com",
  "4warding.net",
  "4warding.org",
  "9ox.net",
];

// Convert to Set for O(1) lookup
const disposableDomainSet = new Set(DISPOSABLE_EMAIL_DOMAINS);

/**
 * Check if an email domain is disposable/temporary
 */
export function isDisposableEmail(email: string): boolean {
  if (!email || typeof email !== "string") {
    return false;
  }

  const emailLower = email.toLowerCase().trim();
  const parts = emailLower.split("@");

  if (parts.length !== 2) {
    return false;
  }

  const domain = parts[1];

  if (!domain) {
    return false;
  }

  return disposableDomainSet.has(domain);
}

/**
 * Check if an email looks suspicious (pattern-based detection)
 */
export function isSuspiciousEmail(email: string): boolean {
  if (!email || typeof email !== "string") {
    return false;
  }

  const emailLower = email.toLowerCase().trim();
  const parts = emailLower.split("@");

  if (parts.length !== 2) {
    return false;
  }

  const localPart = parts[0];

  if (!localPart) {
    return false;
  }

  // Check for suspicious patterns in local part
  const suspiciousPatterns = [
    /^test\d+$/i, // test1, test2, etc.
    /^user\d+$/i, // user1, user2, etc.
    /^temp\d+$/i, // temp1, temp2, etc.
    /^[a-z]{1,2}\d{5,}$/i, // Very short letters followed by many numbers (a12345)
    /^\d{8,}$/i, // Only long numbers (12345678)
    /^[a-z]{20,}$/i, // Very long random letters (asdkfjhasdfkjh)
    /^(admin|root|webmaster|info|noreply|no-reply)$/i, // Common system accounts
  ];

  return suspiciousPatterns.some((pattern) => pattern.test(localPart));
}

/**
 * Validate email for bot registration prevention
 * Returns { valid: boolean, reason?: string }
 */
export function validateEmailForRegistration(email: string): {
  valid: boolean;
  reason?: string;
} {
  if (!email || typeof email !== "string") {
    return { valid: false, reason: "Invalid email format" };
  }

  // Check if disposable
  if (isDisposableEmail(email)) {
    return {
      valid: false,
      reason: "Disposable email addresses are not allowed",
    };
  }

  // Check for suspicious patterns
  if (isSuspiciousEmail(email)) {
    return {
      valid: false,
      reason: "Email address does not meet our requirements",
    };
  }

  return { valid: true };
}

/**
 * Check if full name looks suspicious (bot-generated)
 *
 * Gate against the bot wave that created accounts with gibberish names (spec 008, e.g. "mKyQccotXbofaweNh",
 * "asdfgh"). Spec 059 (D-01) kept every one of those rules but stopped them refusing real customers:
 *  - the Latin-letter rules (vowels, capitals, long words) look at Latin letters only, so a name written in Urdu
 *    or any other script is judged on its own ("عائشہ خان", "محمد علی");
 *  - hyphens, apostrophes and full stops separate name parts ("Fatima-Tuz-Zahra", "O'Brien", "M. Ahsan");
 *  - one capital inside a part is a normal name shape ("McDonald", "DeSouza", "AbdulRehman"); more is not.
 * And one rule was added: a name holds letters, spaces and ' - . only, so digits, links and symbols are refused.
 */
export function isSuspiciousName(fullName: string): boolean {
  if (!fullName || typeof fullName !== "string") {
    return true; // Empty or invalid name is suspicious
  }

  const nameTrimmed = fullName.trim().normalize("NFC");

  // Too short (less than 2 characters)
  if (nameTrimmed.length < 2) {
    return true;
  }

  // Letters (any script, with their combining marks), spaces and ' ’ - . only. Covers digits-only names,
  // "User 123", links and symbols in one rule.
  // Zero-width (non-)joiners are part of how Urdu and Persian names are written; drop them before the check.
  if (!/^[\p{L}\p{M}\s'’.-]+$/u.test(nameTrimmed.replace(/\u200c|\u200d/g, ""))) {
    return true;
  }

  // At least two letters in total
  if ((nameTrimmed.match(/\p{L}/gu) || []).length < 2) {
    return true;
  }

  // Random keyboard mashing (e.g., "asdfgh", "qwerty", "zxcvbn")
  const keyboardPatterns = [/asdf/i, /qwert/i, /zxcv/i, /hjkl/i, /abcd/i];
  if (keyboardPatterns.some((pattern) => pattern.test(nameTrimmed))) {
    return true;
  }

  // All same character repeated (e.g., "aaaa")
  if (/^(.)\1{3,}$/u.test(nameTrimmed)) {
    return true;
  }

  // The rest is about Latin-letter gibberish; a name with no Latin letters has passed.
  const latinLetters = nameTrimmed.match(/[a-z]/gi) || [];
  if (latinLetters.length === 0) {
    return false;
  }

  // No vowels at all (very suspicious for a name)
  if (!/[aeiou]/i.test(nameTrimmed)) {
    return true;
  }

  // Name parts: split on spaces, hyphens, apostrophes and full stops; keep the Latin parts.
  const parts = nameTrimmed.split(/[\s'’.-]+/u).filter((part) => /^[a-z]+$/i.test(part));

  // One unbroken Latin part longer than 15 letters ("mkyqccotxbofawenh"); real long names have breaks.
  if (parts.some((part) => part.length > 15)) {
    return true;
  }

  // Erratic capitalization ("mKyQccotXbofaweNh"). With both cases in the name, each part must be all
  // lowercase, all capitals, Capitalised, or Capitalised with one more capitalised piece (McDonald, DeSouza).
  const hasLower = /[a-z]/.test(nameTrimmed);
  const hasUpper = /[A-Z]/.test(nameTrimmed);
  if (hasLower && hasUpper) {
    const normalShape = /^(?:[a-z]+|[A-Z]+|[A-Z][a-z]*|[A-Z][a-z]+[A-Z][a-z]+)$/;
    if (parts.some((part) => !normalShape.test(part))) {
      return true;
    }
  }

  // Low vowel ratio - real names have balanced vowel distribution
  const vowelCount = (nameTrimmed.match(/[aeiou]/gi) || []).length;
  const consonantCount = (nameTrimmed.match(/[bcdfghjklmnpqrstvwxyz]/gi) || []).length;
  const totalLetters = vowelCount + consonantCount;

  if (totalLetters > 5) {
    const vowelRatio = vowelCount / totalLetters;
    // Real names typically have 30-50% vowels
    // Bot strings like "mKyQccotXbofaweNh" have < 20% vowels
    if (vowelRatio < 0.2) {
      return true;
    }
  }

  return false;
}

/**
 * Check if phone number looks suspicious (bot-generated or invalid)
 * Blocks common bot patterns while allowing legitimate international formats
 */
export function isSuspiciousPhoneNumber(phoneNumber: string): boolean {
  if (!phoneNumber || typeof phoneNumber !== "string") {
    return false; // Empty phone is allowed (optional field)
  }

  const phoneTrimmed = phoneNumber.trim();

  // Allow empty string
  if (phoneTrimmed.length === 0) {
    return false;
  }

  // Too short (less than 7 digits) or too long (more than 20 chars)
  if (phoneTrimmed.length < 7 || phoneTrimmed.length > 20) {
    return true;
  }

  // Contains @ symbol (email address in phone field - common bot pattern)
  if (phoneTrimmed.includes("@")) {
    return true;
  }

  // Contains URL patterns
  if (/https?:\/\/|www\./i.test(phoneTrimmed)) {
    return true;
  }

  // Too many consecutive identical characters (e.g., "11111111111", "aaaaaaa")
  if (/(.)\1{6,}/.test(phoneTrimmed)) {
    return true;
  }

  // Only letters (no digits at all - suspicious for a phone number)
  if (/^[a-zA-Z]+$/.test(phoneTrimmed)) {
    return true;
  }

  // Random keyboard mashing patterns
  const keyboardPatterns = [/asdf/i, /qwert/i, /zxcv/i, /hjkl/i];
  if (keyboardPatterns.some((pattern) => pattern.test(phoneTrimmed))) {
    return true;
  }

  // Must contain at least 7 digits (valid phone numbers need digits)
  const digitCount = (phoneTrimmed.match(/\d/g) || []).length;
  if (digitCount < 7) {
    return true;
  }

  // Too many special characters (more than 6 is suspicious)
  const specialCharCount = (phoneTrimmed.match(/[^0-9a-zA-Z]/g) || []).length;
  if (specialCharCount > 6) {
    return true;
  }

  return false;
}
