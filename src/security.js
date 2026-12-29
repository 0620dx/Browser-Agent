const SECRET_KEY = /(authorization|cookie|set-cookie|token|secret|password|passwd|api[-_]?key|session|csrf|xsrf|otp|验证码)/i;
export function redactObject(value, depth=0) {
  if (depth > 8) return '[MAX_DEPTH]';
  if (Array.isArray(value)) return value.slice(0,200).map(v=>redactObject(v,depth+1));
  if (value && typeof value === 'object') {
    const out={}; for (const [k,v] of Object.entries(value)) out[k]=SECRET_KEY.test(k)?'[REDACTED]':redactObject(v,depth+1); return out;
  }
  if (typeof value === 'string') return value.replace(/(Bearer\s+)[A-Za-z0-9._~+\/-]+=*/gi,'$1[REDACTED]').slice(0,100000);
  return value;
}
export function redactHeaders(headers={}) { const out={}; for (const [k,v] of Object.entries(headers)) out[k]=SECRET_KEY.test(k)?'[REDACTED]':String(v).slice(0,4000); return out; }
export function safeUrl(raw) { try { const u=new URL(raw); for (const k of [...u.searchParams.keys()]) if (SECRET_KEY.test(k)) u.searchParams.set(k,'[REDACTED]'); return u.toString(); } catch { return String(raw); } }
export function isSensitiveElement(el) {
  if (!el) return true;
  const type=(el.type||'').toLowerCase();
  const marker=[el.name,el.id,el.autocomplete,el.placeholder,el.getAttribute?.('aria-label')].filter(Boolean).join(' ');
  return ['password','hidden','file'].includes(type) || SECRET_KEY.test(marker);
}
