import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { ENV, type Env } from '../config/env.js';
import { renderHtml, renderText, type Mail } from './template.js';

@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private readonly pending = new Set<Promise<void>>();

  constructor(@Inject(ENV) private readonly env: Env) {}

  /** Tidak ditunggu, supaya lamanya jawaban tidak membocorkan apakah suatu email terdaftar. */
  send(mail: Mail) {
    this.defer(`Email "${mail.subject}"`, () => this.deliver(mail));
  }

  /** Untuk pekerjaan yang hanya terjadi kalau akunnya ada: pencarian dan penulisannya juga tidak boleh terasa di lamanya jawaban. */
  defer(label: string, run: () => Promise<void>) {
    const job = run()
      // Alamat penerima sengaja tidak masuk log.
      .catch((e: unknown) => this.logger.error(`${label} gagal: ${e instanceof Error ? e.message : 'tidak diketahui'}`))
      .finally(() => this.pending.delete(job));
    this.pending.add(job);
  }

  async idle() {
    // Pekerjaan yang ditunda bisa menambah email baru.
    while (this.pending.size) await Promise.all(this.pending);
  }

  onModuleDestroy() {
    return this.idle();
  }

  private async deliver(mail: Mail) {
    const { to, subject } = mail;
    const html = renderHtml(mail, this.env.APP_ORIGIN);
    if (!this.env.RESEND_API_KEY) {
      await mkdir(this.env.MAIL_DIR, { recursive: true });
      // HTML yang sama dengan email aslinya, supaya tombolnya bisa langsung diklik di browser.
      await writeFile(join(this.env.MAIL_DIR, `${uuidv7()}.html`), `${html}<!-- Untuk: ${encodeURIComponent(to)} -->`);
      return;
    }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: this.env.EMAIL_FROM, to, subject, text: renderText(mail, this.env.APP_ORIGIN), html }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Resend menjawab ${res.status}`);
  }
}
