import { DurableObject } from 'cloudflare:workers';
import { UNLOCK_AT, timingSafeEqual } from '../site/functions/api/_crypto.js';

const failure = (error, message, status) => Response.json({ error, message }, { status });

export class LetterStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.storage = ctx.storage;
    this.sql = this.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, last_order INTEGER, retired INTEGER)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS letters (position INTEGER PRIMARY KEY, id TEXT UNIQUE, nonce TEXT, record TEXT)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS letters_nonce ON letters(nonce)');
  }

  async initialize(slug) {
    if (this.sql.exec('SELECT 1 FROM state').toArray().length) return;
    await this.ctx.blockConcurrencyWhile(async () => {
      if (this.sql.exec('SELECT 1 FROM state').toArray().length) return;
      const old = await this.env.BLESSINGS.get(`tree:${slug}:blessings`, 'json');
      if (old !== null && !Array.isArray(old)) throw new Error('Invalid legacy letter array');
      this.storage.transactionSync(() => {
        let maxOrder = 0;
        for (const record of old ?? []) {
          this.insert(record);
          maxOrder = Math.max(maxOrder, Number(record.orderNo) || 0);
        }
        this.sql.exec('INSERT INTO state VALUES (1, ?, 0)', maxOrder);
      });
    });
  }

  insert(record) {
    this.sql.exec('INSERT INTO letters (id, nonce, record) VALUES (?, ?, ?)',
      record.id, record.clientNonce || null, JSON.stringify(record));
  }

  async fetch(request) {
    const { slug, action, ...args } = await request.json();
    await this.initialize(slug);
    return this.storage.transactionSync(() => this.apply(action, args));
  }

  apply(action, args) {
    const state = this.sql.exec('SELECT last_order, retired FROM state WHERE id = 1').one();
    if (action === 'retire') {
      this.sql.exec('DELETE FROM letters');
      this.sql.exec('UPDATE state SET retired = 1 WHERE id = 1');
      return Response.json({ ok: true });
    }
    if (state.retired) return failure('TREE_NOT_FOUND', '这棵圣诞树已删除', 404);
    if (action === 'stats') {
      const stats = this.sql.exec(`
        SELECT COUNT(*) AS total,
               COALESCE(SUM(CASE WHEN json_extract(record, '$.hidden') THEN 0 ELSE 1 END), 0) AS visible
        FROM letters
      `).one();
      return Response.json(stats);
    }
    if (action === 'list') {
      const rows = this.sql.exec('SELECT record FROM letters ORDER BY position');
      return Response.json(Array.from(rows, row => JSON.parse(row.record)));
    }
    if (['append', 'edit', 'withdraw', 'find_nonce'].includes(action) && Date.now() >= UNLOCK_AT) {
      return failure('ALREADY_UNLOCKED', '圣诞树已封箱，停止接收新信和修改', 403);
    }
    if (action === 'append' || action === 'find_nonce') {
      const nonce = args.nonce || args.record?.clientNonce;
      const match = nonce && this.sql.exec('SELECT record FROM letters WHERE nonce = ? LIMIT 1', nonce).toArray()[0];
      if (match) return Response.json({ item: JSON.parse(match.record), idempotent: true });
      if (action === 'find_nonce') return Response.json({ item: null });
      const orderNo = state.last_order + 1;
      const record = { ...args.record, orderNo, slotIndex: (orderNo - 1) % 24 };
      this.insert(record);
      this.sql.exec('UPDATE state SET last_order = ? WHERE id = 1', orderNo);
      return Response.json({ item: record });
    }

    const row = this.sql.exec('SELECT record FROM letters WHERE id = ?', args.id).toArray()[0];
    if (!row) return failure('NOT_FOUND', '未找到该条祝福', 404);
    const current = JSON.parse(row.record);
    if (['edit', 'withdraw'].includes(action) &&
        (!current.claimTokenHash || !timingSafeEqual(args.claimHash, current.claimTokenHash))) {
      return failure('INVALID_CLAIM', '认领凭证无效', 403);
    }
    if (action === 'withdraw' || action === 'delete') {
      this.sql.exec('DELETE FROM letters WHERE id = ?', args.id);
      return Response.json({ deletedId: args.id });
    }
    if (action === 'edit' || action === 'hide') {
      const next = action === 'edit'
        ? { ...current, ...args.patch }
        : { ...current, hidden: args.hidden ?? !current.hidden };
      if (action === 'edit' && next.enc === 0) {
        delete next.iv;
        delete next.ciphertext;
      }
      this.sql.exec('UPDATE letters SET record = ? WHERE id = ?', JSON.stringify(next), args.id);
      return Response.json({ item: next });
    }
    return failure('UNKNOWN_ACTION', '未知操作', 400);
  }
}

export class SendLimit extends DurableObject {
  async fetch() {
    const now = Date.now();
    const allowed = await this.ctx.storage.transaction(async txn => {
      const previous = await txn.get('window');
      const window = previous && previous.until > now ? previous : { until: now + 3600000, count: 0 };
      if (window.count >= 5) return false;
      await txn.put('window', { ...window, count: window.count + 1 });
      await txn.setAlarm(window.until);
      return true;
    });
    return Response.json({ allowed });
  }

  async alarm() {
    await this.ctx.storage.transaction(async txn => {
      const window = await txn.get('window');
      if (window && window.until <= Date.now()) await txn.delete('window');
    });
  }
}

export default { fetch: () => new Response(null, { status: 404 }) };
