import { useEffect, useRef, useState } from 'react';
import { api } from './api.ts';

const QUIET_MS = 1800; // no new words for this long means the person has finished
const SILENT_START_MS = 9000;
const LONGEST_MS = 60_000;

export const canListen = !!navigator.mediaDevices?.getUserMedia && 'AudioWorkletNode' in window;

interface Handlers { onWords: (soFar: string) => void; onHeard: (text: string) => void; onProblem: (message: string) => void; onEnd: () => void }

const base64 = (buffer: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
const micProblem = (error: unknown) => {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') return 'Allow the microphone in your browser to speak your order.';
  if (name === 'NotFoundError') return 'I cannot find a microphone. Connect one or type your order.';
  return error instanceof Error && error.message ? error.message : 'I could not hear that. Try again or type it.';
};

/** Streams the microphone to Gemini, which works out Hindi, English or a mix by itself. Returns a function that ends the sentence. */
function listen({ onWords, onHeard, onProblem, onEnd }: Handlers): () => void {
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let socket: WebSocket | undefined;
  let waiting: ArrayBuffer[] = []; // sound recorded while the connection opens, so the first words are not lost
  let ready = false;
  let ending = false;
  let over = false;
  let final = '';
  let interim = '';
  let changedAt = Date.now();
  const startedAt = Date.now();

  const send = (realtimeInput: object) => socket!.send(JSON.stringify({ realtimeInput }));
  const sendSound = (sound: ArrayBuffer) => send({ audio: { data: base64(sound), mimeType: 'audio/pcm;rate=16000' } });
  const text = () => `${final} ${interim}`.trim();
  const releaseMic = () => {
    stream?.getTracks().forEach((track) => track.stop());
    if (context && context.state !== 'closed') void context.close();
  };
  const finish = (problem = '') => {
    if (over) return;
    over = true;
    clearInterval(watch);
    releaseMic();
    socket?.close();
    onEnd();
    if (problem) onProblem(problem);
    // Words that never became final stay in the box for the person to check; only a finished sentence is sent.
    else if (final && !interim) onHeard(final);
  };
  const stop = () => {
    if (ending || over) return;
    ending = true;
    releaseMic();
    if (ready) endSound();
    setTimeout(() => finish(text() ? '' : 'I did not hear anything. Try again a little closer to the microphone.'), ready ? 3000 : 6000);
  };
  const endSound = () => {
    send({ audioStreamEnd: true });
    if (final && !interim) setTimeout(finish, 500); // everything was final already, so nothing more may come
  };
  const watch = setInterval(() => {
    const now = Date.now();
    if (text() ? now - changedAt > QUIET_MS : ready && now - changedAt > SILENT_START_MS) stop();
    else if (now - startedAt > LONGEST_MS) stop();
  }, 200);

  const openMic = async () => {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    if (over || ending) return releaseMic();
    context = new AudioContext();
    await context.audioWorklet.addModule('/mic-worklet.js');
    const pieces = new AudioWorkletNode(context, 'pieces', { numberOfOutputs: 0 });
    pieces.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
      if (over) return;
      if (ready) sendSound(data);
      else waiting.push(data);
    };
    context.createMediaStreamSource(stream).connect(pieces);
  };
  const openSocket = async () => {
    const { url, setup } = await api<{ url: string; setup: object }>('/voice/session', 'POST');
    if (over) return;
    socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => socket!.send(JSON.stringify({ setup }));
    socket.onclose = () => finish(text() ? '' : 'The voice connection dropped. Try again or type it.');
    socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      const message = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
      if (message.setupComplete) {
        ready = true;
        changedAt = Date.now();
        waiting.forEach(sendSound);
        waiting = [];
        if (ending) endSound();
      }
      const { interimInputTranscription: partial, inputTranscription: done } = message.serverContent ?? {};
      const before = text();
      if (partial) interim = (partial.text ?? '').trim();
      if (done) {
        final = `${final} ${done.text ?? ''}`.trim();
        interim = '';
      }
      if (text() !== before) {
        changedAt = Date.now();
        onWords(text());
      }
      if (done && ending) finish();
    };
  };
  Promise.all([openMic(), openSocket()]).catch((error) => finish(micProblem(error)));
  return stop;
}

export function useMicrophone(handlers: Omit<Handlers, 'onEnd'>) {
  const [listening, setListening] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => () => stop.current?.(), []);
  const toggle = () => {
    if (stop.current) return stop.current();
    hush(); // Genie must not hear itself, least of all say "yes"
    wakeSpeaker();
    setListening(true);
    stop.current = listen({
      onWords: (words) => latest.current.onWords(words),
      onHeard: (words) => latest.current.onHeard(words),
      onProblem: (message) => latest.current.onProblem(message),
      onEnd: () => {
        stop.current = null;
        setListening(false);
      },
    });
  };
  return { listening, toggle };
}

const SOUND_RATE = 24_000;
let speaker: AudioContext | null = null;
let speaking: AbortController | null = null;
let pieces: AudioBufferSourceNode[] = [];

/** Browsers allow sound only after a tap, so the tap on the microphone prepares it. */
function wakeSpeaker(): AudioContext {
  speaker ??= new AudioContext();
  if (speaker.state !== 'running') void speaker.resume();
  return speaker;
}

/** Stops whatever is being read aloud. */
export function hush() {
  speaking?.abort();
  speaking = null;
  pieces.forEach((piece) => piece.stop());
  pieces = [];
}

/** Reads a reply aloud in Genie's one voice, on every device and in every language. It starts with the first sound that arrives. */
export async function speak(text: string): Promise<void> {
  hush();
  const mine = speaking = new AbortController();
  const words = text.replace(/[*_`#]/g, '').replace(/^\s*[-•]\s*/gm, '').replace(/₹\s*(\d[\d,]*\d|\d)/g, '$1 rupees').replace(/\bTWG-\w+/g, '').trim();
  try {
    const res = await fetch('/api/voice/speech', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: words.slice(0, 1000) }), signal: mine.signal });
    if (!res.ok) throw new Error();
    const out = wakeSpeaker();
    const reader = res.body!.getReader();
    let at = 0;
    let rest = new Uint8Array(0);
    for (let { done, value } = await reader.read(); !done; { done, value } = await reader.read()) {
      if (mine.signal.aborted) return;
      const bytes = new Uint8Array(rest.length + value!.length);
      bytes.set(rest);
      bytes.set(value!, rest.length);
      const samples = bytes.length >> 1; // a network piece can end in the middle of a sample
      rest = bytes.slice(samples * 2);
      if (!samples) continue;
      const view = new DataView(bytes.buffer);
      const buffer = out.createBuffer(1, samples, SOUND_RATE);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < samples; i++) channel[i] = view.getInt16(i * 2, true) / 32768;
      const piece = out.createBufferSource();
      piece.buffer = buffer;
      piece.connect(out.destination);
      piece.onended = () => { pieces = pieces.filter((p) => p !== piece); };
      at = Math.max(at, out.currentTime + 0.12); // a short lead hides uneven arrival
      piece.start(at);
      at += buffer.duration;
      pieces.push(piece);
    }
  } catch {
    if (!mine.signal.aborted) throw new Error('I could not read that aloud just now, but the answer is above.');
  }
}
