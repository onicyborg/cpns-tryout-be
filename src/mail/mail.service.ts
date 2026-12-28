import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { ENV, type Env } from '../config/env.js';

export type Mail = { to: string; subject: string; paragraphs: string[]; action?: { label: string; url: string } };

@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private readonly pending = new Set<Promise<void>>();

  constructor(@Inject(ENV) private readonly env: Env) {}

  /** Tidak ditunggu, supaya lamanya jawaban tidak membocorkan apakah suatu email terdaftar. */
  send(mail: Mail) {
    const job = this.deliver(mail)
      // Alamat penerima sengaja tidak masuk log.
      .catch((e: unknown) => this.logger.error(`Email "${mail.subject}" gagal dikirim: ${e instanceof Error ? e.message : 'tidak diketahui'}`))
      .finally(() => this.pending.delete(job));
    this.pending.add(job);
  }

  async idle() {
    await Promise.all(this.pending);
  }

  onModuleDestroy() {
    return this.idle();
  }

  private async deliver({ to, subject, paragraphs, action }: Mail) {
    const text = [...paragraphs, ...(action ? [`${action.label}: ${action.url}`] : []), FOOTER].join('\n\n');
    if (!this.env.RESEND_API_KEY) {
      await mkdir(this.env.MAIL_DIR, { recursive: true });
      // HTML yang sama dengan email aslinya, supaya tombolnya bisa langsung diklik di browser.
      const head = `<!doctype html><meta charset="utf-8"><title>${escape(subject)}</title><p>Untuk: ${escape(to)}</p>`;
      await writeFile(join(this.env.MAIL_DIR, `${uuidv7()}.html`), head + html(paragraphs, action));
      return;
    }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: this.env.EMAIL_FROM, to, subject, text, html: html(paragraphs, action) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Resend menjawab ${res.status}`);
  }
}

const FOOTER = 'Jitu adalah web latihan, bukan situs BKN atau instansi pemerintah.';
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function html(paragraphs: string[], action: Mail['action']) {
  const p = paragraphs.map((t) => `<p style="margin:0 0 16px">${escape(t)}</p>`).join('');
  const button = action
    ? `<p style="margin:24px 0"><a href="${escape(action.url)}" style="background:#3B3FBF;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">${escape(action.label)}</a></p>`
    : '';
  return `<div style="font:16px/26px 'Plus Jakarta Sans',Arial,sans-serif;color:#1B2140;max-width:480px;margin:0 auto;padding:24px"><p style="font-size:24px;font-weight:700;margin:0 0 24px">Jitu</p>${p}${button}<p style="font-size:13px;line-height:20px;color:#555B78;margin:32px 0 0">${FOOTER}</p></div>`;
}
