import type { Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { DomainError } from '../domain/errors.ts';
import { weatherIn } from '../domain/weather.ts';
import { currentUser, requireUser } from '../http/app.ts';
import type { Services } from '../services.ts';
import { Genie, type GenieEvent } from './genie.ts';
import { voice } from './voice.ts';
import type { Llm } from './llm.ts';

export const chatRoutes = (services: Services, llm: Llm | undefined) => (app: Express) => {
  const genie = llm && new Genie(services, llm, weatherIn);
  const auth = requireUser(services);
  const limiter = rateLimit({ windowMs: 60_000, limit: 20, keyGenerator: (_req, res) => currentUser(res as never).id, standardHeaders: 'draft-7', legacyHeaders: false });

  app.get('/api/weather', auth, async (_req, res) => res.json({ weather: await weatherIn(currentUser(res).city) ?? null }));

  const voiceLimiter = rateLimit({ windowMs: 60_000, limit: 15, keyGenerator: (_req, res) => currentUser(res as never).id, standardHeaders: 'draft-7', legacyHeaders: false });
  app.post('/api/voice/session', auth, voiceLimiter, async (_req, res) => {
    if (!voice.available) throw new DomainError('VOICE_NOT_CONFIGURED', 'Voice is not set up here. Type your order instead.', {}, 503);
    res.json(await voice.session());
  });
  app.post('/api/voice/speech', auth, voiceLimiter, async (req, res) => {
    const { text } = z.object({ text: z.string().trim().min(1).max(1000) }).parse(req.body);
    if (!voice.available) throw new DomainError('VOICE_NOT_CONFIGURED', 'Voice is not set up here.', {}, 503);
    const stopped = new AbortController();
    res.on('close', () => stopped.abort());
    const sound = voice.speech(text, stopped.signal);
    const first = await sound.next(); // before the headers, so that a failure is still a proper error
    if (first.done) return;
    res.set({ 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    res.write(first.value);
    try {
      for await (const piece of sound) res.write(piece);
      res.end();
    } catch {
      res.destroy();
    }
  });

  app.get('/api/chat', auth, async (_req, res) => {
    const chat = genie ? await genie.load(currentUser(res).id) : { messages: [], state: {} };
    res.json({
      ready: !!genie,
      voice: voice.available,
      awaiting_yes: !!chat.state.pending,
      messages: chat.messages.filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content).map((m) => ({ role: m.role, text: m.content })),
    });
  });

  app.delete('/api/chat', auth, async (_req, res) => {
    const { id } = currentUser(res);
    if (genie?.isBusy(id)) throw new DomainError('BUSY', 'Genie is still answering.', {}, 409);
    await services.db.query('DELETE FROM chats WHERE user_id = $1', [id]);
    await services.orders.resetCart(currentUser(res));
    res.status(204).end();
  });

  app.post('/api/chat', auth, limiter, async (req, res) => {
    const { message } = z.object({ message: z.string().trim().min(1).max(1000) }).parse(req.body);
    if (!genie) throw new DomainError('GENIE_NOT_CONFIGURED', 'Genie has no language model configured. Set LLM_API_KEY and LLM_MODEL.', {}, 503);
    const user = currentUser(res);
    if (genie.isBusy(user.id)) throw new DomainError('BUSY', 'Genie is still answering your last message.', {}, 409);

    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
    const emit = (event: GenieEvent | { type: 'done' }) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    try {
      await genie.turn(user, message, emit);
    } catch (error) {
      console.error('Genie turn failed:', error);
      emit({ type: 'error', message: 'Genie could not answer just now. Check your orders before trying again.' });
    }
    emit({ type: 'done' });
    res.end();
  });
};
