// ---------- OneDrive read-ahead source ----------
// The player's demuxer issues many small range reads. Each OneDrive request costs ~200-300 ms of latency,
// so we fetch big aligned blocks (in parallel), keep them in an LRU cache and prefetch ahead of playback.
export class ODSource {
  constructor(file, refresh, { resumeAt = 0 } = {}) {
    this.f = file; this.url = file.url; this.size = file.size; this.refresh = refresh;
    // Resuming: the engine first reads the head of the file to identify the streams, then jumps to the saved
    // spot. Read-ahead from that head is wasted (measured ~34 MB on a 4K film), so hold it until playback
    // reaches the middle of the file or starts.
    this.holdAhead = resumeAt > 0;
    this.BS = 4 * 1024 * 1024; this.MAX = 56; this.AHEAD = 8; this.PAR = 4;
    this.cache = new Map(); this.inflight = 0; this.queue = []; this.last = -1;
  }
  async getSize() { return this.size; }
  getKey() { return 'od:' + this.f.id; }
  seek(o) { return o; } getPosition() { return 0; } close() { this.cache.clear(); this.closed = true; }
  async readSmall(offset, length, retry = 0, signal) {   // direct small range request (for scattered reads, bypasses the block cache)
    try {
      const r = await fetch(this.url, { signal, headers: { Range: `bytes=${offset}-${offset + length - 1}` } });
      if (r.status === 401 || r.status === 403 || r.status === 404) throw Object.assign(new Error('expired'), { expired: true });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.arrayBuffer();
    } catch (e) {
      if (retry >= 3 || this.closed || signal?.aborted) throw e;
      if (e.expired && this.refresh) { const u = await this.refresh(); if (u) this.url = u; } else await new Promise(r => setTimeout(r, 400 * (retry + 1)));
      return this.readSmall(offset, length, retry + 1, signal);
    }
  }
  _slot(fn) {
    return new Promise((res, rej) => {
      const run = () => { this.inflight++; fn().then(res, rej).finally(() => { this.inflight--; const n = this.queue.shift(); if (n) n(); }); };
      this.inflight < this.PAR ? run() : this.queue.push(run);
    });
  }
  async _fetch(i, retry = 0) {
    const start = i * this.BS, end = Math.min(this.size, start + this.BS) - 1;
    try {
      const r = await fetch(this.url, { headers: { Range: `bytes=${start}-${end}` } });
      if (r.status === 401 || r.status === 403 || r.status === 404) throw Object.assign(new Error('expired'), { expired: true });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.arrayBuffer();
    } catch (e) {
      if (retry >= 3 || this.closed) throw e;
      if (e.expired && this.refresh) { const u = await this.refresh(); if (u) this.url = u; }
      else await new Promise(r => setTimeout(r, 400 * (retry + 1)));
      return this._fetch(i, retry + 1);
    }
  }
  _block(i, prio) {
    let p = this.cache.get(i);
    if (p) { this.cache.delete(i); this.cache.set(i, p); return p; }
    p = prio ? this._fetch(i) : this._slot(() => this._fetch(i));
    p.catch(() => this.cache.delete(i));
    this.cache.set(i, p);
    while (this.cache.size > this.MAX) this.cache.delete(this.cache.keys().next().value);
    return p;
  }
  async read(offset, length) {
    if (offset >= this.size) return new ArrayBuffer(0);
    const endB = Math.min(this.size, offset + length);
    const first = Math.floor(offset / this.BS), last = Math.floor((endB - 1) / this.BS);
    const edge = 64 * 1024 * 1024;
    if (this.holdAhead && offset > edge && endB < this.size - edge) this.holdAhead = false;
    // prefetch ahead when reading forward (playback), not for one-off probes at the end of the file
    if (!this.holdAhead && this.last >= 0 && first >= this.last && first - this.last <= 2) {
      const maxB = Math.floor((this.size - 1) / this.BS);
      for (let i = last + 1; i <= Math.min(maxB, last + this.AHEAD); i++) if (!this.cache.has(i)) this._block(i, false);
    }
    this.last = last;
    return this.readShared(offset, length);
  }
  // Same block cache as the engine, without moving its read-ahead position: for side readers such as the
  // embedded-subtitle index, so the same bytes are never downloaded twice.
  async readShared(offset, length) {
    if (offset >= this.size) return new ArrayBuffer(0);
    const endB = Math.min(this.size, offset + length);
    const first = Math.floor(offset / this.BS), last = Math.floor((endB - 1) / this.BS);
    const parts = [];
    for (let i = first; i <= last; i++) parts.push(this._block(i, true));
    const bufs = await Promise.all(parts);
    const out = new Uint8Array(endB - offset);
    let pos = 0;
    for (let k = 0; k < bufs.length; k++) {
      const b = new Uint8Array(bufs[k]), bStart = (first + k) * this.BS;
      const s = Math.max(offset, bStart) - bStart, e = Math.min(endB, bStart + b.length) - bStart;
      out.set(b.subarray(s, e), pos); pos += e - s;
    }
    return out.buffer;
  }
}
