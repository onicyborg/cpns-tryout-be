import { createHash, createHmac, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

export const randomToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Token berikutnya diturunkan dari token lama. Dua tab yang memperbarui bersamaan
 * mendapat token yang sama, dan jawaban yang hilang di jalan bisa diminta ulang.
 */
export const nextToken = (token: string, secret: string) => createHmac('sha256', secret).update(`refresh:${token}`).digest('base64url');

// Bawaan pustaka ini Argon2id: memori 19 MiB, 2 putaran.
export const hashPassword = (password: string) => hash(password);

let decoy: Promise<string> | undefined;
/** Akun yang tidak ada tetap menjalankan pemeriksaan, supaya lamanya sama. */
export async function checkPassword(stored: string | undefined, password: string) {
  const ok = await verify(stored ?? (await (decoy ??= hash(randomToken()))), password);
  return ok && stored !== undefined;
}
