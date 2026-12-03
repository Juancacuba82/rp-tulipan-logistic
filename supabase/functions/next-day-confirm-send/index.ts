import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { isMiamiEightPmWindow, miamiTomorrowYmd, miamiYmd, formatPrettyDate } from '../_shared/miami.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

function bytesToB64url(bytes: Uint8Array) {
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function sha256Hex(text: string) {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function validEmail(v: unknown) {
  const s = String(v || '').trim();
  if (!s || s === '---') return '';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : '';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST' && req.method !== 'GET') return json({ error: 'method' }, 405);

  const cronSecret = Deno.env.get('CRON_SECRET') || '';
  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  const force = new URL(req.url).searchParams.get('force') === '1';
  if (!cronSecret || token !== cronSecret) return json({ error: 'unauthorized' }, 401);

  if (!force && !isMiamiEightPmWindow()) {
    return json({ skipped: true, reason: 'not_8pm_miami' });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const ejsService = Deno.env.get('EMAILJS_SERVICE_ID') || '';
  const ejsTemplate = Deno.env.get('EMAILJS_TEMPLATE_ID') || '';
  const ejsPublic = Deno.env.get('EMAILJS_PUBLIC_KEY') || '';
  const ejsPrivate = Deno.env.get('EMAILJS_PRIVATE_KEY') || '';
  if (!supabaseUrl || !serviceKey) return json({ error: 'missing supabase env' }, 500);
  if (!ejsService || !ejsTemplate || !ejsPublic) return json({ error: 'missing EmailJS env' }, 500);

  const db = createClient(supabaseUrl, serviceKey);
  const today = miamiYmd();
  const tomorrow = miamiTomorrowYmd();
  const confirmBase = `${supabaseUrl}/functions/v1/next-day-confirm`;

  const { data: trips, error } = await db
    .from('trips')
    .select('trip_id, date, order_no, customer, email, driver, city, pickup_address, delivery_place, size, status, next_day_confirm, next_day_confirm_for_date, next_day_confirm_sent_on')
    .eq('date', tomorrow)
    .eq('has_sales', 'YES')
    .or('is_deleted.eq.false,is_deleted.is.null')
    .not('status', 'in', '(COMPLETE,PAID,DELIVERED)')
    .limit(500);

  if (error) return json({ error: error.message }, 500);

  const sent: string[] = [];
  const skipped: string[] = [];
  const failed: { id: string; err: string }[] = [];

  for (const t of trips || []) {
    const email = validEmail(t.email);
    if (!email) {
      skipped.push(t.trip_id);
      continue;
    }
    const st = String(t.next_day_confirm || '').toLowerCase();
    const forDate = t.next_day_confirm_for_date ? String(t.next_day_confirm_for_date).slice(0, 10) : '';
    if ((st === 'yes' || st === 'no') && forDate === tomorrow) {
      skipped.push(t.trip_id);
      continue;
    }
    if (st === 'sent' && t.next_day_confirm_sent_on && String(t.next_day_confirm_sent_on).slice(0, 10) === today) {
      skipped.push(t.trip_id);
      continue;
    }

    const rawToken = bytesToB64url(crypto.getRandomValues(new Uint8Array(24)));
    const tokenHash = await sha256Hex(rawToken);
    const yesUrl = `${confirmBase}?t=${encodeURIComponent(rawToken)}&a=yes`;
    const noUrl = `${confirmBase}?t=${encodeURIComponent(rawToken)}&a=no`;
    const orderNo = t.order_no || t.trip_id;
    const driver = (t.driver && t.driver !== '---') ? t.driver : 'To be assigned';

    const templateParams = {
      to_email: email,
      to_name: t.customer || '',
      order_no: orderNo,
      trip_date: formatPrettyDate(tomorrow),
      driver,
      city: t.city || '',
      pickup: t.pickup_address || '',
      delivery: t.delivery_place || '',
      size: t.size || '',
      yes_url: yesUrl,
      no_url: noUrl,
    };

    const ejsBody: Record<string, unknown> = {
      service_id: ejsService,
      template_id: ejsTemplate,
      user_id: ejsPublic,
      template_params: templateParams,
    };
    if (ejsPrivate) ejsBody.accessToken = ejsPrivate;

    try {
      const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ejsBody),
      });
      const txt = await res.text();
      if (!res.ok) throw new Error(txt || `emailjs ${res.status}`);

      const { error: upErr } = await db.from('trips').update({
        next_day_confirm: 'sent',
        next_day_confirm_for_date: tomorrow,
        next_day_confirm_sent_at: new Date().toISOString(),
        next_day_confirm_sent_on: today,
        next_day_confirm_token_hash: tokenHash,
      }).eq('trip_id', t.trip_id);
      if (upErr) throw upErr;
      sent.push(t.trip_id);
    } catch (err) {
      failed.push({ id: t.trip_id, err: err instanceof Error ? err.message : String(err) });
    }
  }

  return json({ ok: true, tomorrow, today, sent: sent.length, skipped: skipped.length, failed });
});
