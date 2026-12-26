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

const canSpeak = 'speechSynthesis' in window;
const HINDI = /[\u0900-\u097F]|\b(?:aapka|aapke|aapne|aap|hai|hain|nahi|kya|karne|liye|haan|lagbhag)\b/i;
let playing: HTMLAudioElement | null = null;
let turn = 0;

/** Stops whatever is being read aloud. */
export function hush() {
  turn++;
  if (canSpeak) speechSynthesis.cancel();
  playing?.pause();
  playing = null;
}

/** Some browsers list voices that end at once without a sound, so only a real start counts. */
let silentVoices = false;
function sayWith(voice: SpeechSynthesisVoice, words: string): Promise<boolean> {
  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(words);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.onstart = () => resolve(true);
    utterance.onend = utterance.onerror = () => resolve(false); // ignored when it has started
    setTimeout(() => resolve(false), 1500);
    speechSynthesis.speak(utterance);
  });
}

/** Reads a reply aloud, with the browser's own voice when it has a working one for the language and with Gemini's otherwise. */
export async function speak(text: string): Promise<void> {
  hush();
  const mine = turn;
  const words = text.replace(/[*_`#]/g, '').replace(/^\s*[-•]\s*/gm, '').replace(/₹\s*(\d[\d,]*\d|\d)/g, '$1 rupees').replace(/\bTWG-\w+/g, '').trim();
  const voices = canSpeak && !silentVoices ? speechSynthesis.getVoices() : [];
  const voice = HINDI.test(words) ? voices.find((v) => v.lang.startsWith('hi')) : voices.find((v) => /^en.IN$/.test(v.lang)) ?? voices.find((v) => v.lang.startsWith('en'));
  if (voice) {
    if (await sayWith(voice, words)) return;
    if (mine !== turn) return; // stopped by the person, not broken
    silentVoices = true;
    speechSynthesis.cancel();
  }
  const res = await fetch('/api/voice/speech', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: words.slice(0, 1000) }) });
  if (!res.ok) throw new Error('I could not read that aloud just now, but the answer is above.');
  const url = URL.createObjectURL(await res.blob());
  if (mine !== turn) return URL.revokeObjectURL(url); // the person has moved on
  playing = new Audio(url);
  playing.onended = () => URL.revokeObjectURL(url);
  await playing.play();
}
