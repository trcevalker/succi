import { sleep } from './chain.js';

export class Telegram {
  constructor(token, fetchFn = fetch) { Object.assign(this, { token, fetchFn }); }

  async api(method, body, timeout = 30000) {
    for (let i = 0; ; i++) {
      let r;
      try {
        r = await this.fetchFn(`https://api.telegram.org/bot${this.token}/${method}`, {
          method: 'POST', signal: AbortSignal.timeout(timeout),
          ...(body instanceof FormData ? { body } : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }),
        });
      } catch (e) { throw new Error(`Telegram bağlantı hatası (${method}): ${e.name}`); } // adreste token var, yazdırma
      const j = await r.json().catch(() => ({}));
      if (j.ok) return j.result;
      if (r.status === 429 && i < 4) { await sleep(((j.parameters?.retry_after ?? 3) + 1) * 1000); continue; }
      throw Object.assign(new Error(`Telegram ${method}: ${j.description ?? r.status}`), { status: r.status });
    }
  }

  // Bağlantı koparsa ya da Telegram'da arıza varsa birkaç kez daha dener. Telegram'ın reddettiği mesaj (4xx) tekrarlanmaz.
  async sendSure(chat, msg, thread, waits = [3000, 10000, 30000]) {
    for (let i = 0; ; i++) {
      try { return await this.send(chat, msg, thread); }
      catch (e) { if ((e.status && e.status < 500) || i >= waits.length) throw e; await sleep(waits[i]); }
    }
  }

  // thread: grubun konu başlıkları açıksa hangi konuya yazılacağı
  async send(chat, { text, buttons, photo }, thread) {
    const markup = buttons?.length ? { inline_keyboard: buttons } : undefined;
    if (photo) {
      const f = new FormData();
      const gif = photo.type === 'image/gif';
      f.set('chat_id', String(chat)); f.set('caption', text); f.set('parse_mode', 'HTML');
      if (thread) f.set('message_thread_id', String(thread));
      if (markup) f.set('reply_markup', JSON.stringify(markup));
      f.set(gif ? 'animation' : 'photo', new Blob([photo.body], { type: photo.type }), 'gorsel.' + photo.type.split('/')[1]);
      try { return await this.api(gif ? 'sendAnimation' : 'sendPhoto', f); }
      catch (e) { if (e.status !== 400) throw e; } // resmi beğenmedi: yazılı gönder
    }
    return this.api('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', message_thread_id: thread, reply_markup: markup, link_preview_options: { is_disabled: true } });
  }
}
