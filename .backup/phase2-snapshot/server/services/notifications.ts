import crypto from 'node:crypto';
import { db } from '../db/store.ts';
import { INTEGRATION_STATUS } from '../config.ts';

export type ReminderChannel = 'whatsapp' | 'sms' | 'email';

async function postJsonWithRetry(
  url: string,
  headers: Record<string, string>,
  payload: unknown,
  retries = 2
): Promise<{ ok: boolean; status: number; detail: string }> {
  let lastErr = '';
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) return { ok: true, status: res.status, detail: `HTTP ${res.status}` };
      lastErr = `Provider returned HTTP ${res.status}`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'Network error';
    }
    if (i < retries) {
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  return { ok: false, status: 0, detail: lastErr };
}

export async function sendSubscriptionReminder(params: {
  schoolId: string;
  schoolName: string;
  channel: ReminderChannel;
  recipient: string;
  subject: string;
  message: string;
  sentBy: string;
}) {
  const now = new Date().toISOString();
  let deliveryStatus: 'sent' | 'queued_missing_provider' | 'failed' = 'queued_missing_provider';
  let providerNote = '';

  if (params.channel === 'whatsapp') {
    if (INTEGRATION_STATUS.whatsappConfigured) {
      const result = await postJsonWithRetry(
        process.env.WHATSAPP_API_URL!,
        { Authorization: `Bearer ${process.env.WHATSAPP_API_TOKEN!}` },
        {
          messaging_product: 'whatsapp',
          to: params.recipient.replace(/\D/g, ''),
          type: 'text',
          text: { body: `${params.subject}\n\n${params.message}` },
        }
      );
      deliveryStatus = result.ok ? 'sent' : 'failed';
      providerNote = result.ok
        ? `Delivered via WhatsApp API (${result.detail}).`
        : `WhatsApp dispatch failed: ${result.detail}`;
    } else {
      providerNote =
        'Missing WHATSAPP_API_URL and WHATSAPP_API_TOKEN in environment secrets. Queued locally without fake delivery.';
    }
  } else if (params.channel === 'sms') {
    if (INTEGRATION_STATUS.smsConfigured) {
      const result = await postJsonWithRetry(
        process.env.SMS_API_URL!,
        { Authorization: `Bearer ${process.env.SMS_API_KEY!}` },
        { to: params.recipient, message: `${params.subject}: ${params.message}` }
      );
      deliveryStatus = result.ok ? 'sent' : 'failed';
      providerNote = result.ok
        ? `Delivered via SMS API (${result.detail}).`
        : `SMS dispatch failed: ${result.detail}`;
    } else {
      providerNote =
        'Missing SMS_API_URL and SMS_API_KEY in environment secrets. Queued locally without fake delivery.';
    }
  } else if (params.channel === 'email') {
    const emailWebhook = (process.env.EMAIL_HTTP_API_URL || '').trim();
    const emailApiKey = (process.env.EMAIL_HTTP_API_KEY || '').trim();
    if (emailWebhook && emailApiKey) {
      const result = await postJsonWithRetry(
        emailWebhook,
        { Authorization: `Bearer ${emailApiKey}` },
        {
          from: process.env.SMTP_FROM || 'no-reply@edvance.pk',
          to: params.recipient,
          subject: params.subject,
          text: params.message,
        }
      );
      deliveryStatus = result.ok ? 'sent' : 'failed';
      providerNote = result.ok
        ? `Delivered via Email HTTP API (${result.detail}).`
        : `Email dispatch failed: ${result.detail}`;
    } else if (INTEGRATION_STATUS.smtpConfigured) {
      providerNote =
        'SMTP host detected. For direct SMTP relay configure EMAIL_HTTP_API_URL + EMAIL_HTTP_API_KEY (Resend/Postmark/SendGrid) or attach nodemailer transport.';
    } else {
      providerNote =
        'Missing EMAIL_HTTP_API_URL / EMAIL_HTTP_API_KEY (or SMTP_HOST / SMTP_USER / SMTP_PASS). Queued locally without fake delivery.';
    }
  }

  const record = {
    id: crypto.randomUUID(),
    schoolId: params.schoolId,
    schoolName: params.schoolName,
    channel: params.channel,
    recipient: params.recipient,
    subject: params.subject,
    message: params.message,
    status: deliveryStatus,
    providerNote,
    sentBy: params.sentBy,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert('reminder_logs', record);
  return record;
}
