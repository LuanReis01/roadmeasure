import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { allowedEndpoint } from './worker';
import { b64url, b64urlDecode, encrypt, vapidPublicKey } from './webpush';

const P256 = { name: 'ECDH', namedCurve: 'P-256' } as const;
const SECRET = 's'.repeat(40);

describe('cifra aes128gcm', () => {
  it('reproduz byte a byte o exemplo do RFC 8291 (anexo A)', async () => {
    const pub = b64urlDecode('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
    const jwk = { kty: 'EC', crv: 'P-256', x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33)), ext: true };
    const keys = {
      publicKey: await crypto.subtle.importKey('raw', pub, P256, true, []),
      privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, P256, true, ['deriveBits']),
    };
    const out = await encrypt(
      { endpoint: '', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      'When I grow up, I want to be a watermelon',
      { keys, salt: b64urlDecode('DGv6ra1nlYgDCS1FRnbzlw') },
    );
    expect(b64url(out)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });
});

describe('serviço de envio', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function setup() {
    const vapid = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey('jwk', vapid.privateKey)) as JsonWebKey;
    const device = (await crypto.subtle.generateKey(P256, true, ['deriveBits'])) as CryptoKeyPair;
    const p256dh = b64url((await crypto.subtle.exportKey('raw', device.publicKey)) as ArrayBuffer);
    const sub = (endpoint: string) => ({ endpoint, p256dh, auth: b64url(crypto.getRandomValues(new Uint8Array(16))) });
    return { vapid, jwk, sub, env: { VAPID_JWK: JSON.stringify(jwk), PUSH_SECRET: SECRET } };
  }
  const post = (body: unknown, secret = SECRET) =>
    new Request('https://app.example/api/push', { method: 'POST', headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });

  it('entrega a chave pública e nunca a privada', async () => {
    const { env, jwk } = await setup();
    const text = await (await worker.fetch(new Request('https://app.example/api/push/key'), env)).text();
    expect(JSON.parse(text)).toEqual({ key: vapidPublicKey(jwk) });
    expect(text).not.toContain(jwk.d!);
    expect((await worker.fetch(new Request('https://app.example/api/push/key'), {})).status).toBe(404);
  });

  it('sem o segredo certo não envia nada', async () => {
    const { env, sub } = await setup();
    const net = vi.fn();
    vi.stubGlobal('fetch', net);
    const body = { subscriptions: [sub('https://fcm.googleapis.com/fcm/send/1')], payload: { title: 'x' } };
    expect((await worker.fetch(post(body, 'errado'), env)).status).toBe(401);
    expect((await worker.fetch(post(body), { VAPID_JWK: env.VAPID_JWK })).status).toBe(503);
    expect(net).not.toHaveBeenCalled();
  });

  it('envia com VAPID válido, separa aparelhos mortos e recusa endereços estranhos', async () => {
    const { env, sub, vapid } = await setup();
    const net = vi.fn(async (url: string, _init: RequestInit) => new Response(null, { status: url.endsWith('/morto') ? 410 : url.endsWith('/falha') ? 500 : 201 }));
    vi.stubGlobal('fetch', net);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const eps = ['https://fcm.googleapis.com/fcm/send/ok', 'https://web.push.apple.com/morto', 'https://updates.push.services.mozilla.com/falha', 'https://interno.example/x'];
    const res = await worker.fetch(post({ subscriptions: eps.map(sub), payload: { title: 't', projectId: '00000000-0000-4000-8000-000000000001' } }), env);
    expect(await res.json()).toEqual({ sent: 1, failed: 1, expired: expect.arrayContaining([eps[1], eps[3]]) });
    expect(net).toHaveBeenCalledTimes(3);
    const h = net.mock.calls.find((c) => c[0] === eps[0])![1].headers as Record<string, string>;
    expect(h).toMatchObject({ 'Content-Encoding': 'aes128gcm', TTL: '259200', Topic: '00000000000040008000000000000001' });
    const [, jwt] = /^vapid t=([^,]+), k=/.exec(h.Authorization)!;
    const [head, claims, sig] = jwt.split('.');
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, vapid.publicKey, b64urlDecode(sig), new TextEncoder().encode(`${head}.${claims}`))).toBe(true);
    const c = JSON.parse(atob(claims)) as { aud: string; sub: string; exp: number };
    expect(c).toMatchObject({ aud: 'https://fcm.googleapis.com', sub: 'https://app.example' });
    expect(c.exp - Date.now() / 1000).toBeLessThan(24 * 3600);
  });

  it('pedidos mal formados dão 400; o resto vai para os ficheiros da aplicação', async () => {
    const { env } = await setup();
    expect((await worker.fetch(post({ payload: {} }), env)).status).toBe(400);
    expect((await worker.fetch(new Request('https://app.example/api/outro'), env)).status).toBe(404);
    const ASSETS = { fetch: vi.fn(async () => new Response('app')) };
    expect(await (await worker.fetch(new Request('https://app.example/x'), { ...env, ASSETS })).text()).toBe('app');
  });

  it('só aceita os serviços de push dos navegadores', () => {
    for (const ok of ['https://fcm.googleapis.com/a', 'https://web.push.apple.com/a', 'https://wns2-par02p.notify.windows.com/w/?token=a', 'https://updates.push.services.mozilla.com/wpush/v2/a']) expect(allowedEndpoint(ok)).toBe(true);
    for (const no of ['http://fcm.googleapis.com/a', 'https://fcm.googleapis.com.mau.example/a', 'https://mauapple.com/a', 'https://xpush.apple.com/a', 'https://u:p@fcm.googleapis.com/a', 'https://fcm.googleapis.com:8443/', 'x']) expect(allowedEndpoint(no)).toBe(false);
  });
});
