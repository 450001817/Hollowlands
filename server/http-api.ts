// The account routes. A signed-in browser holds an HttpOnly session cookie; the WebSocket connection carries the same
// cookie, so online play knows whose account it is without the page ever handling the session.
//   GET  /api/config          which sign-in is set up (the Google client id)
//   GET  /api/me              the signed-in account (or { me: null })
//   POST /api/auth/google     sign in with a Google ID token (Google's popup)
//   POST /auth/google         Google's redirect sign-in (iPhone, iPad and Safari), then back to the game
//   POST /api/signout
//   POST /api/data            save one of the player's records { key, value }
//   POST /api/import          a new account takes this browser's profile, decks and career { data }
//   POST /api/market/buy      buy a card from today's stall { day, slot }
//   POST /api/market/pack     buy and open a pack { day, set }
//   GET  /api/admin/find?q=   admins: accounts whose player name contains q
//   POST /api/admin/devtest   admins: turn dev test mode on or off for an account { id, on }
import type http from 'node:http';
import { type Account, UserError, buyCard, buyPack, bySession, findAccounts, googleClientId, googleLogin, importData, meView, setData, setDevTest, signOut, SESSION_MAX_AGE } from './accounts';

/** Something changed on an account outside its own requests (an admin set dev test mode): tell its open games. */
let accountChanged: (a: Account) => void = () => {};
export function onAccountChanged(f: (a: Account) => void) { accountChanged = f; }
import { log } from './common';

export const SESSION_COOKIE = 'hl_session';

export function cookies(req: http.IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const k = part.indexOf('=');
    if (k > 0) { try { out[part.slice(0, k).trim()] = decodeURIComponent(part.slice(k + 1).trim()); } catch { /* skip it */ } }
  }
  return out;
}
export const accountOf = (req: http.IncomingMessage) => bySession(cookies(req)[SESSION_COOKIE]);

const secure = (req: http.IncomingMessage) => String(req.headers['x-forwarded-proto'] ?? '').startsWith('https') || !!(req.socket as { encrypted?: boolean }).encrypted;
function setSession(req: http.IncomingMessage, res: http.ServerResponse, token: string | null) {
  const attrs = ['Path=/', 'HttpOnly', 'SameSite=Lax', token ? `Max-Age=${SESSION_MAX_AGE}` : 'Max-Age=0', ...(secure(req) ? ['Secure'] : [])];
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token ? encodeURIComponent(token) : ''}; ${attrs.join('; ')}`);
}
function json(res: http.ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function readBody(req: http.IncomingMessage, limit = 256 * 1024): Promise<string> {
  return new Promise((done, fail) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => { size += c.length; if (size > limit) { fail(new UserError('That is too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => done(Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });
}
/** Only this site's own pages may change an account (a form on another site can't). */
function sameSite(req: http.IncomingMessage) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

/** Handle an account route; false if the request isn't one. */
export async function handleApi(req: http.IncomingMessage, res: http.ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://x');
  const route = `${req.method} ${url.pathname}`;
  try {
    switch (route) {
      case 'GET /api/config': json(res, 200, { google: googleClientId() || null }); return true;
      case 'GET /api/me': { const a = accountOf(req); json(res, 200, { me: a ? meView(a) : null }); return true; }
      case 'POST /api/auth/google': {
        if (!sameSite(req)) throw new UserError('Sign in from the game itself.');
        const body = JSON.parse((await readBody(req)) || '{}');
        const r = await googleLogin(body.credential);
        setSession(req, res, r.session);
        json(res, 200, { me: meView(r.account), fresh: r.fresh });
        return true;
      }
      case 'POST /auth/google': {
        // Google posts a form here (its redirect sign-in). The g_csrf_token cookie must match the posted field.
        const form = new URLSearchParams(await readBody(req));
        const csrf = form.get('g_csrf_token');
        if (!csrf || csrf !== cookies(req).g_csrf_token) { res.writeHead(303, { Location: '/?signin=failed' }); res.end(); return true; }
        try {
          const r = await googleLogin(form.get('credential'));
          setSession(req, res, r.session);
          res.writeHead(303, { Location: r.fresh ? '/?signin=new' : '/' });
        } catch (e) {
          log('google redirect sign-in failed', (e as Error).message);
          res.writeHead(303, { Location: '/?signin=failed' });
        }
        res.end();
        return true;
      }
      case 'GET /api/admin/find': {
        const a = accountOf(req);
        if (!a?.admin) { json(res, 403, { error: 'Only admins can do that.' }); return true; }
        json(res, 200, { accounts: findAccounts(url.searchParams.get('q') ?? '') });
        return true;
      }
      case 'POST /api/admin/devtest': {
        if (!sameSite(req)) throw new UserError('Use the game itself.');
        const a = accountOf(req);
        if (!a?.admin) { json(res, 403, { error: 'Only admins can do that.' }); return true; }
        const body = JSON.parse((await readBody(req)) || '{}');
        const target = setDevTest(a, String(body.id ?? ''), body.on === true);
        accountChanged(target);
        json(res, 200, { ok: true, devTest: !!target.devTest });
        return true;
      }
      case 'POST /api/market/buy': case 'POST /api/market/pack': {
        if (!sameSite(req)) throw new UserError('Shop from the game itself.');
        const a = accountOf(req);
        if (!a) { json(res, 401, { error: 'Please sign in first.' }); return true; }
        const body = JSON.parse((await readBody(req)) || '{}');
        if (route === 'POST /api/market/buy') { const card = buyCard(a, body.day, body.slot); json(res, 200, { me: meView(a), card }); }
        else { const pack = buyPack(a, body.day, body.set); json(res, 200, { me: meView(a), pack }); }
        accountChanged(a);
        return true;
      }
      case 'POST /api/signout': signOut(cookies(req)[SESSION_COOKIE]); setSession(req, res, null); json(res, 200, { ok: true }); return true;
      case 'POST /api/data': case 'POST /api/import': {
        if (!sameSite(req)) throw new UserError('Save from the game itself.');
        const a = accountOf(req);
        if (!a) { json(res, 401, { error: 'Please sign in first.' }); return true; }
        const body = JSON.parse((await readBody(req)) || '{}');
        if (route === 'POST /api/data') setData(a, body.key, body.value); else importData(a, body.data);
        json(res, 200, { me: meView(a) });
        return true;
      }
    }
  } catch (e) {
    if (e instanceof UserError) json(res, 400, { error: e.message });
    else if (e instanceof SyntaxError) json(res, 400, { error: 'That request could not be read.' });
    else { log('api error', route, e); json(res, 500, { error: 'Something went wrong on the server.' }); }
    return true;
  }
  return false;
}
