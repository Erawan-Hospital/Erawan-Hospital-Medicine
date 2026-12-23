// Vercel Serverless Function: /api/line-webhook
// Only used to discover the LINE group ID: when the bot joins a group, or
// someone in the group types "groupid", it replies with the ID to put into the
// LINE_GROUP_ID env var. Replies don't count against the message quota.

import crypto from 'node:crypto';
import { lineCall } from './_line.js';

export async function POST(request) {
  const raw = await request.text();
  const secret = process.env.LINE_CHANNEL_SECRET;
  if (!secret) return new Response('LINE_CHANNEL_SECRET not set', { status: 503 });

  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(raw).digest('base64'));
  const given = Buffer.from(request.headers.get('x-line-signature') || '');
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    return new Response('bad signature', { status: 401 });
  }

  for (const event of JSON.parse(raw).events || []) {
    const id = event.source && (event.source.groupId || event.source.roomId);
    const asked = event.type === 'message' && event.message.type === 'text' &&
      event.message.text.trim().toLowerCase() === 'groupid';
    if (id && event.replyToken && (event.type === 'join' || asked)) {
      await lineCall('message/reply', {
        replyToken: event.replyToken,
        messages: [{ type: 'text', text: 'Group ID ของกลุ่มนี้ (ใส่ใน LINE_GROUP_ID ถ้ามีหลายกลุ่มคั่นด้วย , ):\n' + id }]
      });
    }
  }
  return new Response('ok');
}
