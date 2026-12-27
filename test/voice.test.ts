import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { voice } from '../src/agent/voice.ts';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const event = (sound: string) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data: Buffer.from(sound).toString('base64') } }] } }] })}\r\n\r\n`;
const inPieces = (text: string, size: number) => new Response(new ReadableStream({
  start(c) {
    for (let i = 0; i < text.length; i += size) c.enqueue(new TextEncoder().encode(text.slice(i, i + size)));
    c.close();
  },
}));
async function listen(signal = new AbortController().signal) {
  const heard: Buffer[] = [];
  for await (const piece of voice.speech('Hello', signal)) heard.push(piece);
  return Buffer.concat(heard).toString();
}

test('a busy voice model hands over to the next one, in the same voice', async () => {
  const asked: { url: string; name: string }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    asked.push({ url, name: JSON.parse(String(init.body)).generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName });
    return asked.length === 1 ? new Response('quota', { status: 429 }) : inPieces(event('first ') + event('second'), 7);
  }) as typeof fetch;
  assert.equal(await listen(), 'first second');
  assert.equal(asked.length, 2);
  assert.notEqual(asked[0]!.url, asked[1]!.url);
  assert.equal(asked[0]!.name, asked[1]!.name);
});

test('when every voice model is busy, the reply is a clear error', async () => {
  globalThis.fetch = (async () => new Response('quota', { status: 429 })) as typeof fetch;
  await assert.rejects(listen(), { code: 'VOICE_UNAVAILABLE' });
});

test('a reply the person stopped does not try more models', async () => {
  const stop = new AbortController();
  let calls = 0;
  globalThis.fetch = (async () => { calls++; stop.abort(); throw stop.signal.reason; }) as typeof fetch;
  assert.equal(await listen(stop.signal), '');
  assert.equal(calls, 1);
});
