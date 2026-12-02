import { GoogleGenAI, Type } from '@google/genai';
import type { Announcement, AnnouncementPriority, PushDeliveryRecord } from '../types/campus.ts';
import { callGroqChat } from './aiOrchestrator.ts';

export type CanonicalPriority = 'low' | 'medium' | 'critical';

export function normalizeAnnouncementPriority(raw?: string): CanonicalPriority {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'critical' || val === 'urgent' || val === 'high') return 'critical';
  if (val === 'medium' || val === 'important') return 'medium';
  return 'low';
}

export function formatPriorityLabel(priority: AnnouncementPriority): 'Low' | 'Medium' | 'Critical' {
  const norm = normalizeAnnouncementPriority(priority);
  if (norm === 'critical') return 'Critical';
  if (norm === 'medium') return 'Medium';
  return 'Low';
}

export interface PriorityClassificationResult {
  suggestedPriority: CanonicalPriority;
  suggestedAudience: string;
  summary: string;
  reason: string;
  source: 'gemini' | 'groq' | 'local_engine';
}

/**
 * Classifies a campus announcement into Low, Medium, or Critical priority,
 * suggests target audience, and produces a 1-sentence summary.
 */
export async function classifyAnnouncementPriority(params: {
  title: string;
  body: string;
  geminiClient: GoogleGenAI | null;
  geminiModel?: string;
}): Promise<PriorityClassificationResult> {
  const combined = `${params.title} ${params.body}`.trim();

  // 1. Primary: Gemini
  if (params.geminiClient) {
    try {
      const response = await Promise.race([
        params.geminiClient.models.generateContent({
          model: params.geminiModel || 'gemini-3.1-flash-lite',
          contents: `Classify this university announcement into priority level ("low", "medium", or "critical"):
- "critical": exam schedule shifts, postponements, cancellations, hall tickets, mandatory today/tomorrow deadlines, emergencies.
- "medium": new assignments, lab schedules, lecture notes/textbooks posted, upcoming internal test reminders.
- "low": general campus notices, club events, optional seminars, informational updates.

Return JSON with suggestedPriority ("low" | "medium" | "critical"), suggestedAudience, summary (1 crisp sentence), and reason.
Title: ${params.title}
Body: ${params.body}`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                suggestedPriority: { type: Type.STRING },
                suggestedAudience: { type: Type.STRING },
                summary: { type: Type.STRING },
                reason: { type: Type.STRING },
              },
              required: ['suggestedPriority', 'suggestedAudience', 'summary', 'reason'],
            },
          },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Gemini announcement classification timed out')), 7000)
        ),
      ]);
      const parsed = JSON.parse((response.text || '{}').trim()) as Record<string, unknown>;
      return {
        suggestedPriority: normalizeAnnouncementPriority(String(parsed.suggestedPriority || 'low')),
        suggestedAudience: String(parsed.suggestedAudience || 'All Semester V Students'),
        summary: String(parsed.summary || params.body.slice(0, 140)),
        reason: String(parsed.reason || 'Classified by Gemini priority model.'),
        source: 'gemini',
      };
    } catch {
      // Fall through to Groq
    }
  }

  // 2. Secondary: Groq
  try {
    const groqRes = await callGroqChat({
      systemPrompt:
        'Classify a university announcement and return strictly JSON: {"suggestedPriority":"low"|"medium"|"critical","suggestedAudience":"...","summary":"concise 1-sentence summary","reason":"short reason"}.',
      userPrompt: `Title: ${params.title}\nBody: ${params.body}`,
      maxTokens: 250,
      jsonMode: true,
    });
    const parsed = JSON.parse(groqRes.text) as Record<string, unknown>;
    return {
      suggestedPriority: normalizeAnnouncementPriority(String(parsed.suggestedPriority || 'low')),
      suggestedAudience: String(parsed.suggestedAudience || 'All Semester V Students'),
      summary: String(parsed.summary || params.body.slice(0, 140)),
      reason: String(parsed.reason || 'Classified by Groq priority model.'),
      source: 'groq',
    };
  } catch {
    // Fall through to deterministic classifier
  }

  // 3. Deterministic Rule-Based Priority Classifier
  const isCritical =
    /\b(exam|examination|reschedul|postpon|cancel|urgent|mandatory|hall\s*ticket|viva|deadline\s+today|tomorrow|emergency|shift|suspended)\b/i.test(
      combined
    );
  const isMedium =
    /\b(assignment|submission|lab|quiz|test|syllabus|notes|textbook|workshop|schedule|due)\b/i.test(
      combined
    );

  const suggestedPriority: CanonicalPriority = isCritical
    ? 'critical'
    : isMedium
      ? 'medium'
      : 'low';

  const summary = params.body
    .trim()
    .split(/(?<=[.!?])\s+/)
    .slice(0, 2)
    .join(' ')
    .slice(0, 160);

  return {
    suggestedPriority,
    suggestedAudience: /CS501|BCS501|DBMS/i.test(combined)
      ? 'CSE-5A · CSE-5B'
      : 'All Semester V Students',
    summary,
    reason: isCritical
      ? 'Detected critical academic/exam schedule keywords.'
      : isMedium
        ? 'Detected coursework/assignment/material keywords.'
        : 'General informational notice.',
    source: 'local_engine',
  };
}

