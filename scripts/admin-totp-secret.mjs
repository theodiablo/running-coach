// Prints a new authenticator secret for the admin panel (docs/admin-panel.md, "Going live").
// Nothing is stored: add the key to your authenticator app, then set it as ADMIN_TOTP_SECRET.
import { randomBytes } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const bits = [...randomBytes(20)].map((b) => b.toString(2).padStart(8, "0")).join("");
const secret = bits.match(/.{5}/g).map((chunk) => ALPHABET[parseInt(chunk, 2)]).join("");

console.log(`Key (enter it by hand in the authenticator app, time-based, 6 digits):\n  ${secret.match(/.{4}/g).join(" ")}\n`);
console.log(`Or as a link:\n  otpauth://totp/Running%20Coach%20admin?secret=${secret}&issuer=Running%20Coach\n`);
console.log(`Then:\n  supabase secrets set ADMIN_TOTP_SECRET=${secret}`);
