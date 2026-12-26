import { config } from '../config.ts';
import { DomainError } from '../domain/errors.ts';

const API = 'https://generativelanguage.googleapis.com';
const LISTEN_MODEL = 'models/gemini-transcribe-live-1';
const SPEAK_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];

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

  /** Reads text aloud as a WAV file, for browsers that have no Hindi voice of their own. */
  async speech(text: string): Promise<Buffer> {
    for (const model of SPEAK_MODELS) {
      const answer = await post(`models/${model}:generateContent`, {
        contents: [{ parts: [{ text }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } },
      }, 15_000);
      const audio = answer?.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData)?.inlineData;
      if (audio?.mimeType === 'audio/wav') return Buffer.from(audio.data, 'base64');
    }
    throw unavailable();
  },
};
