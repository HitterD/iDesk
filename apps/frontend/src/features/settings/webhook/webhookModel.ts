export type DisplayMode = 'both' | 'toast' | 'popup';
export type PriorityLevel = 'normal' | 'high' | 'urgent';
export type CodeLang = 'fetch' | 'curl' | 'php' | 'csharp' | 'python';

export const NOTIFIER_ORIGIN = 'http://127.0.0.1:19876';
export const NOTIFY_URL = `${NOTIFIER_ORIGIN}/notify`;

export interface Attachment { name: string; size: string; url: string }

export interface WebhookForm {
    app: string; from: string; to: string; subject: string; title: string;
    message: string; priority: PriorityLevel; display: DisplayMode; url: string;
    attachment: boolean;
}

interface Preset extends Omit<WebhookForm, 'attachment'> { id: string; label: string; attachments: Attachment[] }

export const PRESETS: Preset[] = [
    {
        id: 'chat', label: 'Chat', app: 'iDesk Support', from: 'Mas Yudi Yudi - ICT SPJ', to: 'Tim IT Support',
        subject: 'Permintaan Bantuan Printer', title: 'Mas Yudi Yudi - ICT SPJ',
        message: 'hai, mohon bantuannya untuk perbaikan printer SPJ lantai 2 yaa.',
        priority: 'normal', display: 'both', url: 'https://idesk.santos.co.id/tickets/1042', attachments: [],
    },
    {
        id: 'email', label: 'Email dengan lampiran', app: 'Web Kertas Kerja', from: 'Yudi Arta Trirensila - ICT SPJ',
        to: 'Lia Lestari.Users; Febiola Kartika.Users', subject: 'tambahan PAT 2026', title: 'Pengajuan Tambahan Item PAT 2026',
        message: 'Dear bu lia dan bu ola,\n\nBerikut saya tambahkan list untuk yg akan dilakukan PAT. Mohon reviewnya ya bu.\n\nTerima kasih,\nArta',
        priority: 'high', display: 'popup', url: 'https://idesk.santos.co.id/pat/2026',
        attachments: [{ name: 'tambahan.xlsx', size: '142 KB', url: 'https://idesk.santos.co.id/files/tambahan.xlsx' }],
    },
    {
        id: 'urgent', label: 'Persetujuan mendesak', app: 'Santos ERP', from: 'Sistem Pengadaan ERP', to: 'Manager Operational',
        subject: 'Approval PO #2026-8891', title: 'PO #2026-8891 Menunggu Otorisasi',
        message: 'Purchase Order suku cadang mesin roaster pabrik telah di-submit. Membutuhkan persetujuan segera sebelum pukul 16:00 WIB.',
        priority: 'urgent', display: 'both', url: 'https://erp.santos.co.id/po/2026-8891',
        attachments: [{ name: 'rincian_po_roaster.pdf', size: '890 KB', url: 'https://erp.santos.co.id/docs/po.pdf' }],
    },
];

export const DISPLAY_OPTIONS = [
    { value: 'both' as const, label: 'Toast dan popup' },
    { value: 'toast' as const, label: 'Toast saja' },
    { value: 'popup' as const, label: 'Popup saja' },
];
export const PRIORITY_OPTIONS = [
    { value: 'normal' as const, label: 'Normal' },
    { value: 'high' as const, label: 'Tinggi' },
    { value: 'urgent' as const, label: 'Mendesak' },
];
export const LANG_OPTIONS = [
    { value: 'fetch' as const, label: 'JavaScript' },
    { value: 'curl' as const, label: 'cURL' },
    { value: 'php' as const, label: 'PHP' },
    { value: 'csharp' as const, label: 'C#' },
    { value: 'python' as const, label: 'Python' },
];

export const presetById = (id: string) => PRESETS.find((p) => p.id === id) ?? PRESETS[0];

