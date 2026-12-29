import { z } from 'zod';

const email = z.string('Isi emailmu.').trim().toLowerCase().max(254, 'Email terlalu panjang.').pipe(z.email('Tulis email yang lengkap, misalnya nama@gmail.com.'));
const newPassword = z.string('Isi kata sandi.').min(8, 'Minimal 8 karakter.').max(128, 'Maksimal 128 karakter.');
const anyPassword = z.string('Isi kata sandi.').min(1, 'Isi kata sandi.').max(128, 'Maksimal 128 karakter.');
const token = z.string().min(1).max(200);
export const nameSchema = z.string('Isi namamu.').trim().min(1, 'Isi namamu.').max(80, 'Maksimal 80 karakter.').regex(/^\P{Cc}*[\p{L}\p{N}]\P{Cc}*$/u, 'Tulis nama dengan huruf atau angka.');

export const registerSchema = z.object({
  name: nameSchema,
  email,
  password: newPassword,
  inviteCode: z.string('Isi kode undangan.').trim().toUpperCase().min(1, 'Isi kode undangan.').max(64, 'Kode undangan terlalu panjang.'),
});
export const loginSchema = z.object({ email, password: anyPassword });
export const emailSchema = z.object({ email });
export const tokenSchema = z.object({ token });
export const resetSchema = z.object({ token, password: newPassword });
export const profileSchema = z.object({ name: nameSchema });
export const changePasswordSchema = z.object({ currentPassword: anyPassword, newPassword });

export type RegisterInput = z.output<typeof registerSchema>;
