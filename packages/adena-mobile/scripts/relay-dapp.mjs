#!/usr/bin/env node
/* global WebSocket */
import { createCipheriv, createDecipheriv, createHash, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto';

// Plays a web dApp over the Adena relay for manual testing (Node 22+, global WebSocket).
//
//   node scripts/relay-dapp.mjs --relay wss://relay.example
//   node scripts/relay-dapp.mjs --relay ws://127.0.0.1:8082 --caller g1... --send g1...:1ugnot
//
// Prints a pairing link to show as a QR code (e.g. `qrencode -t ansiutf8 '<link>'`), waits for the wallet to
// approve, then sends one transaction request when --send <to>:<coins> or --call <pkg>:<func>[:arg1,arg2] is
// given, or one message request with --data <text> --purpose <domain/Action>, prints the answer and ends the
// session. Flags: --chain <chainId> (default gnoland-1), --sign-only,
// --name <dApp name>, --url <https dApp URL>, --keep (leave the session open).

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);

  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
};
const has = name => args.includes(`--${name}`);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const relay = flag('relay') ?? fail('--relay <wss://…> is required');
const chainId = flag('chain', 'gnoland-1');
const b64url = bytes => Buffer.from(bytes).toString('base64url');
const topicOf = key => createHash('sha256').update(key).digest('hex');

// Envelope: 0x00 || nonce(12) || ChaCha20-Poly1305(key, nonce, JSON) || tag(16), base64.
const seal = (key, body) => {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
  const sealed = Buffer.concat([cipher.update(JSON.stringify(body), 'utf8'), cipher.final(), cipher.getAuthTag()]);

  return Buffer.concat([Buffer.from([0]), nonce, sealed]).toString('base64');
};
const open = (key, message) => {
  const envelope = Buffer.from(message, 'base64');
  const decipher = createDecipheriv('chacha20-poly1305', key, envelope.subarray(1, 13), { authTagLength: 16 });

  decipher.setAuthTag(envelope.subarray(envelope.length - 16));
  return JSON.parse(Buffer.concat([decipher.update(envelope.subarray(13, envelope.length - 16)), decipher.final()]).toString('utf8'));
};

const X25519_SPKI = Buffer.from('302a300506032b656e032100', 'hex');
const { privateKey, publicKey } = generateKeyPairSync('x25519');
const publicRaw = publicKey.export({ format: 'der', type: 'spki' }).subarray(X25519_SPKI.length);
const sessionKeyFrom = (walletPublic, pairingKey) => {
  const peer = createPublicKey({ key: Buffer.concat([X25519_SPKI, Buffer.from(walletPublic, 'base64url')]), format: 'der', type: 'spki' });

  return Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey, publicKey: peer }), pairingKey, 'adena-relay-session-v1', 32));
};

const caller = () => flag('caller') ?? fail('--caller <your g1 address> is required');
const messages = [];

for (let index = 0; index < args.length; index++) {
  const value = args[index + 1];

  if (args[index] === '--send') {
    const [to, coins] = (value ?? '').split(':');

    messages.push({ type: '/bank.MsgSend', value: { from_address: caller(), to_address: to, amount: coins } });
  }
  else if (args[index] === '--call') {
    const [pkg, func, argList = ''] = (value ?? '').split(':');

    messages.push({ type: '/vm.m_call', value: { caller: caller(), send: '', pkg_path: pkg, func, args: argList.split(',').filter(Boolean) } });
  }
}

const socket = new WebSocket(`${relay.replace(/\/+$/, '')}/v1/relay?clientId=${randomBytes(32).toString('hex')}`);
const pending = new Map();
const handlers = new Map();
let nextId = 1;
const call = (method, params) => new Promise((resolve, reject) => {
  const id = nextId++;

  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});

socket.addEventListener('message', ({ data }) => {
  const frame = JSON.parse(String(data));

  if (typeof frame.id === 'number') {
    const entry = pending.get(frame.id);

    pending.delete(frame.id);
    return frame.error ? entry?.reject(new Error(`${frame.error.code}: ${frame.error.message}`)) : entry?.resolve(frame.result);
  }

  if (frame.method === 'message') {
    call('ack', { topic: frame.params.topic, messageId: frame.params.messageId }).catch(() => undefined);
    const handler = handlers.get(frame.params.topic);

    if (typeof handler === 'function') {
      handler(frame.params.message);
    }
  }
});
socket.addEventListener('close', () => fail('Relay connection closed'));

const next = (topic, key, type) => new Promise((resolve) => {
  handlers.set(topic, (message) => {
    const body = open(key, message);

    if (body.type === type || body.type === 'session_delete') {
      resolve(body);
    }
  });
});

socket.addEventListener('open', async () => {
  const pairingKey = randomBytes(32);
  const pairingTopic = topicOf(pairingKey);
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const answer = next(pairingTopic, pairingKey, 'pair_response');

  await call('subscribe', { topic: pairingTopic });
  await call('publish', {
    topic: pairingTopic,
    ttl: 300,
    message: seal(pairingKey, {
      type: 'pair_proposal',
      id: `pair-${Date.now()}`,
      publicKey: b64url(publicRaw),
      dapp: { name: flag('name', 'Adena Relay Test'), url: flag('url', 'https://example.com') },
      chainId,
      expiresAt,
    }),
  });
  console.log(`adena://pair?v=1&key=${b64url(pairingKey)}&pub=${b64url(publicRaw)}&expiresAt=${expiresAt}`);
  console.error('Scan this link as a QR code in Adena and approve the connection…');

  const paired = await answer;

  if (paired.response?.status !== 'success') {
    console.error(JSON.stringify(paired.response, null, 2));
    process.exit(1);
  }

  const sessionKey = sessionKeyFrom(paired.publicKey, pairingKey);
  const sessionTopic = topicOf(sessionKey);
  // The account arrives over the session, which only the two peers can read.
  const connected = next(sessionTopic, sessionKey, 'response');

  await call('unsubscribe', { topic: pairingTopic });
  await call('subscribe', { topic: sessionTopic });
  console.error(JSON.stringify((await connected).response, null, 2));

  const data = flag('data');

  if (messages.length > 0 || data !== undefined) {
    const id = `req-${Date.now()}`;
    const response = next(sessionTopic, sessionKey, 'response');

    await call('publish', {
      topic: sessionTopic,
      ttl: 3600,
      prompt: true,
      message: seal(sessionKey, {
        type: 'request',
        id,
        method: data !== undefined ? 'sign-arbitrary' : has('sign-only') ? 'sign-transaction' : 'sign-and-broadcast',
        chainId,
        expiresAt: Date.now() + 3600 * 1000,
        params: data !== undefined
          ? { signer: caller(), data, purpose: flag('purpose') ?? fail('--purpose is required with --data') }
          : { memo: flag('memo', ''), messages },
      }),
    });
    console.error(`Sent ${id}; review it in Adena…`);
    console.log(JSON.stringify(await response, null, 2));
  }

  if (!has('keep')) {
    // session_delete outlives the session by the 5 minutes of allowed clock skew; the relay keeps at most 7 days.
    const ttl = Number.isSafeInteger(paired.expiresAt)
      ? Math.min(604800, Math.max(10, Math.ceil((paired.expiresAt - Date.now()) / 1000) + 300))
      : 604800;

    await call('publish', { topic: sessionTopic, ttl, message: seal(sessionKey, { type: 'session_delete', id: `delete-${Date.now()}` }) });
  }

  process.exit(0);
});
