// Shared LINE Messaging API helpers: builds the near-expiry report and pushes
// it to one LINE group. (LINE Notify was shut down in 2025, and broadcast only
// reaches friends of the OA - a group needs a push message to its groupId.)

import { sb } from './_supabase.js';

export const ALERT_MONTHS = 6;
const MAX_CHARS = 4800;   // LINE allows 5000 per text message
const MAX_MESSAGES = 5;   // per push request

function bangkokToday() {
  const d = new Date(Date.now() + 7 * 3600 * 1000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

const thaiDate = (d) =>
  String(d.getUTCDate()).padStart(2, '0') + '/' + String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + (d.getUTCFullYear() + 543);

export async function buildAlert() {
  const today = bangkokToday();
  const limit = new Date(today);
  limit.setUTCMonth(limit.getUTCMonth() + ALERT_MONTHS);

  const rows = await sb(
    'medicines?select=code,name,unit,lot,expiry,qty&qty=gt.0&expiry=lte.' +
    limit.toISOString().slice(0, 10) + '&order=expiry.asc,name.asc'
  );

  const items = rows.map(r => {
    const expiry = new Date(r.expiry + 'T00:00:00Z');
    return { ...r, expiry, days: Math.round((expiry - today) / 86400000) };
  });
  const expired = items.filter(i => i.days <= 0);
  const soon = items.filter(i => i.days > 0);

  const line = (i) =>
    '• ' + i.name + (i.lot && i.lot !== '-' ? ' (Lot ' + i.lot + ')' : '') +
    '\n   ' + thaiDate(i.expiry) + (i.days <= 0 ? ' หมดอายุแล้ว' : ' เหลือ ' + i.days + ' วัน') +
    ' · ' + Number(i.qty).toLocaleString('en-US') + ' ' + (i.unit || '');

  const blocks = [
    '🏥 ฝ่ายเภสัชกรรมโรงพยาบาลเอราวัณ\n📋 แจ้งเตือนยาใกล้หมดอายุภายใน ' + ALERT_MONTHS + ' เดือน\n📅 ' + thaiDate(today) +
    '\n\nหมดอายุแล้ว: ' + expired.length + ' รายการ\nใกล้หมดอายุ: ' + soon.length + ' รายการ'
  ];
  if (expired.length) blocks.push('🔴 หมดอายุแล้ว', ...expired.map(line));
  if (soon.length) blocks.push('🟠 ใกล้หมดอายุ', ...soon.map(line));
  if (!items.length) blocks.push('✅ ไม่มียาที่จะหมดอายุในช่วงนี้');

  const messages = [''];
  let dropped = 0;
  for (const block of blocks) {
    const last = messages.length - 1;
    if (messages[last].length + block.length + 1 <= MAX_CHARS) {
      messages[last] += (messages[last] ? '\n' : '') + block;
    } else if (messages.length < MAX_MESSAGES) {
      messages.push(block);
    } else {
      dropped++;
    }
  }
  if (dropped) messages[messages.length - 1] += '\n…และอีก ' + dropped + ' รายการ (ดูทั้งหมดในเว็บ)';

  return { messages, expired: expired.length, soon: soon.length };
}

export function lineConfigured() {
  return Boolean(process.env.LINE_CHANNEL_ACCESS_TOKEN && process.env.LINE_GROUP_ID);
}

export async function lineCall(path, body) {
  const res = await fetch('https://api.line.me/v2/bot/' + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + process.env.LINE_CHANNEL_ACCESS_TOKEN
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error('LINE ตอบกลับ ' + res.status + ': ' + (await res.text()).slice(0, 200));
}

export async function sendAlert() {
  if (!lineConfigured()) {
    throw new Error('ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN / LINE_GROUP_ID ใน Vercel');
  }
  const report = await buildAlert();
  await lineCall('message/push', {
    to: process.env.LINE_GROUP_ID,
    messages: report.messages.map(text => ({ type: 'text', text }))
  });
  return report;
}

// Sends the same report as the preview to every friend of the OA. Meant for
// testing before the group is set up: anyone who added the OA receives it.
export async function broadcastAlert() {
  if (!process.env.LINE_CHANNEL_ACCESS_TOKEN) {
    throw new Error('ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN ใน Vercel');
  }
  const report = await buildAlert();
  await lineCall('message/broadcast', {
    messages: report.messages.map(text => ({ type: 'text', text }))
  });
  return report;
}
