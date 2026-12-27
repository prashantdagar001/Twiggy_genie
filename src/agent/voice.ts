import { config } from '../config.ts';
import { DomainError } from '../domain/errors.ts';

const API = 'https://generativelanguage.googleapis.com';
const LISTEN_MODEL = 'models/gemini-transcribe-live-1';
/** Free keys allow a few replies a minute per model, so the next model takes over. The voice is the same in all of them. */
const SPEAK_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview'];
const SPEAK_VOICE = 'Kore';
const FIRST_SOUND_MS = 6000;

/** Words a general model may mishear. Leaving languageCodes empty makes it detect Hindi, English and mixtures by itself. */
const VOCABULARY = ['Twiggy', 'Genie', 'masala dosa', 'idli sambar', 'medu vada', 'rava upma', 'pav bhaji', 'vada pav', 'dabeli', 'pani puri', 'bhel puri', 'chole bhature', 'aloo paratha',
  'paneer butter masala', 'kadai paneer', 'dal makhani', 'rogan josh', 'veg dum biryani', 'hakka noodles', 'manchurian', 'kathi roll', 'gulab jamun', 'rasmalai', 'chikki', 'khichdi', 'thali',
  'jain', 'moongfali', 'peanut', 'soy', 'gluten', 'shellfish', 'teekha', 'meetha', 'halka'];
const LISTEN_SETUP = {
  model: LISTEN_MODEL,
  generationConfig: { responseModalities: ['TEXT'] },
  inputAudioTranscription: { languageCodes: [], customVocabulary: VOCABULARY },
};

const unavailable = () => new DomainError('VOICE_UNAVAILABLE', 'Voice is busy right now. Type your order or try again in a minute.', {}, 503);

async function post(path: string, body: unknown, timeoutMs: number): Promise<any> {
  try {
    const res = await fetch(`${API}/v1beta/${path}`, {
      method: 'POST', headers: { 'x-goog-api-key': config.voiceApiKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) return await res.json();
    console.warn(`Voice request ${path} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  } catch (error) {
    console.warn(`Voice request ${path} failed:`, (error as Error).message);
  }
  return undefined;
}

/** The JSON events of a server-sent event stream. */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<any> {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const bytes of body) {
    const lines = (rest + decoder.decode(bytes, { stream: true })).split('\n');
    rest = lines.pop()!;
    for (const line of lines) if (line.startsWith('data:')) yield JSON.parse(line.slice(5));
  }
  if (rest.startsWith('data:')) yield JSON.parse(rest.slice(5));
}

export const voice = {
  available: !!config.voiceApiKey,

  /**
   * What a browser needs to stream speech straight to Gemini. The token starts one session, within a minute, with
   * exactly this setup, so the real key never leaves the server.
   */
  async session() {
    const inSeconds = (s: number) => new Date(Date.now() + s * 1000).toISOString();
    const token = await post('auth_tokens', { uses: 1, newSessionExpireTime: inSeconds(60), expireTime: inSeconds(180), bidiGenerateContentSetup: LISTEN_SETUP }, 8000);
    if (!token?.name) throw unavailable();
    return {
      url: `${API.replace('https', 'wss')}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(token.name)}`,
      setup: LISTEN_SETUP,
    };
  },

  /** Reads text aloud in Genie's one voice, piece by piece as it is made: 16-bit mono sound at 24 kHz. */
  async *speech(text: string, stopped: AbortSignal): AsyncGenerator<Buffer> {
    for (const model of SPEAK_MODELS) {
      const slow = new AbortController();
      const timer = setTimeout(() => slow.abort(new Error('no sound in time')), FIRST_SOUND_MS);
      let started = false;
      try {
        const res = await fetch(`${API}/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
          method: 'POST', headers: { 'x-goog-api-key': config.voiceApiKey, 'Content-Type': 'application/json' }, signal: AbortSignal.any([stopped, slow.signal]),
          body: JSON.stringify({
            contents: [{ parts: [{ text }] }],
            generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: SPEAK_VOICE } } } },
          }),
        });
        if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
        for await (const event of events(res.body!)) {
          for (const part of event.candidates?.[0]?.content?.parts ?? []) {
            if (!part.inlineData?.data) continue;
            clearTimeout(timer);
            started = true;
            yield Buffer.from(part.inlineData.data, 'base64');
          }
        }
        if (started) return;
      } catch (error) {
        if (stopped.aborted) return;
        console.warn(`Voice ${model} failed:`, (error as Error).message);
        if (started) throw error; // another model would start again from the first word
      } finally {
        clearTimeout(timer);
      }
    }
    throw unavailable();
  },
};
