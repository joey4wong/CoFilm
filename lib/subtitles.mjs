// ---------- subtitles ----------
export function assToSrt(txt) {
  const lines = txt.split(/\r?\n/); let fmt = null, n = 0; const out = [];
  const t = s => { const m = s.trim().match(/(\d+):(\d+):(\d+)[.:](\d+)/); if (!m) return '00:00:00,000'; return `${m[1].padStart(2, '0')}:${m[2]}:${m[3]},${(m[4] + '00').slice(0, 3)}`; };
  for (const l of lines) {
    if (/^Format:/i.test(l) && !fmt) { const f = l.slice(7).split(',').map(x => x.trim().toLowerCase()); if (f.includes('text')) fmt = f; continue; }
    if (!/^Dialogue:/i.test(l) || !fmt) continue;
    const parts = l.slice(9).split(','); const text = parts.slice(fmt.length - 1).join(',');
    const start = parts[fmt.indexOf('start')], end = parts[fmt.indexOf('end')];
    const clean = text.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\h/g, ' ').trim();
    if (clean) out.push(`${++n}\n${t(start)} --> ${t(end)}\n${clean}\n`);
  }
  return out.join('\n');
}
// A subtitle file as text the player can read: { text, fmt, lang }. Handles UTF-8, UTF-16 and Chinese GBK/GB18030, and ASS/SSA.
export function decodeSubtitle(name, buf) {
  let txt = new TextDecoder('utf-8').decode(buf);
  if (txt.includes('\uFFFD')) {                       // not UTF-8: try UTF-16 (BOM) or Chinese GBK/GB18030
    const b = new Uint8Array(buf);
    try { txt = new TextDecoder(b[0] === 0xFF && b[1] === 0xFE ? 'utf-16le' : b[0] === 0xFE && b[1] === 0xFF ? 'utf-16be' : 'gb18030').decode(buf); } catch {}
  }
  txt = txt.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');   // strip BOM, Windows line endings break the parser
  if (/\.(ass|ssa)$/i.test(name)) txt = assToSrt(txt);
  if (!/\.vtt$/i.test(name)) txt = txt.replace(/(\d\d:\d\d:\d\d)\.(\d{3})/g, '$1,$2').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  const cjk = /[\u4e00-\u9fff]/.test(txt), latin = /[A-Za-z]{3,}.*\n/.test(txt.replace(/^\d+\n[\d:,.\- >]+\n/gm, ''));
  const lang = cjk && latin ? { code: 'zh', label: 'Chinese & English' } : cjk ? { code: 'zh', label: 'Chinese' } : { code: 'en', label: 'English' };
  if (/\.vtt$/i.test(name)) return { text: txt, fmt: 'vtt', lang };
  return { text: txt, fmt: 'srt', lang };
}

