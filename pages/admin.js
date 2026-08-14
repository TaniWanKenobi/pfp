import Head from 'next/head'
import { useState, useEffect, useRef, useCallback } from 'react'
import { shrinkImage } from '../lib/shrink-image'

const box = {
  background: '#252525', border: '1px solid #333', color: '#e0e0e0',
  padding: '0.5rem', borderRadius: '5px', fontSize: '0.9rem',
};
const btn = {
  background: 'transparent', border: '1px solid #444', color: '#aaa',
  padding: '0.35rem 0.7rem', borderRadius: '5px', cursor: 'pointer', fontSize: '0.85rem',
};
const primaryBtn = { ...btn, background: '#ec3750', border: 'none', color: 'white' };

const DEFAULT_VIEW = { zoom: 1, x: 0, y: 0, rot: 0 };
const DEFAULT_FILTERS = { brightness: 100, contrast: 100, saturate: 100 };

function CropEditor({ image, authKey, onDone, onCancel }) {
  const canvasRef = useRef(null);
  const previewRef = useRef(null);
  const imgRef = useRef(null);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState(DEFAULT_VIEW);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let objectUrl;
    fetch(`/api/admin/fetch?name=${encodeURIComponent(image.name)}&original=1`, {
      headers: { 'x-auth-key': authKey },
    })
      .then((r) => { if (!r.ok) throw new Error('load failed'); return r.blob(); })
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => { imgRef.current = img; setLoaded(true); };
        img.src = objectUrl;
      })
      .catch(() => setError('couldn\'t load this image for editing — it may have just been renamed or deleted. close this and refresh the page.'));
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [image.name, authKey]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.filter = 'none';
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, 400, 400);

    const cover = Math.max(400 / img.width, 400 / img.height);
    const scale = cover * view.zoom;

    ctx.filter = `brightness(${filters.brightness}%) contrast(${filters.contrast}%) saturate(${filters.saturate}%)`;
    ctx.translate(200 + view.x, 200 + view.y);
    ctx.rotate((view.rot * Math.PI) / 180);
    ctx.scale(scale, scale);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    ctx.restore();

    const preview = previewRef.current;
    if (preview) {
      const pctx = preview.getContext('2d');
      pctx.clearRect(0, 0, 48, 48);
      pctx.drawImage(canvas, 0, 0, 48, 48);
    }
  }, [view, filters]);

  useEffect(() => { if (loaded) draw(); }, [loaded, draw]);

  // zoom around the canvas center, keeping the centered point fixed
  const zoomTo = useCallback((nextZoom) => {
    setView((v) => {
      const z = Math.min(8, Math.max(0.3, nextZoom));
      const r = z / v.zoom;
      return { ...v, zoom: z, x: v.x * r, y: v.y * r };
    });
  }, []);

  // Hands-on controls: drag to pan (mouse/touch/pen via pointer events),
  // scroll wheel to zoom, two-finger pinch to zoom on touch screens.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !loaded) return;
    const pointers = new Map();
    let lastPinchDist = 0;
    const canvasScale = () => 400 / canvas.getBoundingClientRect().width;

    const onDown = (e) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      e.preventDefault();
    };
    const onMove = (e) => {
      if (!pointers.has(e.pointerId)) return;
      const prev = pointers.get(e.pointerId);
      const cur = { x: e.clientX, y: e.clientY };
      pointers.set(e.pointerId, cur);
      const k = canvasScale();
      if (pointers.size === 1) {
        setView((v) => ({ ...v, x: v.x + (cur.x - prev.x) * k, y: v.y + (cur.y - prev.y) * k }));
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (lastPinchDist > 0) {
          const ratio = dist / lastPinchDist;
          setView((v) => {
            const z = Math.min(8, Math.max(0.3, v.zoom * ratio));
            const r = z / v.zoom;
            return { ...v, zoom: z, x: v.x * r, y: v.y * r };
          });
        }
        lastPinchDist = dist;
      }
      e.preventDefault();
    };
    const onUp = (e) => {
      pointers.delete(e.pointerId);
      lastPinchDist = 0;
    };
    const onWheel = (e) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0015);
      setView((v) => {
        const z = Math.min(8, Math.max(0.3, v.zoom * factor));
        const r = z / v.zoom;
        return { ...v, zoom: z, x: v.x * r, y: v.y * r };
      });
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [loaded]);

  const rotateBy = (deg) => setView((v) => {
    let rot = (v.rot + deg) % 360;
    if (rot > 180) rot -= 360;
    if (rot < -180) rot += 360;
    return { ...v, rot };
  });

  const save = () => {
    setSaving(true);
    canvasRef.current.toBlob(async (blob) => {
      try {
        const res = await fetch(`/api/admin/replace?filename=${encodeURIComponent(image.name)}`, {
          method: 'POST',
          headers: { 'x-auth-key': authKey, 'content-type': 'image/jpeg' },
          body: blob,
        });
        let data = null;
        try { data = await res.json(); } catch { /* not JSON */ }
        if (!res.ok) throw new Error((data && data.message) || `saving failed (HTTP ${res.status}) — try again in a few seconds`);
        onDone(data.name);
      } catch (err) {
        setError(err.message);
        setSaving(false);
      }
    }, 'image/jpeg', 0.92);
  };

  const slider = (label, value, min, max, step, onChange, format) => (
    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
      <span style={{ width: '5.5rem', flexShrink: 0 }}>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(Number(e.target.value))} style={{ flex: 1 }} />
      <span style={{ width: '3.2rem', textAlign: 'right', color: '#666' }}>{format(value)}</span>
    </label>
  );

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 50,
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', overflowY: 'auto',
    }}>
      <div style={{ background: '#1b1b1b', border: '1px solid #333', borderRadius: '10px', padding: '1.25rem', maxWidth: '520px', width: '100%' }}>
        <h3 style={{ margin: '0 0 0.5rem', color: '#e0e0e0', fontWeight: 500 }}>editing {image.name}</h3>
        <p style={{ margin: '0 0 0.75rem', color: '#555', fontSize: '0.75rem' }}>
          drag the image to move it · scroll to zoom · pinch on touch screens · edits always start from the full original — nothing is ever lost
        </p>
        {error && <p style={{ color: '#ec3750', fontSize: '0.85rem' }}>{error}</p>}
        {!loaded && !error && <p style={{ color: '#888' }}>loading…</p>}
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <canvas ref={canvasRef} width={400} height={400}
            style={{ width: '320px', height: '320px', maxWidth: '100%', borderRadius: '8px', border: '1px solid #333', cursor: 'grab', touchAction: 'none' }} />
          <div style={{ textAlign: 'center' }}>
            <canvas ref={previewRef} width={48} height={48}
              style={{ width: '48px', height: '48px', borderRadius: '50%', border: '1px solid #333' }} />
            <div style={{ color: '#666', fontSize: '0.7rem', marginTop: '0.25rem' }}>slack sidebar</div>
          </div>
        </div>
        <div style={{ marginTop: '0.75rem', display: 'grid', gap: '0.45rem', color: '#888', fontSize: '0.8rem' }}>
          {slider('zoom', view.zoom, 0.3, 8, 0.01, zoomTo, (v) => `${v.toFixed(2)}×`)}
          {slider('rotation', view.rot, -180, 180, 1, (v) => setView((s) => ({ ...s, rot: v })), (v) => `${v}°`)}
          {slider('brightness', filters.brightness, 40, 200, 1, (v) => setFilters((f) => ({ ...f, brightness: v })), (v) => `${v}%`)}
          {slider('contrast', filters.contrast, 40, 200, 1, (v) => setFilters((f) => ({ ...f, contrast: v })), (v) => `${v}%`)}
          {slider('saturation', filters.saturate, 0, 250, 1, (v) => setFilters((f) => ({ ...f, saturate: v })), (v) => `${v}%`)}
          <div>
            <button style={btn} onClick={() => rotateBy(-90)}>⟲ 90°</button>{' '}
            <button style={btn} onClick={() => rotateBy(90)}>⟳ 90°</button>{' '}
            <button style={btn} onClick={() => setView(DEFAULT_VIEW)}>reset position</button>{' '}
            <button style={btn} onClick={() => setFilters(DEFAULT_FILTERS)}>reset colors</button>
          </div>
        </div>
        <div style={{ marginTop: '1rem', display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
          <button style={btn} onClick={onCancel} disabled={saving}>cancel</button>
          <button style={primaryBtn} onClick={save} disabled={!loaded || saving}>
            {saving ? 'saving…' : 'save (400×400 crop)'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Admin() {
  const [authKey, setAuthKey] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [images, setImages] = useState(null);
  const [current, setCurrent] = useState(null);
  const [slackInfo, setSlackInfo] = useState({ externalChange: false, slackAvatar: null, slackVerified: false });
  const [schedule, setSchedule] = useState({ everyMinutes: 0, nextAt: null });
  const [minutesInput, setMinutesInput] = useState('');
  const [nowTs, setNowTs] = useState(Date.now());
  const tickInFlight = useRef(false);
  const [status, setStatus] = useState(null);
  const [editing, setEditing] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const dragDepth = useRef(0);

  const load = useCallback(async (key) => {
    let res;
    try {
      res = await fetch('/api/admin/images', { headers: { 'x-auth-key': key }, cache: 'no-store' });
    } catch {
      throw new Error('network');
    }
    if (!res.ok) throw new Error('auth');
    const data = await res.json();
    setImages(data.images);
    setCurrent(data.current);
    setSlackInfo({
      externalChange: !!data.externalChange,
      slackAvatar: data.slackAvatar || null,
      slackVerified: !!data.slackVerified,
    });
    if (data.schedule) setSchedule(data.schedule);
  }, []);

  useEffect(() => {
    const saved = window.sessionStorage.getItem('pfp-admin-key');
    if (saved) {
      load(saved).then(() => setAuthKey(saved)).catch(() => window.sessionStorage.removeItem('pfp-admin-key'));
    }
  }, [load]);

  const login = async (e) => {
    e.preventDefault();
    if (!passwordInput) {
      setStatus('type the owner password first — it\'s the BYPASS_PASSWORD value');
      return;
    }
    try {
      await load(passwordInput);
      setAuthKey(passwordInput);
      window.sessionStorage.setItem('pfp-admin-key', passwordInput);
      setStatus(null);
    } catch (err) {
      setStatus(err.message === 'network'
        ? 'couldn\'t reach the server — check your internet connection and try again'
        : 'that\'s not the right password — it\'s the BYPASS_PASSWORD value (check .env.local or your Vercel env vars)');
    }
  };

  const logout = () => {
    window.sessionStorage.removeItem('pfp-admin-key');
    setAuthKey('');
    setPasswordInput('');
    setImages(null);
    setStatus(null);
  };

  const api = async (path, options, okMessage) => {
    setStatus('working…');
    try {
      const res = await fetch(path, { ...options, headers: { 'x-auth-key': authKey, ...(options.headers || {}) } });
      let data = null;
      try { data = await res.json(); } catch { /* not JSON */ }
      if (!res.ok) {
        setStatus(`⚠️ ${friendlyHttpError(res.status, data)}`);
        if (res.status === 404) await load(authKey);
        return;
      }
      setStatus(okMessage);
      await load(authKey);
    } catch {
      setStatus('⚠️ couldn\'t reach the server — check your internet connection and try again');
    }
  };

  const saveWeight = (name, weight) =>
    api('/api/admin/weight', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, weight: Number(weight) }),
    }, `weight of ${name} set to ${weight}`);

  const removeImg = (name) => {
    if (!window.confirm(`delete ${name} from the pool?`)) return;
    api('/api/admin/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    }, `deleted ${name}`);
  };

  const renameImg = (name) => {
    const to = window.prompt(`new name for ${name} (extension stays):`, name.replace(/\.[^.]*$/, ''));
    if (!to) return;
    api('/api/admin/rename', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ from: name, to }),
    }, `renamed to ${to}`);
  };

  const setAsPfp = () => {
    setStatus('changing pfp…');
    fetch(`/api/set-profile?bypass=${encodeURIComponent(authKey)}`, { redirect: 'manual' })
      .then(() => { setStatus('pfp changed (random weighted pick)'); return load(authKey); })
      .catch(() => setStatus('⚠️ couldn\'t reach the server — check your internet connection and try again'));
  };

  const usePfp = (name) =>
    api('/api/admin/use', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    }, `🎩 your slack pfp is now ${name}`);

  // Vercel rejects request bodies over ~4.5MB before our code runs,
  // so catch oversized files up front with a clear message.
  const MAX_UPLOAD = 4.4 * 1024 * 1024;
  const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)}MB`;

  const friendlyHttpError = (status, data) => {
    if (data && data.message) return data.message;
    if (status === 403) return 'the password stopped working — click "log out", then enter it again';
    if (status === 413) return `too big for the server (limit ~${mb(MAX_UPLOAD)}) — compress or resize it first`;
    if (status === 404) return 'that image no longer exists — the list was probably stale (refreshing it now)';
    if (status >= 500) return `the server had a hiccup (HTTP ${status}) — wait a few seconds and try again`;
    return `something went wrong (HTTP ${status}) — try again, and if it keeps happening, reload the page`;
  };

  const uploadFiles = useCallback(async (files, source) => {
    const all = Array.from(files || []);
    const list = all.filter((f) => f && (f.type.startsWith('image/') || f.type === ''));
    if (list.length === 0) {
      setStatus(source === 'paste'
        ? 'nothing pasted that looks like an image — copy an image (not a link or text) and press Ctrl+V again'
        : 'none of those files are images — only PNG, JPG, GIF, and WebP can join the pool');
      return;
    }

    const added = [];
    const failed = [];
    const notes = [];
    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      let name = file.name;
      if (source === 'paste' || !name || name === 'image.png') {
        const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
        name = `pasted-${stamp}.${ext}`;
      }

      let body = file;
      let contentType = file.type || 'application/octet-stream';
      if (file.size > MAX_UPLOAD) {
        setStatus(`${name} is ${mb(file.size)} — auto-resizing it to fit…`);
        try {
          const shrunk = await shrinkImage(file, MAX_UPLOAD);
          if (!shrunk) {
            failed.push(`${name}: couldn't shrink it below ${mb(MAX_UPLOAD)} — resize it manually and try again`);
            continue;
          }
          body = shrunk;
          contentType = 'image/jpeg';
          name = name.replace(/\.[^.]*$/, '') + '.jpg';
          notes.push(`${name} auto-resized ${mb(file.size)} → ${mb(shrunk.size)}`);
        } catch {
          failed.push(`${name}: couldn't read it for resizing — it may not be a valid image`);
          continue;
        }
      }

      setStatus(`uploading ${name}… (${i + 1} of ${list.length})`);
      try {
        const res = await fetch(`/api/add-image?filename=${encodeURIComponent(name)}`, {
          method: 'POST',
          headers: { 'x-auth-key': authKey, 'content-type': contentType },
          body,
        });
        let data = null;
        try { data = await res.json(); } catch { /* platform error pages aren't JSON */ }
        if (!res.ok) {
          failed.push(`${name}: ${friendlyHttpError(res.status, data)}`);
        } else {
          added.push(data.name);
        }
      } catch {
        failed.push(`${name}: couldn't reach the server — check your internet connection and try again`);
      }
    }

    const parts = [];
    if (added.length) parts.push(`✅ added ${added.length} image(s): ${added.join(', ')}`);
    if (notes.length) parts.push(`📉 ${notes.join('  •  ')}`);
    if (failed.length) parts.push(`⚠️ ${failed.join('  •  ')}`);
    setStatus(parts.join('   '));
    if (added.length) await load(authKey);
  }, [authKey, load]);

  const upload = async (e) => {
    const input = e.target;
    await uploadFiles(input.files);
    input.value = '';
  };

  // Countdown clock: tick every second; when the schedule comes due, call
  // /api/tick so the rotation happens on time while this page is open.
  useEffect(() => {
    if (!authKey) return;
    const interval = setInterval(() => setNowTs(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [authKey]);

  useEffect(() => {
    if (!authKey || !schedule.everyMinutes || !schedule.nextAt) return;
    if (nowTs < schedule.nextAt || tickInFlight.current) return;
    tickInFlight.current = true;
    fetch('/api/tick', { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        if (data.rotated) setStatus(`⏱ auto-rotated to ${data.name}`);
        return load(authKey);
      })
      .catch(() => { /* next second's check will retry */ })
      .then(() => { tickInFlight.current = false; });
  }, [authKey, nowTs, schedule, load]);

  const saveSchedule = (everyMinutes) =>
    api('/api/admin/schedule', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ everyMinutes }),
    }, everyMinutes > 0 ? `⏱ auto-rotation on: every ${everyMinutes} minute(s)` : '⏱ auto-rotation turned off');

  // Keep the gallery (and the "current pfp" badge) fresh: refresh when the
  // tab regains focus and every 30s in the background, so changes made from
  // Slack (/tpfp) show up without a manual reload.
  useEffect(() => {
    if (!authKey) return;
    const refresh = () => load(authKey).catch(() => { /* transient network issue — next tick will retry */ });
    window.addEventListener('focus', refresh);
    const interval = setInterval(refresh, 30000);
    return () => {
      window.removeEventListener('focus', refresh);
      clearInterval(interval);
    };
  }, [authKey, load]);

  // Paste an image (e.g. a screenshot) anywhere on the page to add it
  useEffect(() => {
    if (!authKey) return;
    const onPaste = (e) => {
      const items = Array.from((e.clipboardData && e.clipboardData.items) || []);
      const files = items.filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter(Boolean);
      if (files.length) {
        e.preventDefault();
        uploadFiles(files, 'paste');
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [authKey, uploadFiles]);

  const onDragEnter = (e) => {
    e.preventDefault();
    if (!authKey) return;
    dragDepth.current += 1;
    setDragOver(true);
  };
  const onDragLeave = (e) => {
    e.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragOver(false);
  };
  const onDrop = (e) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDragOver(false);
    if (!authKey) return;
    uploadFiles(e.dataTransfer.files);
  };

  return (
    <div
      onDragEnter={onDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      style={{ minHeight: '100vh', background: '#161616', color: '#e0e0e0', fontFamily: 'system-ui, sans-serif', padding: '2rem 1rem' }}
    >
      <Head><title>pfp admin</title></Head>
      {dragOver && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 40, pointerEvents: 'none',
          background: 'rgba(236,55,80,0.12)', border: '3px dashed #ec3750',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <div style={{ background: '#1b1b1b', border: '1px solid #333', borderRadius: '10px', padding: '1rem 2rem', fontSize: '1.1rem', color: '#e0e0e0' }}>
            📥 drop image(s) to add them to the pool
          </div>
        </div>
      )}
      <div style={{ maxWidth: '960px', margin: '0 auto' }}>
        <h1 style={{ fontWeight: 500, fontSize: '1.4rem' }}>🎩 pfp admin</h1>

        {!authKey ? (
          <form onSubmit={login} style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem' }}>
            <input type="password" placeholder="owner password" value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)} style={box} autoFocus />
            <button type="submit" style={primaryBtn}>enter</button>
            {status && <span style={{ color: '#ec3750', alignSelf: 'center', fontSize: '0.85rem' }}>{status}</span>}
          </form>
        ) : (
          <>
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', margin: '1rem 0', flexWrap: 'wrap' }}>
              <label style={{ ...btn, display: 'inline-block' }}>
                + add image
                <input type="file" accept="image/*" multiple onChange={upload} style={{ display: 'none' }} />
              </label>
              <button style={btn} onClick={() => setAsPfp()}>🎲 roll pfp now</button>
              <button style={btn} onClick={logout}>log out</button>
              <a href="/" style={{ color: '#666', fontSize: '0.85rem' }}>← back to site</a>
            </div>
            <p style={{ color: '#555', fontSize: '0.8rem', margin: '0 0 1rem' }}>
              tip: drag &amp; drop image files anywhere on this page, or paste a copied image / screenshot with Ctrl+V
            </p>
            <div style={{ background: '#1e1e1e', border: '1px solid #2c2c2c', borderRadius: '10px', padding: '0.75rem 1rem', margin: '0 0 1rem', display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap', fontSize: '0.85rem', color: '#aaa' }}>
              <span>⏱ auto-rotation:</span>
              {schedule.everyMinutes > 0 ? (
                <>
                  <strong style={{ color: '#e0e0e0' }}>every {schedule.everyMinutes} min</strong>
                  <span style={{ color: '#ec3750', fontVariantNumeric: 'tabular-nums' }}>
                    next change in {(() => {
                      const s = Math.max(0, Math.ceil(((schedule.nextAt || 0) - nowTs) / 1000));
                      const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
                      const pad = (n) => String(n).padStart(2, '0');
                      return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
                    })()}
                  </span>
                  <button style={btn} onClick={() => saveSchedule(0)}>turn off</button>
                </>
              ) : (
                <span style={{ color: '#666' }}>off</span>
              )}
              <span style={{ marginLeft: 'auto', display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                <input type="number" min="1" max="10080" placeholder="minutes" value={minutesInput}
                  onChange={(e) => setMinutesInput(e.target.value)}
                  style={{ ...box, width: '5.5rem', padding: '0.3rem 0.5rem' }} />
                <button style={btn} onClick={() => { const m = Number(minutesInput); if (m >= 1) { saveSchedule(m); setMinutesInput(''); } else { setStatus('enter how many minutes between changes (1 or more)'); } }}>
                  set timer
                </button>
              </span>
              <span style={{ width: '100%', color: '#555', fontSize: '0.72rem' }}>
                fires on time while this page is open; when it&apos;s closed, any visit to the site also advances it.
                for guaranteed timing 24/7, point a free pinger (e.g. cron-job.org) at /api/tick every few minutes.
              </span>
            </div>
            {status && <p style={{ color: '#aaa', fontSize: '0.85rem', margin: '0 0 1rem', whiteSpace: 'pre-wrap' }}>{status}</p>}
            {slackInfo.externalChange && (
              <p style={{ color: '#e8a23d', fontSize: '0.85rem', margin: '0 0 1rem' }}>
                ⚠️ your slack pfp was last changed <strong>outside this app</strong>
                {slackInfo.slackAvatar && (
                  <> — slack currently shows: <img src={slackInfo.slackAvatar} alt="actual slack avatar"
                    style={{ width: '28px', height: '28px', borderRadius: '50%', verticalAlign: 'middle', border: '1px solid #555', margin: '0 0.25rem' }} /></>
                )}
                — hit &quot;use as pfp&quot; on any image below to take back control
              </p>
            )}
            {!slackInfo.slackVerified && (
              <p style={{ color: '#555', fontSize: '0.75rem', margin: '0 0 1rem' }}>
                note: the &quot;current pfp&quot; badge shows this app&apos;s last change. to have it verified against slack itself,
                re-paste the app manifest (it now includes the <code>users.profile:read</code> scope) and reinstall the slack app.
              </p>
            )}

            {images === null ? <p style={{ color: '#888' }}>loading…</p> : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '1rem' }}>
                {images.map((img) => (
                  <div key={img.name} style={{ background: '#1e1e1e', border: img.name === current ? '1px solid #ec3750' : '1px solid #2c2c2c', borderRadius: '10px', padding: '1rem', position: 'relative' }}>
                    {img.name === current && (
                      <span style={{ position: 'absolute', top: '-0.6rem', right: '0.75rem', background: '#ec3750', color: 'white', fontSize: '0.65rem', padding: '0.1rem 0.5rem', borderRadius: '99px' }}>
                        current pfp
                      </span>
                    )}
                    <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start' }}>
                      <img src={img.url} alt={img.name}
                        style={{ width: '96px', height: '96px', objectFit: 'cover', borderRadius: '8px', border: '1px solid #333' }} />
                      <div style={{ textAlign: 'center' }}>
                        <div style={{ color: '#666', fontSize: '0.65rem', marginBottom: '0.25rem' }}>on slack:</div>
                        <img src={img.url} alt=""
                          style={{ width: '48px', height: '48px', objectFit: 'cover', borderRadius: '50%', border: '1px solid #333' }} />
                        {' '}
                        <img src={img.url} alt=""
                          style={{ width: '24px', height: '24px', objectFit: 'cover', borderRadius: '4px', border: '1px solid #333', verticalAlign: 'top' }} />
                      </div>
                    </div>
                    <div style={{ marginTop: '0.6rem', fontSize: '0.85rem', wordBreak: 'break-all', color: '#ccc' }}>{img.name}</div>
                    <div style={{ marginTop: '0.5rem', display: 'flex', gap: '0.4rem', alignItems: 'center', fontSize: '0.8rem', color: '#888' }}>
                      weight
                      <input type="number" min="0" max="1000" step="0.5" defaultValue={img.weight}
                        key={`${img.name}-${img.weight}`}
                        onBlur={(e) => { if (Number(e.target.value) !== img.weight) saveWeight(img.name, e.target.value); }}
                        style={{ ...box, width: '4.5rem', padding: '0.25rem 0.4rem' }} />
                      <span>→ picked {(img.share * 100).toFixed(0)}% of the time</span>
                    </div>
                    <div style={{ marginTop: '0.6rem', display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <button style={{ ...primaryBtn, opacity: img.name === current ? 0.5 : 1 }}
                        disabled={img.name === current}
                        onClick={() => usePfp(img.name)}>
                        {img.name === current ? '✓ in use' : '🎩 use as pfp'}
                      </button>
                      <button style={btn} onClick={() => setEditing(img)}>✂️ edit</button>
                      <button style={btn} onClick={() => renameImg(img.name)}>rename</button>
                      <button style={{ ...btn, color: '#ec3750', borderColor: '#5a2830' }} onClick={() => removeImg(img.name)}>delete</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {editing && (
          <CropEditor image={editing} authKey={authKey}
            onDone={(newName) => { setEditing(null); setStatus(`saved as ${newName}`); load(authKey); }}
            onCancel={() => setEditing(null)} />
        )}
      </div>
    </div>
  );
}
