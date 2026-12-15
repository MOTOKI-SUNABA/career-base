import { timingSafeEqual } from "node:crypto";

// ICS feed of Career Base calendar events for Apple Calendar subscription.
// Requires env: SUPABASE_SECRET_KEY, CALENDAR_FEED_TOKEN.
// Optional env: CAREER_BASE_USER_ID (defaults to the most recently updated row).

export const dynamic = "force-dynamic";

interface CalendarEvent {
  id: string;
  title: string;
  date: string;
  startTime?: string;
  endTime?: string;
  category?: string;
  description?: string;
  updatedAt?: string;
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

function foldLine(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let currentBytes = 0;
  for (const char of line) {
    const charBytes = new TextEncoder().encode(char).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (currentBytes + charBytes > limit) {
      parts.push(current);
      current = char;
      currentBytes = charBytes;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }
  if (current) parts.push(current);
  return parts.join("\r\n ");
}

// JST wall time to UTC basic format (YYYYMMDDTHHMMSSZ).
function toUtcBasic(date: string, time: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day, hour - 9, minute));
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${utc.getUTCFullYear()}${pad(utc.getUTCMonth() + 1)}${pad(utc.getUTCDate())}` +
    `T${pad(utc.getUTCHours())}${pad(utc.getUTCMinutes())}00Z`
  );
}

function toDateBasic(date: string): string {
  return date.replace(/-/g, "");
}

function nextDateBasic(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${next.getUTCFullYear()}${pad(next.getUTCMonth() + 1)}${pad(next.getUTCDate())}`;
}

function buildIcs(events: CalendarEvent[]): string {
  const stamp = toUtcBasic(
    new Date().toISOString().slice(0, 10),
    new Date().toISOString().slice(11, 16),
  );
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Career Base//Calendar Feed//JA",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Career Base",
    "X-WR-TIMEZONE:Asia/Tokyo",
  ];
  for (const event of events) {
    if (!event?.id || !event?.title || !/^\d{4}-\d{2}-\d{2}$/.test(event.date ?? "")) continue;
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${event.id}@career-base`);
    lines.push(`DTSTAMP:${stamp}`);
    if (event.startTime && event.endTime) {
      lines.push(`DTSTART:${toUtcBasic(event.date, event.startTime)}`);
      lines.push(`DTEND:${toUtcBasic(event.date, event.endTime)}`);
    } else {
      // Deadline-style entries (end time only) become all-day events.
      lines.push(`DTSTART;VALUE=DATE:${toDateBasic(event.date)}`);
      lines.push(`DTEND;VALUE=DATE:${nextDateBasic(event.date)}`);
    }
    lines.push(`SUMMARY:${escapeText(event.title)}`);
    const description = [event.category, event.description].filter(Boolean).join("\n");
    if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

export async function GET(request: Request) {
  const expectedToken = process.env.CALENDAR_FEED_TOKEN;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  if (!expectedToken || !secretKey || !supabaseUrl) {
    return new Response("Calendar feed is not configured.", { status: 503 });
  }

  const token = new URL(request.url).searchParams.get("token") ?? "";
  const tokenBuffer = Buffer.from(token);
  const expectedBuffer = Buffer.from(expectedToken);
  if (tokenBuffer.length !== expectedBuffer.length || !timingSafeEqual(tokenBuffer, expectedBuffer)) {
    return new Response("Unauthorized.", { status: 401 });
  }

  const userId = process.env.CAREER_BASE_USER_ID;
  const query = userId
    ? `career_base_data?select=events&user_id=eq.${encodeURIComponent(userId)}`
    : "career_base_data?select=events,updated_at&order=updated_at.desc&limit=1";
  const response = await fetch(`${supabaseUrl}/rest/v1/${query}`, {
    headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}` },
    cache: "no-store",
  });
  if (!response.ok) {
    return new Response("Failed to load calendar data.", { status: 502 });
  }
  const rows = (await response.json()) as Array<{ events?: CalendarEvent[] }>;
  const events = Array.isArray(rows?.[0]?.events) ? rows[0].events : [];

  return new Response(buildIcs(events), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "private, max-age=300",
    },
  });
}
