// Vercel serverless function: reads a bill photo with Claude and returns structured JSON.
// Env vars: ANTHROPIC_API_KEY (required), SCAN_PASSCODE (optional), CLAUDE_MODEL (optional)

const PROMPT =
  'The attached image is a photo of a restaurant or shop bill. Read it and reply with only one JSON object, no other text, in this shape: ' +
  '{"restaurant":string,"date":string,"items":[{"name":string,"qty":number,"unit_price":number}],"charges":[{"name":string,"amount":number}],"grand_total":number}. ' +
  'restaurant is the name printed on the bill, without the address. date is the bill date as YYYY-MM-DD; Indian bills are usually DD/MM/YYYY, so read day and month carefully; use an empty string if no date is printed. ' +
  'Rules: items are the purchased lines only, with unit_price as the price for ONE unit (divide the line amount by the quantity if the receipt shows only a line amount). ' +
  'Put every tax, service charge, packing charge, delivery fee, round off and discount in charges, using the name printed on the bill; a discount or negative round off is a negative amount. ' +
  'Do not put the sub total or grand total in charges or items. grand_total is the final amount payable printed on the bill. Use plain numbers without currency symbols or commas. Use 0 or an empty list when something is missing.';

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(500).json({ error: 'server_not_configured' });

  const pass = process.env.SCAN_PASSCODE;
  if (pass && req.headers['x-passcode'] !== pass) return res.status(401).json({ error: 'bad_passcode' });

  const body = typeof req.body === 'string' ? safeParse(req.body) : req.body;
  const image = body && body.image;
  const mediaType = (body && body.mediaType) || 'image/jpeg';
  if (!image || typeof image !== 'string' || image.length > 6_000_000) return res.status(400).json({ error: 'bad_image' });
  if (!/^image\/(jpeg|png|webp|gif)$/.test(mediaType)) return res.status(400).json({ error: 'bad_image' });

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5',
        max_tokens: 2000,
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
            { type: 'text', text: PROMPT }
          ]
        }]
      })
    });
    if (r.status === 429) return res.status(429).json({ error: 'rate_limited' });
    if (!r.ok) return res.status(502).json({ error: 'upstream_error' });
    const data = await r.json();
    const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    const m = text.match(/\{[\s\S]*\}/);
    const parsed = m && safeParse(m[0]);
    if (!parsed) return res.status(502).json({ error: 'invalid_json' });
    return res.status(200).json(parsed);
  } catch (e) {
    return res.status(502).json({ error: 'upstream_error' });
  }
};

function safeParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
