// Shared LINE Messaging API helpers: builds the near-expiry report and pushes
// it to the LINE groups. (LINE Notify was shut down in 2025, and broadcast only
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

// Date n calendar months earlier; 31 Aug minus 6 months is 28/29 Feb, not 3 Mar.
function monthsBefore(date, n) {
  const y = date.getUTCFullYear(), m = date.getUTCMonth() - n;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(date.getUTCDate(), lastDay)));
}

// Stages by time left, most urgent first. from() is the day an item enters one.
// Each stage also has its own reminder round; see roundFor().
const STAGES = [
  { from: (e) => new Date(e.getTime() - 15 * 86400000), title: '‼️🚨 เร่งด่วนมาก: ภายใน 15 วัน', short: 'ภายใน 15 วัน', mark: '‼️ ' },
  { from: (e) => monthsBefore(e, 1), title: '🔴 ภายใน 1 เดือน', short: 'ภายใน 1 เดือน', mark: '• ' },
  { from: (e) => monthsBefore(e, 3), title: '🟠 ภายใน 3 เดือน', short: 'ภายใน 3 เดือน', mark: '• ' },
  { from: (e) => monthsBefore(e, ALERT_MONTHS), title: '🟡 ภายใน 6 เดือน', short: 'ภายใน 6 เดือน', mark: '• ' }
];

// Calendar rounds, as an index into STAGES (the widest one due that day wins):
// 6 months: 1 Jan/Jul · 3 months: 1 Apr/Oct · 1 month: every 1st · 15 days: every 16th.
function roundFor(date) {
  if (date.getUTCDate() === 16) return 0;
  if (date.getUTCDate() !== 1) return null;
  const m = date.getUTCMonth();
  return m % 6 === 0 ? 3 : m % 3 === 0 ? 2 : 1;
}

// round limits the report to that stage and the more urgent ones.
export async function buildAlert(round = STAGES.length - 1) {
  const today = bangkokToday();
  const limit = new Date(today);
  limit.setUTCDate(limit.getUTCDate() + 190);   // a bit past 6 months; stages filter exactly

  const rows = await sb(
    'medicines?select=code,name,lot,expiry&qty=gt.0&expiry=lte.' +
    limit.toISOString().slice(0, 10) + '&order=expiry.asc,name.asc'
  );

  const items = rows.map(r => {
    const expiry = new Date(r.expiry + 'T00:00:00Z');
    const days = Math.round((expiry - today) / 86400000);
    const stage = days <= 0 ? -1 : STAGES.findIndex(s => today >= s.from(expiry));
    return { ...r, expiry, days, stage: STAGES[stage], inRound: days <= 0 || (stage >= 0 && stage <= round) };
  }).filter(i => i.inRound);
  const expired = items.filter(i => i.days <= 0);
  const soon = items.filter(i => i.days > 0);
  const urgent = soon.filter(i => i.stage === STAGES[0]);

  const line = (i) =>
    (i.days <= 0 ? '• ' : i.stage.mark) + i.name + (i.lot && i.lot !== '-' ? ' (Lot ' + i.lot + ')' : '') +
    '\n   ' + thaiDate(i.expiry) + (i.days <= 0 ? ' หมดอายุแล้ว' : ' เหลือ ' + i.days + ' วัน');

  const stages = STAGES.map(s => ({ ...s, items: soon.filter(i => i.stage === s) })).filter(s => s.items.length);
  const blocks = [
    '🏥 ฝ่ายเภสัชกรรมโรงพยาบาลเอราวัณ\n📋 แจ้งเตือนยาใกล้หมดอายุ' + STAGES[round].short + '\n📅 ' + thaiDate(today) +
    (urgent.length ? '\n\n❗❗ ด่วน: ยาจะหมดอายุภายใน 15 วัน ' + urgent.length + ' รายการ ❗❗' : '') +
    '\n\nหมดอายุแล้ว: ' + expired.length + ' รายการ' +
    stages.map(s => '\n' + s.short + ': ' + s.items.length + ' รายการ').join('')
  ];
  for (const s of stages.filter(s => s.items.includes(urgent[0]))) blocks.push(s.title, ...s.items.map(line));
  if (expired.length) blocks.push('⛔ หมดอายุแล้ว', ...expired.map(line));
  for (const s of stages.filter(s => !s.items.includes(urgent[0]))) blocks.push(s.title, ...s.items.map(line));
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

// LINE_GROUP_ID holds one or more group IDs, separated by commas.
const groupIds = () => [...new Set((process.env.LINE_GROUP_ID || '').split(/[\s,;]+/).filter(Boolean))];

export function lineConfigured() {
  return Boolean(process.env.LINE_CHANNEL_ACCESS_TOKEN && groupIds().length);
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

export async function sendAlert({ scheduled = false } = {}) {
  if (!lineConfigured()) {
    throw new Error('ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN / LINE_GROUP_ID ใน Vercel');
  }
  // A manual send always reports the full 6 months.
  const round = scheduled ? roundFor(bangkokToday()) : STAGES.length - 1;
  if (round === null) return { sent: false, expired: 0, soon: 0 };
  const report = await buildAlert(round);
  // The 1-month and 15-day rounds stay quiet when nothing is coming up.
  if (scheduled && round <= 1 && !report.soon) return { ...report, sent: false };
  // One group failing (bot removed, wrong ID) must not stop the others.
  const messages = report.messages.map(text => ({ type: 'text', text }));
  const ids = groupIds();
  const failed = [];
  for (const to of ids) {
    try {
      await lineCall('message/push', { to, messages });
    } catch (err) {
      failed.push('กลุ่ม …' + to.slice(-4) + ' (' + err.message + ')');
    }
  }
  if (failed.length) {
    throw new Error('ส่งสำเร็จ ' + (ids.length - failed.length) + ' จาก ' + ids.length + ' กลุ่ม ไม่สำเร็จ: ' + failed.join(', '));
  }
  return { ...report, groups: ids.length };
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
