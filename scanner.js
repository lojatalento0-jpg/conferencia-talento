// Camera barcode reader. Native BarcodeDetector first; html5-qrcode (CDN, loaded on demand) for iOS / old Android.
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];
const CDN = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';

async function nativeOk() {
  if (!('BarcodeDetector' in window)) return false;
  try { const f = await window.BarcodeDetector.getSupportedFormats(); return f.includes('ean_13'); } catch (_) { return false; }
}
function loadScript(src) {
  return new Promise((ok, err) => {
    if (window.Html5Qrcode) return ok();
    const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => err(new Error('Sem internet para carregar o leitor da câmera.'));
    document.head.appendChild(s);
  });
}

// host: empty element; onCode(code) called once per distinct read (same code ignored for 1.5 s).
// Returns { stop(), pause(bool), engine }.
export async function startScanner(host, onCode, zoom = 1) {
  let last = '', lastAt = 0, paused = false, stopped = false;
  const emit = (raw) => {
    const code = String(raw || '').trim(); const now = Date.now();
    if (!code || paused || stopped) return;
    if (code === last && now - lastAt < 1500) return;
    last = code; lastAt = now; onCode(code);
  };

  if (await nativeOk()) {
    const det = new window.BarcodeDetector({ formats: FORMATS });
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    // dense DANFE barcode needs focus; zoom lets the phone stay far enough to focus
    const track = stream.getVideoTracks()[0], max = track.getCapabilities?.().zoom?.max;
    track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    if (zoom > 1 && max) track.applyConstraints({ advanced: [{ zoom: Math.min(zoom, max) }] }).catch(() => {});
    const v = document.createElement('video'); v.setAttribute('playsinline', ''); v.muted = true; v.srcObject = stream; host.appendChild(v);
    await v.play();
    const loop = async () => {
      if (stopped) return;
      if (!paused && v.readyState >= 2) { try { const r = await det.detect(v); if (r.length) emit(r[0].rawValue); } catch (_) { /* frame not ready */ } }
      setTimeout(loop, 120);
    };
    loop();
    return { engine: 'nativo', pause: (p) => { paused = p; }, stop: () => { stopped = true; stream.getTracks().forEach((t) => t.stop()); v.remove(); } };
  }

  await loadScript(CDN);
  const H = window.Html5Qrcode, F = window.Html5QrcodeSupportedFormats;
  host.id = host.id || 'leitor-' + Date.now();
  const q = new H(host.id, { verbose: false, formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.ITF] });
  await q.start({ facingMode: 'environment' }, { videoConstraints: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, fps: 12, qrbox: (w, h) => ({ width: Math.floor(w * 0.85), height: Math.floor(Math.min(h, w) * 0.45) }) }, emit, () => {});
  return { engine: 'html5-qrcode', pause: (p) => { paused = p; }, stop: () => { stopped = true; q.stop().catch(() => {}).finally(() => { host.innerHTML = ''; }); } };
}

// Still photo from the phone's own camera app: full resolution and real autofocus. Returns the code or ''.
export async function lerFoto(file) {
  if (await nativeOk()) {
    const r = await new window.BarcodeDetector({ formats: FORMATS }).detect(await createImageBitmap(file));
    return r.length ? r[0].rawValue : '';
  }
  await loadScript(CDN);
  const div = document.createElement('div'); div.id = 'foto-' + Date.now(); div.hidden = true; document.body.appendChild(div);
  try { return await new window.Html5Qrcode(div.id).scanFile(file, false); }
  catch (_) { return ''; }
  finally { div.remove(); }
}

/* Feedback: short high beep + buzz on hit, low double beep on miss. */
let ac = null;
export function feedback(ok = true) {
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    const tone = (f, t0, d) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; o.type = 'square'; g.gain.value = 0.15; o.connect(g); g.connect(ac.destination); o.start(ac.currentTime + t0); o.stop(ac.currentTime + t0 + d); };
    if (ok) tone(1760, 0, 0.09); else { tone(330, 0, 0.15); tone(330, 0.22, 0.15); }
  } catch (_) { /* no audio */ }
  if (navigator.vibrate) navigator.vibrate(ok ? 70 : [120, 80, 120]);
}