export function formFromPreset(p: Preset): WebhookForm {
    return {
        app: p.app, from: p.from, to: p.to, subject: p.subject, title: p.title, message: p.message,
        priority: p.priority, display: p.display, url: p.url, attachment: p.attachments.length > 0,
    };
}

export function buildPayload(form: WebhookForm, presetId: string) {
    const sample = presetById(presetId).attachments[0] ?? { name: 'contoh.xlsx', size: '142 KB', url: form.url };
    return {
        app: form.app, title: form.title, message: form.message, url: form.url,
        priority: form.priority, display: form.display,
        metadata: { from: form.from, to: form.to, subject: form.subject, category: form.app },
        attachments: form.attachment ? [sample] : [],
    };
}

/** PHP array literal. The old version replaced every ":" and brace, which broke URLs and text. */
export function toPhp(value: unknown, indent = ''): string {
    const next = `${indent}    `;
    if (Array.isArray(value)) {
        if (value.length === 0) return '[]';
        return `[\n${value.map((v) => `${next}${toPhp(v, next)}`).join(',\n')}\n${indent}]`;
    }
    if (value && typeof value === 'object') {
        const rows = Object.entries(value).map(([k, v]) => `${next}${toPhp(k)} => ${toPhp(v, next)}`);
        return rows.length ? `[\n${rows.join(',\n')}\n${indent}]` : '[]';
    }
    if (typeof value === 'string') return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
    return JSON.stringify(value);
}

/** Single-quoted shell string; an apostrophe in the message used to break the cURL line. */
const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function snippet(lang: CodeLang, payload: object): string {
    const json = JSON.stringify(payload, null, 2);
    switch (lang) {
        case 'curl':
            return `curl -X POST "${NOTIFY_URL}" \\\n  -H "Content-Type: application/json" \\\n  -d ${shellQuote(JSON.stringify(payload))}`;
        case 'php':
            return `<?php\n$payload = ${toPhp(payload)};\n\n$ch = curl_init('${NOTIFY_URL}');\ncurl_setopt($ch, CURLOPT_RETURNTRANSFER, true);\ncurl_setopt($ch, CURLOPT_POST, true);\ncurl_setopt($ch, CURLOPT_HTTPHEADER, ['Content-Type: application/json']);\ncurl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($payload));\n\n$response = curl_exec($ch);\ncurl_close($ch);\necho $response;`;
        case 'csharp':
            return `using System.Net.Http;\nusing System.Text;\n\nvar client = new HttpClient();\nvar json = ${JSON.stringify(JSON.stringify(payload))};\nvar content = new StringContent(json, Encoding.UTF8, "application/json");\n\nvar response = await client.PostAsync("${NOTIFY_URL}", content);\nConsole.WriteLine(await response.Content.ReadAsStringAsync());`;
        case 'python':
            return `import json\nimport requests\n\npayload = json.loads(${JSON.stringify(JSON.stringify(payload))})\n\nresponse = requests.post("${NOTIFY_URL}", json=payload, timeout=5)\nprint(response.json())`;
        default:
            return `await fetch('${NOTIFY_URL}', {\n  method: 'POST',\n  headers: { 'Content-Type': 'application/json' },\n  body: JSON.stringify(${json.replace(/\n/g, '\n  ')})\n});`;
    }
}

export const PAYLOAD_FIELDS: [string, string, boolean, string][] = [
    ['app', 'string', true, 'Nama aplikasi pengirim, misalnya Santos ERP atau iDesk.'],
    ['title', 'string', true, 'Judul notifikasi atau nama pengirim, tampil tebal.'],
    ['message', 'string', true, 'Isi pesan.'],
    ['url', 'string', false, 'Link yang dibuka saat notifikasi diklik.'],
    ['display', 'string', false, 'both, toast atau popup.'],
    ['priority', 'string', false, 'normal, high atau urgent.'],
    ['metadata', 'object', false, 'from, to, subject dan category untuk tabel info di popup.'],
    ['attachments', 'array', false, 'Daftar { name, size, url } yang bisa diunduh dari popup.'],
];