/**
 * Dispatches real-time push alerts for Critical announcements via:
 * 1. Live Web Push SSE broadcast (active connected browser clients)
 * 2. Telegram Bot API (when TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID are configured)
 * 3. Email via Resend API (when RESEND_API_KEY + ALERT_EMAIL_TO are configured)
 * 4. Generic Push Webhook (when PUSH_WEBHOOK_URL is configured)
 */
export async function dispatchCriticalPushNotifications(
  announcement: Announcement,
  broadcastWebPush: (payload: unknown) => number
): Promise<PushDeliveryRecord[]> {
  const results: PushDeliveryRecord[] = [];

  // 1. Real-time Web Push (Server-Sent Events -> Browser Notification API)
  const recipientCount = broadcastWebPush({
    type: 'critical_announcement',
    announcement,
    timestamp: new Date().toISOString(),
  });
  results.push({
    channel: 'web_push_sse',
    status: 'sent',
    detail: `Broadcasted live Web Push event to ${recipientCount} connected client(s).`,
  });

  const formattedMsg = `🚨 CRITICAL CAMPUS ALERT: ${announcement.title}\nAudience: ${announcement.targetAudience}\n\n${announcement.aiSummary || announcement.body}`;

  // 2. Telegram Bot API
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (tgToken && tgChatId) {
    try {
      const tgRes = await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: tgChatId,
          text: formattedMsg,
        }),
        signal: AbortSignal.timeout(6000),
      });
      if (tgRes.ok) {
        results.push({
          channel: 'telegram',
          status: 'sent',
          detail: `Delivered Telegram push to chat ${tgChatId}.`,
        });
      } else {
        results.push({
          channel: 'telegram',
          status: 'failed',
          detail: `Telegram API returned HTTP ${tgRes.status}.`,
        });
      }
    } catch (err) {
      results.push({
        channel: 'telegram',
        status: 'failed',
        detail: err instanceof Error ? err.message : 'Telegram dispatch error',
      });
    }
  } else {
    results.push({
      channel: 'telegram',
      status: 'skipped',
      detail: 'Set TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID in .env to enable Telegram Bot push.',
    });
  }

  // 3. Email via Resend API
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const emailTo = (process.env.ALERT_EMAIL_TO || '').trim();
  const emailFrom = (process.env.ALERT_EMAIL_FROM || 'CampusConnect Alerts <onboarding@resend.dev>').trim();
  if (resendKey && emailTo) {
    try {
      const mailRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resendKey}`,
        },
        body: JSON.stringify({
          from: emailFrom,
          to: emailTo.split(',').map((e) => e.trim()).filter(Boolean),
          subject: `[CRITICAL] ${announcement.title}`,
          text: formattedMsg,
        }),
        signal: AbortSignal.timeout(6000),
      });
      if (mailRes.ok) {
        results.push({
          channel: 'email_resend',
          status: 'sent',
          detail: `Email alert sent to ${emailTo}.`,
        });
      } else {
        results.push({
          channel: 'email_resend',
          status: 'failed',
          detail: `Email API returned HTTP ${mailRes.status}.`,
        });
      }
    } catch (err) {
      results.push({
        channel: 'email_resend',
        status: 'failed',
        detail: err instanceof Error ? err.message : 'Email dispatch error',
      });
    }
  } else {
    results.push({
      channel: 'email_resend',
      status: 'skipped',
      detail: 'Set RESEND_API_KEY & ALERT_EMAIL_TO in .env to enable Email push.',
    });
  }

  // 4. Optional Push Webhook
  const webhookUrl = (process.env.PUSH_WEBHOOK_URL || '').trim();
  if (webhookUrl) {
    try {
      const whRes = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'critical_announcement',
          announcement,
        }),
        signal: AbortSignal.timeout(6000),
      });
      results.push({
        channel: 'webhook',
        status: whRes.ok ? 'sent' : 'failed',
        detail: whRes.ok ? 'Delivered to push webhook.' : `Webhook returned HTTP ${whRes.status}.`,
      });
    } catch (err) {
      results.push({
        channel: 'webhook',
        status: 'failed',
        detail: err instanceof Error ? err.message : 'Webhook error',
      });
    }
  }

  return results;
}