// ---------- Embedded MP4 subtitles (mov_text) ----------
// In big MP4s the subtitle samples are interleaved across the whole file, which the player's own reader cannot
// fetch efficiently over HTTP. We read the MP4 index, then fetch only the subtitle samples near the playback position.
const LANGS = { eng: 'English', spa: 'Spanish', fra: 'French', fre: 'French', zho: 'Chinese', chi: 'Chinese', deu: 'German', ger: 'German', ita: 'Italian', jpn: 'Japanese', kor: 'Korean', por: 'Portuguese', rus: 'Russian', ara: 'Arabic', hin: 'Hindi', tha: 'Thai', nld: 'Dutch', dut: 'Dutch', swe: 'Swedish', tur: 'Turkish', pol: 'Polish', und: 'Subtitles' };
export async function readMp4Subtitles(src) {
  const size = src.size, td = new TextDecoder();
  // Index/header probes should not download a 4 MB video block for 16 bytes.
  const rd = async (o, l) => new DataView(await src.readSmall(o, l));
  let off = 0, moov = null;
  while (off < size) {
    const b = await rd(off, 16); let sz = b.getUint32(0); const ty = td.decode(new Uint8Array(b.buffer, 4, 4)); if (sz === 1) sz = Number(b.getBigUint64(8)); if (sz === 0) sz = size - off;
    if (ty === 'moov') { moov = new DataView(await src.readShared(off, Math.min(sz, 64 * 1024 * 1024))); break; }   // shared with the engine
    if (sz < 8) return [];
    off += sz;
  }
  if (!moov) return [];
  const u8 = new Uint8Array(moov.buffer), t4 = o => td.decode(u8.subarray(o, o + 4));
  const kids = (s, e) => { const r = []; let p = s; while (p + 8 <= e) { let sz = moov.getUint32(p); const ty = t4(p + 4); let h = 8; if (sz === 1) { sz = Number(moov.getBigUint64(p + 8)); h = 16; } if (sz < 8) break; r.push({ ty, s: p + h, e: p + sz }); p += sz; } return r; };
  const find = (n, ty) => kids(n.s, n.e).find(k => k.ty === ty);
  const tracks = [];
  for (const tk of kids(8, moov.byteLength).filter(k => k.ty === 'trak')) {
    try {
      const mdia = find(tk, 'mdia'), hdlr = find(mdia, 'hdlr'), htype = t4(hdlr.s + 8);
      if (htype !== 'sbtl' && htype !== 'text' && htype !== 'subt') continue;
      const mdhd = find(mdia, 'mdhd'), ver = moov.getUint8(mdhd.s);
      const ts = ver === 1 ? moov.getUint32(mdhd.s + 20) : moov.getUint32(mdhd.s + 12);
      const lp = moov.getUint16(ver === 1 ? mdhd.s + 32 : mdhd.s + 20);
      const lang = String.fromCharCode(((lp >> 10) & 31) + 96, ((lp >> 5) & 31) + 96, (lp & 31) + 96);
      const stbl = find(find(mdia, 'minf'), 'stbl'), stsd = find(stbl, 'stsd');
      const fmt = t4(stsd.s + 12); if (fmt !== 'tx3g') continue;
      const stts = find(stbl, 'stts'), stsc = find(stbl, 'stsc'), stsz = find(stbl, 'stsz'), stco = find(stbl, 'stco') || find(stbl, 'co64');
      const n = moov.getUint32(stsz.s + 8), fixed = moov.getUint32(stsz.s + 4);
      const sizes = new Array(n); for (let i = 0; i < n; i++) sizes[i] = fixed || moov.getUint32(stsz.s + 12 + i * 4);
      const nc = moov.getUint32(stco.s + 4), is64 = stco.ty === 'co64';
      const cho = i => is64 ? Number(moov.getBigUint64(stco.s + 8 + i * 8)) : moov.getUint32(stco.s + 8 + i * 4);
      const ns = moov.getUint32(stsc.s + 4), sc = []; for (let i = 0; i < ns; i++) sc.push([moov.getUint32(stsc.s + 8 + i * 12), moov.getUint32(stsc.s + 12 + i * 12)]);
      const offs = new Array(n); let si = 0;
      for (let c = 0; c < nc && si < n; c++) {
        let spc = 0; for (let k = 0; k < sc.length; k++) if (sc[k][0] <= c + 1) spc = sc[k][1];
        let o = cho(c); for (let j = 0; j < spc && si < n; j++, si++) { offs[si] = o; o += sizes[si]; }
      }
      const ne = moov.getUint32(stts.s + 4), times = new Array(n), durs = new Array(n); let ti = 0, tt = 0;
      for (let e = 0; e < ne; e++) { const cnt = moov.getUint32(stts.s + 8 + e * 8), d = moov.getUint32(stts.s + 12 + e * 8); for (let k = 0; k < cnt && ti < n; k++, ti++) { times[ti] = tt / ts; durs[ti] = d / ts; tt += d; } }
      tracks.push({ lang, n, offs, sizes, times, durs, loaded: new Uint8Array(n) });
    } catch (e) { console.warn('subtitle track parse', e); }
  }
  return tracks;
}
export function startEmbeddedSubs(el, src, playToken) {
  let timer = 0, job = null, generation = 0, tracks = [], engine = null, nativeTracks = null;
  const td = new TextDecoder();
  const stopJob = () => { generation++; job?.controller.abort(); job = null; };
  const wake = () => { stopJob(); if (!playToken.dead) pulse(); };
  playToken.stop = () => {
    playToken.dead = true; stopJob(); clearInterval(timer);
    el.removeEventListener('seeking', wake);
    el.removeEventListener('subtitletrackchange', onChoice);
  };
  function onChoice() {
    const lang = el.getSubtitleLangs?.().find(t => t.active)?.lang || null;
    if (job && lang !== job.lang) wake(); else pulse();
  }
  function register() {
    if (engine || !el.player || !el.duration) return !!engine;
    engine = el.player;
    // The same tx3g streams must not appear both as demuxer tracks and generated cues.
    // This guarded adapter is for the pinned movi-player version; keep other codecs intact.
    nativeTracks = engine.getSubtitleTracks.bind(engine);
    const original = nativeTracks();
    const active = engine.trackManager?.getActiveSubtitleTrack?.();
    const managed = original.filter(t => /^(mov_text|tx3g)$/i.test(t.codec) && tracks.some(x => x.lang === t.language));
    const selectedNative = managed.find(t => t.id === active?.id);
    const nativeVariant = selectedNative ? managed.filter(t => t.language === selectedNative.language).findIndex(t => t.id === selectedNative.id) : -1;
    engine.getSubtitleTracks = () => nativeTracks().filter(t => !/^(mov_text|tx3g)$/i.test(t.codec) || !tracks.some(x => x.lang === t.language));
    for (const t of tracks) el.appendSubtitleCues([], { lang: t.key, label: t.label, pending: false });
    const external = el.getSubtitleLangs?.().find(t => t.active);
    let remembered = null;
    try { remembered = localStorage.getItem('movi:pref:subtitlelang'); } catch {}
    const preferred = tracks.find(t => t.key === remembered) || tracks.find(t => t.lang === remembered);
    if (!external && remembered !== 'off') {
      const chosen = tracks.filter(t => t.lang === selectedNative?.language)[nativeVariant] || preferred || (!playToken.external ? tracks[0] : null);
      if (chosen) el.selectSubtitleLang(chosen.key);
    }
    el.updateSubtitleTrackMenu?.(); el.refreshOpenContextMenu?.();
    return true;
  }
  async function loadWindow(t, from, to, task) {
    const idx = [];
    for (let i = 0; i < t.n; i++) if (!t.loaded[i] && t.sizes[i] > 2 && t.times[i] <= to && t.times[i] + t.durs[i] > from) idx.push(i);
    // Cover the currently visible cue first, not every cue in a four-minute batch.
    idx.sort((a, b) => Math.abs(t.times[a] - task.position) - Math.abs(t.times[b] - task.position));
    let k = 0;
    await Promise.all(Array.from({ length: Math.min(4, idx.length) }, async () => {
      while (k < idx.length && !playToken.dead && task.generation === generation) {
        const i = idx[k++];
        try {
          const b = new Uint8Array(await src.readSmall(t.offs[i], t.sizes[i], 0, task.controller.signal));
          if (playToken.dead || task.generation !== generation) return;
          const len = (b[0] << 8) | b[1];
          const text = td.decode(b.subarray(2, 2 + len)).replace(/\r/g, '').trim();
          // Publish every completed cue immediately. Never wait for unrelated requests.
          if (!text || el.appendSubtitleCues([{ start: t.times[i], end: t.times[i] + Math.max(t.durs[i], 1.2), text }], { lang: t.key, label: t.label, pending: false })) t.loaded[i] = 1;
        } catch (e) { /* An aborted seek or temporary network error is retried near the new position. */ }
      }
    }));
  }
  function pulse() {
    if (playToken.dead || !tracks.length || !register() || job) return;
    // Wait for RESUME's initial seek instead of fetching subtitles from minute zero.
    if (playToken.startAt && Math.abs((el.currentTime || 0) - playToken.startAt) > 5 && !playToken.positionReady) return;
    playToken.positionReady = true;
    const chosen = el.getSubtitleLangs?.().find(t => t.active)?.lang;
    const t = tracks.find(t => t.key === chosen);
    if (!t) return; // Off or an external SRT: don't fetch other languages unnecessarily.
    const position = el.currentTime || 0;
    const task = { controller: new AbortController(), generation, lang: t.key, position };
    job = task;
    (async () => {
      await loadWindow(t, Math.max(0, position - 3), position + 12, task);
      if (!playToken.dead && task.generation === generation) await loadWindow(t, position + 12, position + 60, task);
    })().catch(e => console.warn('subtitle window', e)).finally(() => { if (job === task) job = null; });
  }
  (async () => {
    try { tracks = await readMp4Subtitles(src); } catch (e) { console.warn('embedded subs', e); return; }
    if (!tracks.length || playToken.dead) return;
    // Keep distinct tracks, including alternate/forced versions. Remove only duplicate paths.
    const counts = {}, numbered = {};
    for (const t of tracks) counts[t.lang] = (counts[t.lang] || 0) + 1;
    for (const t of tracks) {
      const n = numbered[t.lang] = (numbered[t.lang] || 0) + 1;
      t.key = 'emb-' + t.lang + (n > 1 ? '-' + n : '');
      t.label = (LANGS[t.lang] || t.lang.toUpperCase()) + (counts[t.lang] > 1 ? ' (' + n + ')' : '');
    }
    tracks.sort((a, b) => (a.lang === 'eng' ? 0 : 1) - (b.lang === 'eng' ? 0 : 1));
    el.addEventListener('seeking', wake);
    el.addEventListener('subtitletrackchange', onChoice);
    timer = setInterval(pulse, 1000); pulse();
  })();
}
