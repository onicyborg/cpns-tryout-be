export type Mail = {
  to: string;
  subject: string;
  /** Kalimat yang tampil di samping subjek pada daftar email. */
  preview: string;
  title: string;
  paragraphs: string[];
  action: { label: string; url: string };
  /** Keterangan singkat di bawah tombol, misalnya masa berlaku tautan. */
  facts?: [label: string, value: string][];
  list?: { title: string; items: [label: string, text: string][] };
  /** Yang perlu dilakukan kalau penerima tidak merasa memintanya. */
  note: string;
};

const DISCLAIMER = 'Jitu adalah web latihan, bukan situs BKN atau instansi pemerintah.';
const AUTOMATIC = 'Email ini dikirim otomatis karena ada permintaan memakai alamat emailmu.';

export function renderText({ title, paragraphs, action, facts = [], list, note }: Mail, origin: string) {
  return [
    title,
    ...paragraphs,
    `${action.label}: ${action.url}`,
    ...(facts.length ? [facts.map(([label, value]) => `${label}: ${value}`).join('\n')] : []),
    ...(list ? [[list.title, ...list.items.map(([label, text]) => `- ${label}: ${text}`)].join('\n')] : []),
    note,
    `${AUTOMATIC}\n${DISCLAIMER}\n${origin}`,
  ].join('\n\n');
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const FONT = "font-family:'Plus Jakarta Sans','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const table = (style: string, rows: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="${style}">${rows}</table>`;

/** Memakai tabel dan gaya langsung di elemennya, karena Outlook dan Gmail mengabaikan sebagian CSS modern. */
export function renderHtml({ subject, preview, title, paragraphs, action, facts = [], list, note }: Mail, origin: string) {
  const url = escape(action.url);
  const text = (t: string) => `<p style="margin:0 0 16px;font-size:16px;line-height:26px;color:#1b2140">${escape(t)}</p>`;
  const button = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr><td bgcolor="#3b3fbf" style="border-radius:10px"><a href="${url}" style="display:inline-block;padding:14px 28px;font-size:16px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px">${escape(action.label)}</a></td></tr></table>`;
  const factCells = facts
    .map(([label, value]) => `<td width="${Math.floor(100 / facts.length)}%" valign="top" style="padding:16px 20px"><span style="display:block;font-size:13px;line-height:20px;color:#535976">${escape(label)}</span><strong style="display:block;font-size:16px;line-height:24px;color:#1b2140">${escape(value)}</strong></td>`)
    .join('');
  const factBox = facts.length ? table('background:#e9eafb;border-radius:10px;margin:0 0 24px', `<tr>${factCells}</tr>`) : '';
  const rows = (list?.items ?? [])
    .map(([label, t]) => `<tr><td width="104" valign="top" style="padding:12px 12px 12px 0;border-top:1px solid #dfe1ef;font-size:14px;line-height:22px;font-weight:700;color:#3b3fbf">${escape(label)}</td><td valign="top" style="padding:12px 0;border-top:1px solid #dfe1ef;font-size:14px;line-height:22px;color:#1b2140">${escape(t)}</td></tr>`)
    .join('');
  const listBox = list ? `<h2 style="margin:8px 0 12px;font-size:16px;line-height:24px;font-weight:700;color:#1b2140">${escape(list.title)}</h2>${table('margin:0 0 24px', rows)}` : '';
  const small = 'margin:0;font-size:13px;line-height:20px;color:#535976';
  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escape(subject)}</title>
<style>@media (max-width:480px){.isi{padding:28px 20px 12px!important}.kepala{padding:16px 15px!important}.kaki{padding:20px!important}}</style>
</head>
<body style="margin:0;padding:0;background:#f4f5fb">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escape(preview)}${'&#8199;&#847;'.repeat(60)}</div>
${table(`background:#f4f5fb;${FONT}`, `<tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid #dfe1ef;border-radius:18px;border-collapse:separate;overflow:hidden;text-align:left">
<tr><td class="kepala" bgcolor="#161b3d" style="padding:16px 35px"><a href="${escape(origin)}" style="text-decoration:none"><img src="${escape(origin)}/brand/logo-email.png" width="139" height="60" alt="Jitu" style="display:block;border:0;font-size:24px;line-height:60px;font-weight:800;color:#ffffff"></a></td></tr>
<tr><td class="isi" style="padding:36px 40px 16px">
<h1 style="margin:0 0 16px;font-size:26px;line-height:34px;font-weight:800;color:#1b2140">${escape(title)}</h1>
${paragraphs.map(text).join('')}${button}${factBox}${listBox}
<p style="${small};padding:0 0 4px">Tombolnya tidak bisa dibuka? Salin alamat ini ke browser:</p>
<p style="margin:0 0 24px;font-size:13px;line-height:20px;word-break:break-all"><a href="${url}" style="color:#3b3fbf">${url}</a></p>
</td></tr>
<tr><td class="kaki" bgcolor="#f0f1f9" style="padding:20px 40px;border-top:1px solid #dfe1ef"><p style="${small};color:#1b2140">${escape(note)}</p></td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px"><tr><td align="center" style="padding:20px 24px 0"><p style="${small}">${AUTOMATIC}<br>${DISCLAIMER}</p><p style="${small};padding-top:8px"><a href="${escape(origin)}" style="color:#3b3fbf">${escape(new URL(origin).host)}</a></p></td></tr></table>
</td></tr>`)}
</body>
</html>`;
}
