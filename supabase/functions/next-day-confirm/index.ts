import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

function page(title: string, color: string, body: string) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
    font-family:Outfit,system-ui,sans-serif;background:#0f172a;color:#e2e8f0;}
  .card{max-width:420px;width:92vw;background:#1e293b;border-radius:16px;padding:28px 24px;
    border-top:6px solid ${color};text-align:center;box-shadow:0 20px 50px rgba(0,0,0,.35);}
  h1{margin:0 0 10px;font-size:1.4rem;}
  p{margin:0;line-height:1.5;color:#cbd5e1;font-weight:600;}
</style></head>
<body><div class="card"><h1>${title}</h1><p>${body}</p></div></body></html>`;
}

function html(status: number, title: string, color: string, body: string) {
  return new Response(page(title, color, body), {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

async function sha256Hex(text: string) {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const t = (url.searchParams.get('t') || '').trim();
  const a = (url.searchParams.get('a') || '').trim().toLowerCase();
  if (!t || (a !== 'yes' && a !== 'no')) {
    return html(400, 'Invalid link', '#f87171', 'This confirmation link is missing data. Ask RP Tulipan to resend it.');
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!supabaseUrl || !serviceKey) {
    return html(500, 'Server error', '#f87171', 'Confirmation is not configured yet.');
  }

  const db = createClient(supabaseUrl, serviceKey);
  const tokenHash = await sha256Hex(t);
  const { data: trip, error } = await db
    .from('trips')
    .select('trip_id, order_no, driver, next_day_confirm')
    .eq('next_day_confirm_token_hash', tokenHash)
    .maybeSingle();

  if (error || !trip) {
    return html(404, 'Link expired', '#fb923c', 'This link is not valid anymore. Contact RP Tulipan if you still need to confirm.');
  }

  const current = String(trip.next_day_confirm || '').toLowerCase();
  const order = trip.order_no || trip.trip_id;
  if (current === 'yes' || current === 'no') {
    if (current === a) {
      return html(200, current === 'yes' ? 'Already confirmed' : 'Already cancelled',
        current === 'yes' ? '#34d399' : '#f87171',
        `Order ${order} was already marked as ${current === 'yes' ? 'YES' : 'NO'}.`);
    }
    return html(200, 'Already answered', '#fb923c',
      `Order ${order} was already answered (${current.toUpperCase()}). Contact RP Tulipan to change it.`);
  }

  const patch: Record<string, unknown> = {
    next_day_confirm: a,
    next_day_confirm_at: new Date().toISOString(),
  };
  if (a === 'no') {
    patch.driver = '---';
    patch.driver_started_at = null;
    patch.driver_started_by = null;
  }

  const { error: upErr } = await db.from('trips').update(patch).eq('trip_id', trip.trip_id);
  if (upErr) {
    return html(500, 'Could not save', '#f87171', 'Please try again or call RP Tulipan.');
  }

  if (a === 'yes') {
    return html(200, 'Confirmed', '#34d399',
      `Thanks. Order ${order} is confirmed for tomorrow.`);
  }
  return html(200, 'Cancelled', '#f87171',
    `Order ${order} was cancelled. The assigned driver was cleared.`);
});
