import bcrypt from "bcryptjs";

/** The one strength for every password: sign-up, checkout, change and reset (spec 071 §7). */
export const BCRYPT_ROUNDS = 12;

export const hashPassword = (password: string): Promise<string> =>
  bcrypt.hash(password, BCRYPT_ROUNDS);

export const comparePassword = (password: string, hash: string): Promise<boolean> =>
  bcrypt.compare(password, hash);
