// Wording for missing details, and the step that adds a customer's later reply to their open request.
const ASK = {
  origin: 'where it ships from',
  destination: 'where it is going',
  cargo: 'what you are shipping',
  weight_or_volume: 'the total weight or volume (CBM)',
  incoterm: 'the delivery terms (an Incoterm such as FOB or DAP, or just say if you want door delivery)',
  mode_conflict: 'if we should quote sea or air (full-size sea containers cannot go by air)'
};
function askList(missing) {
  const a = missing.map(m => ASK[m]).filter(Boolean);
  return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
}
function statusFor(needs_review, missing) {
  return needs_review ? 'Needs review' : missing.length ? 'Waiting for details' : 'Ready to price';
}

// prev: the tracker row. now: the new message after Parse AI logic. Pure function, so it can be tested.
function mergeFollowup(prev, now, media) {
  const norm = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const same = (a, b) => { a = norm(a); b = norm(b); return a === b || (a && b && (a.includes(b) || b.includes(a))); };
  const has = v => v !== null && v !== undefined && v !== '';

  // A full route that differs from the open request is a new request, not an answer.
  const is_new_request = !media && !!(now.is_quote_request && now.origin && now.destination && prev.origin && prev.destination &&
    !(same(now.origin, prev.origin) && same(now.destination, prev.destination)));

  // "600 kg each" after an earlier "4 pallets": multiply by the count we already have
  const count = Number(prev.pieces) || 0;
  if (count > 1 && !(Number(now.pieces) > 1)) {
    now = { ...now };
    if (now.per_piece && has(now.weight_kg)) now.weight_kg = Math.round(now.weight_kg * count * 10) / 10;
    if (now.volume_from_dimensions && has(now.volume_cbm)) now.volume_cbm = Math.round(now.volume_cbm * count * 100) / 100;
    now.pieces = count;
  }

  const out = { request_id: prev.request_id };
  const added = [];
  for (const f of ['origin', 'destination', 'weight_kg', 'volume_cbm', 'incoterm', 'pieces', 'cargo']) {
    const old = has(prev[f]) ? prev[f] : '';
    out[f] = old;
    if (!now.is_quote_request || !has(now[f]) || String(now[f]) === String(old)) continue;
    if (f === 'cargo' && old) continue;                 // keep the first description, the new one is in the summary
    out[f] = now[f]; added.push(f);
  }
  out.mode = prev.mode || 'unknown';
  // The AI may guess sea from "FOB". Only replace a known mode when the customer actually names one.
  const modeSaid = /\b(air|sea|ocean|road|truck|rail|train|courier|express|ship by)\b|جو|بحر|بري|avion|mer|route|авиа|мор/i.test(String(now.body || ''));
  if (now.is_quote_request && now.mode && now.mode !== 'unknown' && now.mode !== out.mode && (out.mode === 'unknown' || modeSaid)) { out.mode = now.mode; added.push('mode'); }
  out.urgency = prev.urgency || 'normal';
  if (now.is_quote_request && now.urgency === 'urgent' && out.urgency !== 'urgent') { out.urgency = 'urgent'; added.push('urgency'); }

  let missing = String(prev.missing || '').split(',').map(x => x.trim()).filter(Boolean);
  missing = missing.filter(m => m === 'weight_or_volume' ? !has(out.weight_kg) && !has(out.volume_cbm)
    : m === 'mode_conflict' ? !added.includes('mode') : m === 'incoterm' ? !out.incoterm && out.mode !== 'courier' : !has(out[m]));

  const wasReview = /^true$/i.test(String(prev.needs_review));
  const fixedRoute = (!prev.origin || !prev.destination) && out.origin && out.destination;
  const review = media || now.dangerous_goods || missing.includes('mode_conflict') || (wasReview && !fixedRoute);
  // Once a person has moved the request on (Quoted, Won...), never change its status or answer for them.
  const open = ['', 'new', 'needs review', 'waiting for details', 'ready to price'].includes(String(prev.status || '').toLowerCase().trim());

  const changed = media || added.length > 0;
  out.missing = missing.join(', ');
  out.needs_review = review;
  out.status = open ? statusFor(review, missing) : prev.status;
  if (changed) out.summary = [prev.summary, 'Follow-up: ' + (media ? `customer sent a ${now.wa_type || 'file'}, please open it` : now.summary)].filter(Boolean).join(' | ').slice(0, 1500);
  const first = String(prev.customer_name || now.customer_name || '').split(' ')[0] || 'there';
  const reply = media ? `Hi ${first}, thanks, we have received your file and added it to your request. A person will look at it.`
    : missing.length ? `Hi ${first}, thanks, I have added that to your request. To price it, could you also tell us ${askList(missing)}?`
    : `Hi ${first}, thanks, that is everything we need. Your full request is with the team for pricing.`;
  return { ...out, changed, is_new_request, should_reply: changed && open && !is_new_request, reply, added };
}
if (typeof module !== 'undefined') module.exports = { askList, statusFor, mergeFollowup };
