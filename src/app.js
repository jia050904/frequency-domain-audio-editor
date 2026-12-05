import { createWaveform } from "./ui/waveform.js";
import { createSpectrogram } from "./ui/spectrogram.js";
import { createSpectrum } from "./ui/spectrum.js";
import * as D from "./dsp.js";
import * as SG from "./signals.js";
import * as C from "./core.js";
import * as W from "./wav.js";
import { fe, fdb, fHz, hz, fs3, mmss, esc } from "./ui/format.js";
import { ST } from "./ui/state.js";
import { fitCanvas, niceStep, niceCeil, tickLabel } from "./ui/canvas.js";
import { createPlayer } from "./audio/player.js";

const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
const COL = {
  ink: "#1F1E23",
  ink2: "#67646C",
  ink3: "#A3A0A8",
  line: "rgba(31,30,35,.09)",
  line2: "rgba(31,30,35,.22)",
  acc: "#A65553",
  accSoft: "rgba(166,85,83,.10)",
  cool: "#5F7898",
  cool2: "#9AAAC0",
  paper: "#FFFEFC",
  bg: "#F3F2EF",
};
const FONT = (w, px, st) => `${w} ${px}px Mona, system-ui, sans-serif`;
const MAX_SAMPLES = 1 << 20; // analysis segment limit (Bluestein buffer 2^21)

/* ---------------- UI helpers ---------------- */
let toastT = 0;
function toast(msg, err) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "on" + (err ? " err" : "");
  clearTimeout(toastT);
  toastT = setTimeout(() => (t.className = ""), err ? 5200 : 2800);
}
function status(msg, warn) {
  const s = $("#status");
  s.textContent = msg || "";
  s.className = warn ? "warn" : "";
  s.title = msg || "";
}
function busy(label, fn) {
  $("#busy").textContent = label;
  return new Promise((res) =>
    setTimeout(() => {
      try {
        fn();
      } catch (e) {
        console.error(e);
        toast(e.message, true);
      } finally {
        $("#busy").textContent = "";
        res();
      }
    }, 30),
  );
}
const GL = "01+./\\|-_=<>[]#%*:";

function scanFlash() {
  if (RM) return;
  const s = $("#edScan");
  s.classList.remove("on");
  void s.offsetWidth;
  s.classList.add("on");
}

const {
  AU,
  ensureCtx,
  duration,
  loopRegion,
  position,
  play,
  abPeriod,
  playWhich,
  showNP,
  pause,
  seek,
  setAB,
  setVolume,
  audioChanged,
  updateTransport,
  updateGainNote,
} = createPlayer({
  ST,
  $,
  $$,
  drawWave: () => drawWave(),
  drawWaveOverlay: () => drawWaveOverlay(),
  renderBanner: () => renderBanner(),
});

/* ======================================================================
     LOADING
     ====================================================================== */
function nfftFor(N) {
  if (ST.nfftMode === "p2") return D.nextPow2(N);
  if (ST.nfftMode === "p2x2") return 2 * D.nextPow2(N);
  return N;
}
const PRESET_VIEW = {
  T1: {
    f0: 0,
    f1: 2000,
    sel: [950, 1050],
    tf: [0.2, 0.8, 950, 1050],
    fmax: 2000,
  },
  T2: {
    f0: 0,
    f1: 4000,
    sel: [950, 1050],
    tf: [0.2, 0.8, 950, 1050],
    fmax: 4000,
  },
  T3: { f0: 0, f1: 2000, sel: [900, 1100], tf: [2, 4, 900, 1100], fmax: 2000 },
  T4: {
    f0: 980,
    f1: 1021,
    sel: [1000, 1001],
    tf: [0.2, 0.8, 990, 1010],
    fmax: 2000,
  },
};
function setSession(x, fs, meta) {
  const s = C.newSession(x, fs, meta, nfftFor(x.length));
  s.domain = ST.domain;
  C.applyFFT(s);
  if (AU.playing) pause();
  ST.s = s;
  ST.fftRedo = [];
  ST.stftRedo = [];
  ST.region = null;
  AU.pos = 0;
  ST.checks = null;
  ST.selMade =
    meta.kind === "file"
      ? { fft: false, stft: false }
      : { fft: true, stft: true };
  $("#loop").checked = x.length / fs <= 3; // 1-s experiment clips repeat by default
  AU.listened = false;
  ST.demoClosed = false;
  setAB("A");
  ST.tw = { t0: 0, t1: x.length / fs };
  const pv = PRESET_VIEW[meta.testId];
  if (pv) {
    Object.assign(ST.view, {
      f0: pv.f0,
      f1: pv.f1,
      axis: "lin",
      tfFmax: pv.fmax,
    });
    ST.selF = { f1: pv.sel[0], f2: pv.sel[1] };
    ST.selTF = { t1: pv.tf[0], t2: pv.tf[1], f1: pv.tf[2], f2: pv.tf[3] };
  } else if (meta.kind === "sample") {
    const r = SG.SAMPLE.remove;
    Object.assign(ST.view, { f0: 0, f1: 4000, axis: "lin", tfFmax: 4000 });
    ST.selF = { f1: r[0], f2: r[1] };
    ST.selTF = { t1: 0, t2: SG.SAMPLE.duration, f1: r[0], f2: r[1] };
  } else {
    Object.assign(ST.view, {
      f0: 20,
      f1: fs / 2,
      axis: "log",
      tfFmax: Math.min(fs / 2, 8000),
    });
    ST.selF = { f1: 1000, f2: 2000 };
    const T = x.length / fs;
    ST.selTF = { t1: T * 0.25, t2: T * 0.5, f1: 1000, f2: 2000 };
  }
  ST.stftCfg =
    fs > 24000
      ? { L: 2048, H: 512, nfft: 2048, win: "hann" }
      : { L: 1024, H: 256, nfft: 1024, win: "hann" };
  if (meta.expId && SG.EXPERIMENTS[meta.expId].stft)
    ST.stftCfg = Object.assign({}, SG.EXPERIMENTS[meta.expId].stft);
  syncStftInputs();
  ST.stftDirty = true;
  if (ST.domain === "stft") computeSTFT();
  syncAxisSeg();
  $("#tfFmax").value = ST.view.tfFmax;
  refreshDisplayCache();
  audioChanged();
  renderAll();
}
function loadTest(id, expId) {
  const g = SG.generate(id);
  ST.full = null;
  ST.exp = expId || null;
  setSession(g.x, g.fs, {
    kind: "test",
    testId: id,
    expId: expId || null,
    name: TEST_UI[id].name,
    note: g.spec.note,
    fsFile: g.fs,
    channels: 1,
    decoder: "generated in code (float64)",
    mono: "—",
  });
}
async function loadSample() {
  await busy("Loading sample", () => {
    const g = SG.sampleAudio();
    ST.full = null;
    ST.exp = null;
    ST.demoRef = g.clean;
    setSession(g.x, g.fs, {
      kind: "sample",
      name: SG.SAMPLE.name,
      note: SG.SAMPLE.note,
      fsFile: g.fs,
      channels: 1,
      decoder: "generated in code (float64)",
      mono: "—",
    });
  });
  status(
    "Demo loaded: a melody with a steady 1500 Hz tone. Play Original, press Remove Interference, then Play Edited.",
  );
}
async function loadExperiment(id) {
  const e = SG.EXPERIMENTS[id];
  closeDrawers();
  ST.nfftMode = "N";
  $("#nfftMode").value = "N";
  ST.shape = "hard";
  syncShape();
  setDomain(e.domain, true);
  await busy("Loading experiment " + id.slice(1), () => {
    loadTest(e.signal, id);
    selectStep(id, 0, true);
    refreshDisplayCache();
    renderAll();
  });
  scanFlash();
  status(
    EXP_UI[id].title +
      " loaded. Use the edit button on the right, then compare Original and Edited.",
  );
}

async function onFile(file) {
  if (!file) return;
  if (file.size === 0) {
    toast("The selected file is empty (0 bytes).", true);
    return;
  }
  let buf;
  try {
    buf = await file.arrayBuffer();
  } catch (e) {
    toast("Could not read the file: " + e.message, true);
    return;
  }
  let res = null,
    decoder = "",
    fsFile = null,
    wavErr = "";
  const h = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  if (String.fromCharCode.apply(null, h) === "RIFF") {
    try {
      const w = W.parse(buf);
      res = { fs: w.fs, channels: w.channels };
      fsFile = w.fs;
      decoder = `WAV parser (${w.format} ${w.bits}-bit) at the file's own rate`;
    } catch (e) {
      wavErr = e.message;
    }
  }
  if (!res) {
    try {
      const ctx = ensureCtx();
      const ab = await new Promise((ok, no) => {
        const p = ctx.decodeAudioData(buf.slice(0), ok, no);
        if (p && p.then) p.then(ok, no);
      });
      const ch = [];
      for (let c = 0; c < ab.numberOfChannels; c++)
        ch.push(Float64Array.from(ab.getChannelData(c)));
      res = { fs: ab.sampleRate, channels: ch };
      decoder = `browser decoder, output at ${ab.sampleRate} Hz (audio device rate; a compressed file's own rate is not exposed and may differ)`;
    } catch (e) {
      toast(
        'Could not decode "' +
          file.name +
          '"' +
          (wavErr ? " (" + wavErr + ")" : "") +
          ". Try WAV, MP3 or M4A.",
        true,
      );
      return;
    }
  }
  if (!res.channels.length || !res.channels[0].length) {
    toast("The file contains no audio samples.", true);
    return;
  }
  ST.full = Object.assign(res, { name: file.name, decoder, fsFile });
  const dur = res.channels[0].length / res.fs,
    maxLen = MAX_SAMPLES / res.fs;
  ST.seg = {
    start: 0,
    len: Math.min(dur, 10, maxLen),
    mono: res.channels.length > 1 ? "mean" : "c0",
  };
  ST.exp = null;
  await applySegment();
  if (dur > ST.seg.len + 1e-9)
    toast(
      `Editing the first ${ST.seg.len.toFixed(1)} s of ${dur.toFixed(1)} s. Choose another part under Advanced settings → Audio segment.`,
    );
}
async function applySegment() {
  const F = ST.full,
    fs = F.fs,
    total = F.channels[0].length,
    maxLen = MAX_SAMPLES / fs;
  const start = Math.max(0, Math.min(ST.seg.start, total / fs - 0.01));
  const len = Math.max(0.05, Math.min(ST.seg.len, maxLen, total / fs - start));
  const n0 = Math.round(start * fs),
    n = Math.min(total - n0, Math.round(len * fs));
  if (n < 64) {
    toast("Segment too short (need at least 64 samples).", true);
    return;
  }
  const x = new Float64Array(n),
    chs = F.channels,
    mono = ST.seg.mono;
  if (mono === "mean") {
    for (const c of chs)
      for (let i = 0; i < n; i++) x[i] += c[n0 + i] / chs.length;
  } else {
    const c = chs[mono === "c1" && chs.length > 1 ? 1 : 0];
    for (let i = 0; i < n; i++) x[i] = c[n0 + i];
  }
  ST.seg.start = start;
  ST.seg.len = n / fs;
  await busy(`Analysing ${n.toLocaleString("en-US")} samples`, () =>
    setSession(x, fs, {
      kind: "file",
      name: F.name,
      fsFile: F.fsFile,
      decoder: F.decoder,
      channels: chs.length,
      mono:
        chs.length === 1
          ? "single channel"
          : mono === "mean"
            ? "mean of all channels x = (1/C)·Σ x_c"
            : mono === "c0"
              ? "left channel only"
              : "right channel only",
      segStart: start,
      totalDur: total / fs,
    }),
  );
  status("Audio loaded. Drag across the spectrum to select a frequency range.");
}

/* ======================================================================
     COMPUTE
     ====================================================================== */
function computeSTFT() {
  const s = ST.s;
  if (!s) return;
  const st = C.setupSTFT(s, ST.stftCfg);
  ST.stftDirty = false;
  if (st.ok) C.applySTFT(s);
  showStftState();
  refreshDisplayCache();
}
function recompute() {
  const s = ST.s;
  if (ST.domain === "fft") C.applyFFT(s);
  else C.applySTFT(s);
  refreshDisplayCache();
  audioChanged();
}
function refreshDisplayCache() {
  const s = ST.s;
  if (!s) return;
  const r = s.fftRes,
    toDb = (A) => {
      const o = new Float32Array(A.length);
      for (let k = 0; k < A.length; k++)
        o[k] = A[k] > 0 ? 20 * Math.log10(A[k]) : -Infinity;
      return o;
    };
  ST.disp = {
    A0: r.A0,
    A1: r.A1,
    A0db: toDb(r.A0),
    A1db: toDb(r.A1),
    df: s.fs / s.nfft,
  };
  let mx = -Infinity;
  for (let k = 0; k < r.A0.length; k++)
    if (ST.disp.A0db[k] > mx) mx = ST.disp.A0db[k];
  ST.disp.topDb = Math.max(0, Math.ceil(mx / 10) * 10);
  ST.ver++;
  ST.img = {};
  ST.checks = null;
}
function checks() {
  if (!ST.s) return null;
  if (ST.checks && ST.checks.ver === ST.ver) return ST.checks.v;
  const v = C.experimentChecks(ST.s);
  ST.checks = { ver: ST.ver, v };
  return v;
}

const { SG_, specMap, drawEnvelope, drawSpec, drawSpecOverlay, tag } =
  createSpectrum({
    ST,
    niceCeil,
    $,
    fitCanvas,
    FONT,
    COL,
    tickLabel,
    niceStep,
    demoRemoved: (...args) => demoRemoved(...args),
    SG,
    hz,
    drawGhosts: (...args) => drawGhosts(...args),
    getDrag: () => drag,
    fHz,
    fdb,
    fe,
  });

const { tfMap, drawTF, drawTFOverlay, addGhost, drawGhosts } =
  createSpectrogram({
    ST,
    $,
    fitCanvas,
    FONT,
    COL,
    niceStep,
    tickLabel,
    position: (...args) => position(...args),
    hz,
    tag: (...args) => tag(...args),
    getDrag: () => drag,
    C,
    fs3,
    fHz,
    fdb,
    fe,
    RM,
    scanFlash: (...args) => scanFlash(...args),
    drawOverlay: (...args) => drawOverlay(...args),
    SG_,
    drawEnvelope: (...args) => drawEnvelope(...args),
  });

const { wMap, drawWave, drawWaveOverlay } = createWaveform({
  $,
  ST,
  fitCanvas,
  C,
  niceCeil,
  D,
  fe,
  AU,
  COL,
  FONT,
  niceStep,
  tickLabel,
  position: (...args) => position(...args),
  fs3,
  drawTFOverlay: (...args) => drawTFOverlay(...args),
});

/* ======================================================================
     INTERACTION — editor plot
     ====================================================================== */
function binStep() {
  const s = ST.s;
  return ST.domain === "fft"
    ? s.fs / s.nfft
    : s.fs / (s.stft && s.stft.ok ? s.stft.P.nfft : ST.stftCfg.nfft);
}
const snapF = (f) =>
  $("#snap").checked ? Math.round(f / binStep()) * binStep() : f;
const clampF = (f) => Math.max(0, Math.min(ST.s.fs / 2, f));
let drag = null;
function ovPos(e) {
  const r = $("#ov").getBoundingClientRect();
  return {
    x: e.clientX - r.left,
    y: e.clientY - r.top,
    W: r.width,
    H: r.height,
  };
}
function hitSpec(p) {
  if (!ST.selMade.fft) return "new";
  const M = specMap(p.W),
    xa = M.fx(ST.selF.f1),
    xb = M.fx(ST.selF.f2);
  if (Math.abs(p.x - xa) < 7) return "l";
  if (Math.abs(p.x - xb) < 7) return "r";
  if (p.x > xa && p.x < xb) return "move";
  return "new";
}
function hitTF(p) {
  if (!ST.selMade.stft) return "new";
  const M = tfMap(p.W, p.H),
    r = ST.selTF,
    xa = M.tx(r.t1),
    xb = M.tx(r.t2),
    ya = M.fy(r.f2),
    yb = M.fy(r.f1);
  const inY = p.y > ya - 7 && p.y < yb + 7,
    inX = p.x > xa - 7 && p.x < xb + 7;
  let h = "";
  if (inY && Math.abs(p.x - xa) < 7) h += "l";
  else if (inY && Math.abs(p.x - xb) < 7) h += "r";
  if (inX && Math.abs(p.y - ya) < 7) h += "t";
  else if (inX && Math.abs(p.y - yb) < 7) h += "b";
  if (h) return h;
  if (p.x > xa && p.x < xb && p.y > ya && p.y < yb) return "move";
  return "new";
}
function ovDown(e) {
  if (!ST.s || e.button !== 0 || ST.tab === "demo") return;
  if (ST.domain === "stft" && !(ST.s.stft && ST.s.stft.ok)) return;
  const p = ovPos(e);
  $("#ov").setPointerCapture(e.pointerId);
  if (ST.domain === "fft") {
    const M = specMap(p.W);
    if (p.x < SG_.L || p.x > p.W - SG_.R) return;
    drag = {
      mode: hitSpec(p),
      x0: p.x,
      f0: M.xf(p.x),
      sel: Object.assign({}, ST.selF),
      moved: false,
    };
  } else {
    const M = tfMap(p.W, p.H);
    drag = {
      mode: hitTF(p),
      x0: p.x,
      y0: p.y,
      t0: M.xt(p.x),
      f0: M.yf(p.y),
      sel: Object.assign({}, ST.selTF),
      moved: false,
    };
  }
  $("#ov").classList.add("drag");
}
function ovMove(e) {
  if (!ST.s) return;
  const p = ovPos(e);
  ST.hover = { where: ST.domain === "fft" ? "spec" : "tf", x: p.x, y: p.y };
  const ov = $("#ov");
  if (!drag) {
    if (ST.domain === "fft") {
      const h = hitSpec(p);
      ov.className =
        "ov" + (h === "l" || h === "r" ? " rs" : h === "move" ? " mv" : "");
    } else if (ST.s.stft && ST.s.stft.ok) {
      const h = hitTF(p);
      ov.className =
        "ov" +
        (h === "move"
          ? " mv"
          : /[lr]/.test(h)
            ? " rs"
            : /[tb]/.test(h)
              ? " rsv"
              : "");
    }
    drawOverlay();
    return;
  }
  if (
    Math.abs(p.x - drag.x0) > 2 ||
    (drag.y0 != null && Math.abs(p.y - drag.y0) > 2)
  )
    drag.moved = true;
  if (!drag.moved) return;
  ST.selMade[ST.domain] = true;
  if (ST.domain === "fft") {
    const M = specMap(p.W),
      f = clampF(M.xf(p.x)),
      o = drag.sel;
    if (drag.mode === "new") {
      ST.selF = {
        f1: snapF(Math.min(f, drag.f0)),
        f2: snapF(Math.max(f, drag.f0)),
      };
    } else if (drag.mode === "l") ST.selF.f1 = Math.min(snapF(f), ST.selF.f2);
    else if (drag.mode === "r") ST.selF.f2 = Math.max(snapF(f), ST.selF.f1);
    else {
      if (ST.view.axis === "log") {
        const r = f / Math.max(1e-9, clampF(drag.f0));
        let a = o.f1 * r,
          b = o.f2 * r;
        if (b > ST.s.fs / 2) {
          a *= ST.s.fs / 2 / b;
          b = ST.s.fs / 2;
        }
        ST.selF = { f1: snapF(a), f2: snapF(b) };
      } else {
        const dfm = snapF(f - clampF(drag.f0)),
          w = o.f2 - o.f1;
        let a = o.f1 + dfm;
        a = Math.max(0, Math.min(ST.s.fs / 2 - w, a));
        ST.selF = { f1: snapF(a), f2: snapF(a) + w };
      }
    }
  } else {
    const M = tfMap(p.W, p.H),
      t = Math.max(0, Math.min(M.T, M.xt(p.x))),
      f = clampF(M.yf(p.y)),
      o = drag.sel,
      r = ST.selTF;
    if (drag.mode === "new") {
      ST.selTF = {
        t1: Math.min(t, drag.t0),
        t2: Math.max(t, drag.t0),
        f1: snapF(Math.min(f, drag.f0)),
        f2: snapF(Math.max(f, drag.f0)),
      };
    } else if (drag.mode === "move") {
      const dt = t - drag.t0,
        dfm = f - drag.f0,
        w = o.t2 - o.t1,
        fw = o.f2 - o.f1;
      const a = Math.max(0, Math.min(M.T - w, o.t1 + dt)),
        b = Math.max(0, Math.min(ST.s.fs / 2 - fw, snapF(o.f1 + dfm)));
      ST.selTF = { t1: a, t2: a + w, f1: b, f2: b + fw };
    } else {
      if (drag.mode.includes("l")) r.t1 = Math.min(t, r.t2);
      if (drag.mode.includes("r")) r.t2 = Math.max(t, r.t1);
      if (drag.mode.includes("t")) r.f2 = Math.max(snapF(f), r.f1);
      if (drag.mode.includes("b")) r.f1 = Math.min(snapF(f), r.f2);
    }
  }
  syncSelInputs();
  drawOverlay();
  if (ST.domain === "stft") drawWaveOverlay();
}
function ovUp(e) {
  if (!drag) return;
  const p = ovPos(e);
  if (!drag.moved && ST.domain === "fft" && drag.mode === "new") {
    // click: select the single nearest bin
    const M = specMap(p.W),
      df = binStep(),
      k = Math.round(clampF(M.xf(p.x)) / df);
    ST.selF = { f1: k * df, f2: k * df };
    ST.selMade.fft = true;
    syncSelInputs();
  }
  const made = drag.moved || (ST.domain === "fft" && drag.mode === "new");
  drag = null;
  $("#ov").classList.remove("drag");
  drawOverlay();
  renderBanner();
  if (made) selectionDone();
}
function ovWheel(e) {
  if (!ST.s || ST.domain !== "fft") return;
  e.preventDefault();
  const p = ovPos(e),
    M = specMap(p.W),
    v = ST.view,
    nyq = ST.s.fs / 2,
    fc = M.xf(p.x);
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
    const dpx = e.shiftKey ? e.deltaY : e.deltaX;
    if (v.axis === "log") {
      const r = Math.exp((dpx / M.pw) * Math.log(v.f1 / Math.max(v.f0, 1)));
      setView(v.f0 * r, v.f1 * r);
    } else {
      const dfv = (dpx / M.pw) * (v.f1 - v.f0);
      setView(v.f0 + dfv, v.f1 + dfv);
    }
  } else {
    const z = Math.exp(e.deltaY * 0.0016);
    if (v.axis === "log") {
      const a = Math.log(Math.max(v.f0, 1)),
        b = Math.log(v.f1),
        c = Math.log(fc);
      setView(Math.exp(c + (a - c) * z), Math.exp(c + (b - c) * z));
    } else setView(fc + (v.f0 - fc) * z, fc + (v.f1 - fc) * z);
  }
  function setView(a, b) {
    const minSpan = Math.max(4 * ST.disp.df, 1e-3);
    if (v.axis === "log") {
      a = Math.max(1, a);
      b = Math.min(nyq, b);
      if (b / a < 1.01) return;
    } else {
      if (b - a < minSpan) {
        const c = (a + b) / 2;
        a = c - minSpan / 2;
        b = c + minSpan / 2;
      }
      if (a < 0) {
        b -= a;
        a = 0;
      }
      if (b > nyq) {
        a -= b - nyq;
        b = nyq;
      }
      a = Math.max(0, a);
    }
    v.f0 = a;
    v.f1 = b;
    drawSpec();
  }
}
function drawOverlay() {
  if (!ST.s) return;
  ST.domain === "fft" ? drawSpecOverlay() : drawTFOverlay();
}
function drawEditor() {
  if (!ST.s) return;
  ST.domain === "fft" ? drawSpec() : drawTF();
}

/* waveform interaction: click = jump, drag = mark loop region */
let wdrag = null;
function wPos(e) {
  const r = $("#wvo").getBoundingClientRect();
  return { x: e.clientX - r.left, W: r.width };
}
$("#wvo").addEventListener("pointerdown", (e) => {
  if (!ST.s) return;
  const p = wPos(e),
    M = wMap(p.W);
  $("#wvo").setPointerCapture(e.pointerId);
  wdrag = {
    x0: p.x,
    t0: Math.max(0, Math.min(duration(), M.xt(p.x))),
    moved: false,
  };
});
$("#wvo").addEventListener("pointermove", (e) => {
  if (!ST.s) return;
  const p = wPos(e),
    M = wMap(p.W);
  ST.hover = { where: "wave", x: p.x };
  if (wdrag && Math.abs(p.x - wdrag.x0) > 3) {
    wdrag.moved = true;
    const t = Math.max(0, Math.min(duration(), M.xt(p.x)));
    ST.region = { t0: Math.min(t, wdrag.t0), t1: Math.max(t, wdrag.t0) };
    updateTransport();
  }
  drawWaveOverlay();
});
$("#wvo").addEventListener("pointerup", () => {
  if (!wdrag) return;
  if (!wdrag.moved) seek(wdrag.t0);
  else {
    status(
      "Loop region marked: " +
        ST.region.t0.toFixed(2) +
        "–" +
        ST.region.t1.toFixed(2) +
        " s. Turn on Loop to repeat it. Double-click to clear.",
    );
    if (AU.playing && loopRegion()) play(ST.region.t0);
  }
  wdrag = null;
});
$("#wvo").addEventListener("pointerleave", () => {
  if (ST.hover && ST.hover.where === "wave") {
    ST.hover = null;
    drawWaveOverlay();
  }
});
$("#wvo").addEventListener("dblclick", () => {
  ST.region = null;
  updateTransport();
  drawWaveOverlay();
});
$("#wvo").addEventListener(
  "wheel",
  (e) => {
    if (!ST.s) return;
    e.preventDefault();
    const p = wPos(e),
      M = wMap(p.W),
      tc = M.xt(p.x),
      T = duration(),
      z = Math.exp(e.deltaY * 0.0016);
    let a = tc + (ST.tw.t0 - tc) * z,
      b = tc + (ST.tw.t1 - tc) * z;
    const min = 32 / ST.s.fs;
    if (b - a < min) return;
    if (a < 0) {
      b -= a;
      a = 0;
    }
    if (b > T) {
      a -= b - T;
      b = T;
    }
    ST.tw = { t0: Math.max(0, a), t1: Math.min(T, b) };
    drawWave();
  },
  { passive: false },
);
/* progress bar */
(function () {
  const el = $("#prog");
  let on = false;
  const at = (e) => {
    const r = el.getBoundingClientRect();
    return (
      Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration()
    );
  };
  el.addEventListener("pointerdown", (e) => {
    if (!ST.s) return;
    on = true;
    el.setPointerCapture(e.pointerId);
    AU.pos = at(e);
    if (!AU.playing) {
      updateTransport();
      drawWaveOverlay();
    }
  });
  el.addEventListener("pointermove", (e) => {
    if (on && !AU.playing) {
      AU.pos = at(e);
      updateTransport();
      drawWaveOverlay();
    }
  });
  el.addEventListener("pointerup", (e) => {
    if (!on) return;
    on = false;
    seek(at(e));
  });
  el.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") seek(position() + 1);
    if (e.key === "ArrowLeft") seek(position() - 1);
  });
})();

/* ======================================================================
     EDIT OPERATIONS
     ====================================================================== */
function curOps() {
  return ST.domain === "fft" ? ST.s.fftOps : ST.s.stftOps;
}
function curRedo() {
  return ST.domain === "fft" ? ST.fftRedo : ST.stftRedo;
}
async function applyOp(kind) {
  const s = ST.s;
  if (!s) return;
  if (!ST.selMade[ST.domain]) {
    toast(
      ST.domain === "fft"
        ? "Drag across the spectrum to select frequencies first."
        : "Drag a box on the spectrogram first.",
    );
    return;
  }
  let g =
    kind === "remove"
      ? 0
      : kind === "attenuate"
        ? +$("#gAtt").value
        : +$("#gAmp").value;
  if (kind === "attenuate" && !(g >= 0 && g < 1)) {
    toast("Attenuation factor must be in [0, 1).", true);
    return;
  }
  if (kind === "amplify" && !(g > 1 && g <= 100)) {
    toast("Amplification factor must be in (1, 100].", true);
    return;
  }
  const smooth = ST.shape === "smooth",
    wF = Math.max(0, +$("#wF").value || 0),
    wT = Math.max(0, +$("#wT").value || 0);
  let op;
  if (ST.domain === "fft") {
    const { f1, f2 } = ST.selF;
    if (!(f2 >= f1)) {
      toast("The end frequency must be above the start frequency.", true);
      return;
    }
    const b = D.binsInRange(f1, f2, s.fs, s.nfft);
    if (!b.count && !(smooth && wF > 0)) {
      toast(
        "The selection is narrower than one FFT bin. Drag a wider range.",
        true,
      );
      return;
    }
    op = { kind, gain: g, f1, f2, shape: ST.shape, width: smooth ? wF : 0 };
  } else {
    if (!(s.stft && s.stft.ok)) {
      toast(
        "The STFT settings are invalid. Fix them under Advanced settings.",
        true,
      );
      return;
    }
    const r = ST.selTF;
    if (!(r.t2 > r.t1 && r.f2 >= r.f1)) {
      toast("Drag a box on the spectrogram first.", true);
      return;
    }
    const reg = D.tfRegion(
      { t1: r.t1, t2: r.t2, f1: r.f1, f2: r.f2 },
      s.stft.P,
    );
    if ((!reg.frames || !reg.bins) && !smooth) {
      toast("The box is too small: it covers no STFT frame or bin.", true);
      return;
    }
    op = {
      kind,
      gain: g,
      t1: r.t1,
      t2: r.t2,
      f1: r.f1,
      f2: r.f2,
      shape: ST.shape,
      width: smooth ? wF : 0,
      widthT: smooth ? wT : 0,
    };
  }
  const before = Float64Array.from(C.output(s));
  curOps().push(op);
  await busy(
    ST.domain === "fft" ? "Editing spectrum" : "Editing spectrogram",
    recompute,
  );
  if (maxDiff(C.output(s), before) <= NO_CHANGE) {
    // e.g. a silent range: keep nothing, unlock nothing
    curOps().pop();
    await busy("Restoring", recompute);
    renderAll();
    toast(
      "No change: the selected range holds (almost) no signal, so the audio stays the same.",
    );
    return;
  }
  curRedo().length = 0;
  renderAll(true);
  addGhost(
    ST.domain === "fft"
      ? { type: "fft", f1: op.f1 - op.width, f2: op.f2 + op.width }
      : { type: "tf", t1: op.t1, t2: op.t2, f1: op.f1, f2: op.f2 },
  );
  setAB("B");
  renderBanner();
  if (ST.tab === "editor") {
    status("Edit applied. Listen to the result.");
    toast("Edit applied. Listen to the result.");
    const b = $("#ab .pbtn[data-ab=B]");
    b.classList.remove("pulse");
    void b.offsetWidth;
    b.classList.add("pulse");
    setTimeout(() => b.classList.remove("pulse"), 1600);
  } else
    status(
      opLabel(op) +
        " applied. The player is now set to Edited: " +
        (AU.playing
          ? "you are hearing the edited audio."
          : "press Play Edited to hear it."),
    );
}
async function undo() {
  const ops = curOps();
  if (!ST.s || !ops.length) return;
  const op = ops.pop();
  curRedo().push(op);
  await busy("Undo", recompute);
  renderAll(true);
  addGhost(
    ST.domain === "fft"
      ? {
          type: "fft",
          f1: op.f1 - op.width,
          f2: op.f2 + op.width,
          restore: true,
        }
      : { type: "tf", t1: op.t1, t2: op.t2, f1: op.f1, f2: op.f2 },
  );
  status(
    ST.hasEdit
      ? "Undone: " + opLabel(op)
      : "All edits undone. Apply an edit to hear a new result.",
  );
}
async function redo() {
  const r = curRedo();
  if (!ST.s || !r.length) return;
  const op = r.pop();
  curOps().push(op);
  await busy("Redo", recompute);
  renderAll(true);
  addGhost(
    ST.domain === "fft"
      ? { type: "fft", f1: op.f1 - op.width, f2: op.f2 + op.width }
      : { type: "tf", t1: op.t1, t2: op.t2, f1: op.f1, f2: op.f2 },
  );
  status("Redone: " + opLabel(op));
}
async function resetEdits() {
  if (!ST.s) return;
  ST.s.fftOps = [];
  ST.s.stftOps = [];
  ST.fftRedo = [];
  ST.stftRedo = [];
  await busy("Reset", () => {
    C.applyFFT(ST.s);
    if (ST.s.stft && ST.s.stft.ok) C.applySTFT(ST.s);
    refreshDisplayCache();
    audioChanged();
  });
  renderAll();
  scanFlash();
  status(
    ST.tab === "editor"
      ? "All edits cleared. Apply an edit to hear a new result."
      : "All edits cleared. Edited = Original.",
  );
}
function opLabel(op) {
  const db = 20 * Math.log10(op.gain),
    name =
      op.kind === "remove"
        ? "Remove"
        : "Gain " +
          (db > 0 ? "+" : "−") +
          Math.abs(db).toFixed(Math.abs(db - Math.round(db)) < 0.05 ? 0 : 2) +
          " dB";
  const f = `${hz(op.f1)}–${hz(op.f2)} Hz`;
  const t = op.t1 != null ? `, ${op.t1.toFixed(2)}–${op.t2.toFixed(2)} s` : "";
  const sh =
    op.shape === "smooth"
      ? ` (smooth ${op.width} Hz${op.t1 != null ? " / " + op.widthT + " s" : ""})`
      : "";
  return `${name} ${f}${t}${sh}`;
}

/* ======================================================================
     EXPERIMENTS — plain-language wrappers around SIG.EXPERIMENTS
     ====================================================================== */
const TEST_UI = {
  T1: { name: "Two tones · 400 + 1000 Hz", sub: "1 s, 16 kHz" },
  T2: { name: "Five tones · 200 – 3500 Hz", sub: "1 s, 16 kHz" },
  T3: { name: "Tone with a short beep", sub: "6 s · beep at 2–4 s" },
  T4: { name: "Off-bin tone · 1000.5 Hz", sub: "1 s · between two FFT bins" },
};
const EXP_UI = {
  E1: {
    title: "Remove a Frequency",
    short: "Remove the 1000 Hz component while preserving the 400 Hz tone.",
    signal: "Two tones, 400 Hz and 1000 Hz, 1 s",
    listen: "The higher tone disappears; the low 400 Hz tone stays the same.",
  },
  E2: {
    title: "Change Frequency Gain",
    short:
      "Make the 1000 Hz tone 6 dB quieter and the 2000 Hz tone 6 dB louder. The other three tones must not change.",
    signal: "Five tones: 200, 500, 1000, 2000, 3500 Hz, 1 s",
    listen: "The timbre changes: one tone becomes quieter, another louder.",
  },
  E3: {
    title: "Remove Local Interference",
    short:
      "A 1000 Hz beep sounds only from 2 s to 4 s. Remove it there, without touching the wanted 1000 Hz note at 0.5–1.5 s.",
    signal: "400 Hz tone, wanted note at 0.5–1.5 s, beep at 2–4 s, 6 s",
    listen:
      "The beep at 2–4 s is gone; the short note near the start is still there.",
  },
  E4: {
    title: "Explore Spectral Leakage",
    short:
      "A 1000.5 Hz tone lies between two FFT bins. Removing the two nearest bins cannot remove it completely.",
    signal: "One tone at 1000.5 Hz, 1 s",
    listen: "Mainly a numerical result: about 19 % of the energy remains.",
  },
};
const opKey = (o) =>
  JSON.stringify([
    o.gain,
    o.f1,
    o.f2,
    o.shape,
    o.width || 0,
    o.t1,
    o.t2,
    o.widthT || 0,
  ]);
function expProgress(id) {
  const e = SG.EXPERIMENTS[id],
    s = ST.s;
  if (!s || s.meta.expId !== id) return { done: 0, off: true };
  const ops = e.domain === "fft" ? s.fftOps : s.stftOps;
  let n = 0;
  while (
    n < ops.length &&
    n < e.ops.length &&
    opKey(ops[n]) === opKey(e.ops[n])
  )
    n++;
  return {
    done: n,
    extra: ops.length > n,
    total: e.ops.length,
    wrongDomain: ST.domain !== e.domain,
  };
}

function selectStep(id, i, quiet) {
  const e = SG.EXPERIMENTS[id],
    o = e.ops[i];
  if (!o) return;
  if (ST.domain !== e.domain) setDomain(e.domain);
  if (o.t1 != null) ST.selTF = { t1: o.t1, t2: o.t2, f1: o.f1, f2: o.f2 };
  else ST.selF = { f1: o.f1, f2: o.f2 };
  if (o.kind === "attenuate") setGain("att", o.gain);
  if (o.kind === "amplify") setGain("amp", o.gain);
  ST.shape = o.shape;
  syncShape();
  if (!quiet) {
    syncSelInputs();
    drawOverlay();
    drawWaveOverlay();
    renderBanner();
  }
}
async function runPreset(id) {
  const e = SG.EXPERIMENTS[id],
    s = ST.s;
  if (!s || s.meta.expId !== id) {
    await loadExperiment(id);
  }
  if (ST.domain !== e.domain) await setDomain(e.domain);
  const ops = e.ops.map((o) => Object.assign({}, o));
  if (e.domain === "fft") {
    ST.s.fftOps = ops;
    ST.fftRedo = [];
  } else {
    ST.s.stftOps = ops;
    ST.stftRedo = [];
  }
  selectStep(id, e.ops.length - 1, true);
  await busy("Applying preset", recompute);
  renderAll(true);
  const o = e.ops[e.ops.length - 1];
  addGhost(
    e.domain === "fft"
      ? { type: "fft", f1: o.f1, f2: o.f2 }
      : { type: "tf", t1: o.t1, t2: o.t2, f1: o.f1, f2: o.f2 },
  );
  setAB("B");
  status(
    "Preset edit applied. The player is now set to Edited. " +
      EXP_UI[id].listen,
  );
}

function renderBanner() {
  if (ST.tab === "demo") renderDemoUI();
  else if (ST.tab === "exp") renderExpPanel();
}
/* Default demo: listen, remove the 1500 Hz tone with the FFT editor, listen again. */
function demoRemoved() {
  const s = ST.s,
    r = SG.SAMPLE.remove;
  return (
    ST.domain === "fft" &&
    s.fftOps.some(
      (o) => o.gain === 0 && o.f1 <= r[0] + 1e-9 && o.f2 >= r[1] - 1e-9,
    )
  );
}
async function demoRemove() {
  if (demoRemoved()) {
    status("The 1500 Hz tone is already removed. Press Play Edited.");
    return;
  }
  if (ST.domain !== "fft") await setDomain("fft", true);
  const r = SG.SAMPLE.remove;
  ST.selF = { f1: r[0], f2: r[1] };
  ST.shape = "hard";
  syncShape();
  syncSelInputs();
  await applyOp("remove");
}
function demoNumbers() {
  const s = ST.s,
    ref = ST.demoRef;
  if (!ref || ref.length !== s.N) return null;
  const y = C.output(s),
    x = s.x;
  let e0 = 0,
    e1 = 0,
    ec = 0;
  for (let i = 0; i < s.N; i++) {
    e0 += (x[i] - ref[i]) ** 2;
    e1 += (y[i] - ref[i]) ** 2;
    ec += ref[i] ** 2;
  }
  return {
    red: e1 > 0 ? 10 * Math.log10(e0 / e1) : Infinity,
    mel: 100 * Math.sqrt(e1 / ec),
  };
}
function renderDemoUI() {
  if (!ST.s) return;
  const done = demoRemoved();
  $("#dRemove").innerHTML = done
    ? "<b>Undo Removal</b>"
    : "<b>Remove Interference</b>";
  $("#dRemove").classList.toggle("done", done);
  $("#dB").disabled = !done;
  const r = done ? demoNumbers() : null;
  $("#demoRes").classList.toggle("off", !r);
  $("#dRed").textContent = r
    ? Number.isFinite(r.red)
      ? r.red.toFixed(1) + " dB"
      : "∞"
    : "—";
  $("#dMel").textContent = r ? r.mel.toFixed(2) + " %" : "—";
  showNP();
}
/* Experiments page: one experiment, its edit steps and its key numbers */
const EXP_KEYS = {
  E1: [
    ["1000 Hz amplitude after", (q) => q.startsWith("Amplitude 1000 Hz after")],
    ["400 Hz amplitude after", (q) => q.startsWith("Amplitude 400 Hz after")],
    ["Energy kept", (q) => q.startsWith("Energy retention")],
  ],
  E2: [
    ["Gain at 1000 Hz (dB)", (q) => q.startsWith("Gain at 1000")],
    ["Gain at 2000 Hz (dB)", (q) => q.startsWith("Gain at 2000")],
    ["200 Hz amplitude after", (q) => q.startsWith("Amplitude 200 Hz after")],
    ["3500 Hz amplitude after", (q) => q.startsWith("Amplitude 3500 Hz after")],
    ["RMSE to target", (q) => q === "RMSE(y, target)"],
  ],
  E3: [
    [
      "Beep at 3 s, after",
      (q) => q.startsWith("Interference") && q.includes("after"),
    ],
    ["Wanted note at 1 s, after", (q) => q.startsWith("Wanted note")],
    ["RMSE 0–1.9 s (untouched)", (q) => q.startsWith("RMSE(y, target) 0–1.9")],
    ["RMSE 1.9–2.1 s (edge)", (q) => q.startsWith("RMSE(y, target) 1.9–2.1")],
  ],
  E4: [
    ["Bin 1000 amplitude", (q) => q.startsWith("Amplitude bin 1000")],
    ["Peak reads low by (dB)", (q) => q.startsWith("Peak amplitude vs")],
    [
      "Energy left, 2 bins removed",
      (q) => q.startsWith("Energy left after zeroing bins"),
    ],
    [
      "Energy left, 200 bins removed",
      (q) => q.startsWith("Energy left after zeroing 200"),
    ],
  ],
};
function opText(o) {
  const db = o.gain > 0 ? 20 * Math.log10(o.gain) : 0;
  const v =
    o.kind === "remove"
      ? "Remove"
      : "Gain " + (db > 0 ? "+" : "−") + Math.abs(db).toFixed(0) + " dB";
  return (
    v +
    " · " +
    hz(o.f1) +
    "–" +
    hz(o.f2) +
    " Hz" +
    (o.t1 != null ? ", " + o.t1 + "–" + o.t2 + " s" : "")
  );
}
function renderExpSel() {
  $("#exSel").innerHTML = Object.keys(EXP_UI)
    .map(
      (id, i) =>
        `<button data-e="${id}" class="${ST.exp === id ? "on" : ""}"><i>${i + 1}</i>${esc(EXP_UI[id].title)}</button>`,
    )
    .join("");
  $$("#exSel button").forEach(
    (b) =>
      (b.onclick = () => {
        if (b.dataset.e !== ST.exp || (ST.s && ST.s.meta.expId !== b.dataset.e))
          loadExperiment(b.dataset.e);
      }),
  );
}
function renderExpPanel() {
  renderExpSel();
  const el = $("#expPanel"),
    id = ST.exp,
    s = ST.s;
  if (!id || !s || s.meta.expId !== id) {
    el.innerHTML = "";
    return;
  }
  const e = SG.EXPERIMENTS[id],
    u = EXP_UI[id],
    pr = expProgress(id),
    act = C.activeExperiment(s);
  const ex = act ? checks() : null;
  const btns = e.ops
    .map((o, i) => {
      const done = i < pr.done,
        next = i === pr.done && !pr.extra && !pr.wrongDomain;
      return `<button class="xop${done ? " done" : ""}${next ? " next" : ""}" data-i="${i}"${next ? "" : " disabled"}>${done ? "✓ " : ""}${esc(opText(o))}</button>`;
    })
    .join("");
  let rows = "";
  for (const [lab, f] of EXP_KEYS[id]) {
    const r = ex && ex.rows.find((r) => f(r.q));
    rows += `<tr><td>${esc(lab)}</td><td>${r ? fe(r.theory, 5) : "·"}</td><td>${r ? fe(r.measured, 5) : "—"}</td><td>${r ? fe(r.err, 2) : "—"}</td></tr>`;
  }
  el.innerHTML = `<div class="xk">Experiment ${id.slice(1)}</div><h2>${esc(u.title)}</h2><p class="xp">${esc(u.short)}</p>
      <p class="xsig">${esc(u.signal)}</p>
      <div class="xops">${btns}</div>
      ${pr.extra || pr.wrongDomain ? '<p class="xwarn">Your edits differ from this experiment, so its expected values do not apply.</p>' : ""}
      <button class="btn sm" id="xReset"${s.fftOps.length || s.stftOps.length ? "" : " disabled"}>Reset</button>
      <table class="xres"><thead><tr><th></th><th>Theory</th><th>Measured</th><th>Error</th></tr></thead><tbody>${rows}</tbody></table>
      ${act ? "" : '<p class="xnote">Values appear after the edit.</p>'}`;
  $$("#expPanel .xop").forEach(
    (b) =>
      (b.onclick = async () => {
        const i = +b.dataset.i;
        selectStep(id, i, true);
        await applyOp(e.ops[i].kind);
      }),
  );
  $("#xReset").onclick = async () => {
    await resetEdits();
    selectStep(id, 0);
  };
}

/* ======================================================================
     PANEL / HEADER RENDERING
     ====================================================================== */
function drawAllCanvases() {
  drawEditor();
  drawWave();
}
/* ---- button states: what the user can do now (Editor guidance) ---- */
const NO_CHANGE = 1e-7; // max |difference| below this counts as "no edit"
function maxDiff(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > m) m = d;
  }
  return m;
}
function effectiveEdit() {
  const s = ST.s;
  return (
    !!s &&
    s.fftOps.length + s.stftOps.length > 0 &&
    maxDiff(C.output(s), s.x) > NO_CHANGE
  );
}
function updateEditorState() {
  const s = ST.s,
    sel = !!s && ST.selMade[ST.domain],
    edited = effectiveEdit();
  ST.hasEdit = edited;
  document.body.classList.toggle("noaudio", !s);
  $$("#ab .pbtn").forEach(
    (b) => (b.disabled = !s || (b.dataset.ab === "B" && !edited)),
  );
  if (s && !edited && AU.which === "B" && ST.tab !== "demo") setAB("A");
  $("#loop").disabled = !s;
  $("#setBtn").disabled = !s;
  $$("#domainSeg button").forEach((b) => (b.disabled = !s));
  $("#dlWav").disabled = !edited;
  $("#setDrawer [data-x=wavf]").disabled = !edited;
  $("#setDrawer [data-x=orig]").disabled = !s;
  $("#opRemove").disabled = !sel;
  $("#opGain").disabled = !sel;
  $("#gainSel").disabled = !sel;
  ["f1", "f2", "t1", "t2"].forEach((id) => ($("#" + id).disabled = !s));
  $("#zoomSel").disabled = !sel || ST.domain !== "fft";
  $("#zoomFull").disabled = !s;
  $("#tZoom").disabled = !s;
  $("#tFull").disabled = !s;
  if (!s) {
    $("#undo").disabled = true;
    $("#reset").disabled = true;
  }
  $("#loadBtn").classList.toggle("primary", !s);
  $("#editTip").hidden = !(sel && !edited);
  const step = !s ? 1 : !sel ? 2 : !edited ? 3 : 4;
  $$(".stp").forEach((e) => {
    const n = +e.dataset.step;
    e.classList.toggle("cur", n === step);
    e.classList.toggle("done", n < step);
  });
}
function selectionDone() {
  updateEditorState();
  if (ST.tab !== "editor" || RM) return;
  const p = $("#panel");
  p.classList.remove("flash");
  void p.offsetWidth;
  p.classList.add("flash");
  setTimeout(() => p.classList.remove("flash"), 1300);
}
function editorEmpty() {
  ST.s = null;
  ST.full = null;
  ST.seg = null;
  ST.exp = null;
  ST.region = null;
  ST.fftRedo = [];
  ST.stftRedo = [];
  ST.selMade = { fft: false, stft: false };
  AU.pos = 0;
  AU.dirty = true;
  AU.which = null;
  setAB("A");
  $("#srcName").textContent = "No audio loaded";
  $("#srcMeta").textContent = "";
  $("#hist").textContent = "";
  $("#selBig").textContent = "No range selected";
  $("#selBig").className = "none";
  $("#selSub").textContent = "Load audio first.";
  ["f1", "f2", "t1", "t2"].forEach((id) => ($("#" + id).value = ""));
  ["#cv", "#ov", "#wv", "#wvo"].forEach((id) => {
    const r = fitCanvas($(id));
    r.ctx.clearRect(0, 0, r.W, r.H);
  });
  $("#waveScale").textContent = "";
  $("#readout").textContent = "";
  updateTransport();
  updateEditorState();
  status("");
}
function renderAll(fromEdit) {
  if (!ST.s) {
    updateEditorState();
    return;
  }
  ST.hasEdit = effectiveEdit();
  renderSource();
  renderPanel(fromEdit);
  renderBanner();
  drawEditor();
  drawWave();
  updateTransport();
  updateEditorState();
  if (ST.drawer === "verify") renderVerify();
}
function renderSource() {
  const s = ST.s,
    m = s.meta;
  $("#srcName").textContent = m.name;
  $("#srcName").title = m.note || m.decoder || m.name;
  const ch =
    m.kind === "file"
      ? m.channels > 1
        ? `${m.channels} ch → mono`
        : "mono"
      : "mono";
  let meta = `${(s.N / s.fs).toFixed(2)} s · ${s.fs.toLocaleString("en-US")} Hz · ${ch}`;
  if (ST.full) {
    const tot = ST.full.channels[0].length / ST.full.fs;
    if (tot > ST.seg.len + 1e-6)
      meta += ` · <em>${ST.seg.start.toFixed(1)}–${(ST.seg.start + ST.seg.len).toFixed(1)} s of ${mmss(tot)}</em>`;
  }
  $("#srcMeta").innerHTML = meta;
  $("#srcMeta").title = m.decoder || "";
  $("#segBlk").hidden = !ST.full;
  if (ST.full) {
    const F = ST.full;
    $("#segMono").innerHTML =
      F.channels.length > 1
        ? '<option value="mean">average of channels</option><option value="c0">left only</option><option value="c1">right only</option>'
        : '<option value="c0">single channel</option>';
    $("#segMono").value = ST.seg.mono;
    $("#segStart").value = ST.seg.start.toFixed(2);
    $("#segLen").value = ST.seg.len.toFixed(2);
    $("#segNote").textContent =
      `File: ${(F.channels[0].length / F.fs).toFixed(2)} s, ${F.channels.length} channel(s), read by ${F.decoder}. Longest editable segment: ${(MAX_SAMPLES / F.fs).toFixed(1)} s.`;
  }
}
function syncSelInputs() {
  const s = ST.s;
  if (!s) return;
  const isF = ST.domain === "fft",
    sel = isF ? ST.selF : ST.selTF,
    act = document.activeElement;
  if (!ST.selMade[ST.domain]) {
    ["f1", "f2", "t1", "t2"].forEach((id) => {
      if ($("#" + id) !== act) $("#" + id).value = "";
    });
    $("#selBig").textContent = "No range selected";
    $("#selBig").className = "none";
    $("#selSub").textContent = isF
      ? "Drag across the spectrum to choose frequencies."
      : "Drag a box on the spectrogram.";
    $("#binInfo").innerHTML = "";
    return;
  }
  $("#selBig").className = "";
  const set = (id, v, d) => {
    const e = $("#" + id);
    if (e !== act) e.value = +v.toFixed(d);
  };
  set("f1", sel.f1, 4);
  set("f2", sel.f2, 4);
  if (!isF) {
    set("t1", ST.selTF.t1, 3);
    set("t2", ST.selTF.t2, 3);
  }
  $("#selBig").textContent =
    Math.abs(sel.f2 - sel.f1) < 1e-9
      ? hz(sel.f1) + " Hz"
      : `${hz(sel.f1)} – ${hz(sel.f2)} Hz`;
  let sub, h;
  if (isF) {
    const b = D.binsInRange(sel.f1, sel.f2, s.fs, s.nfft),
      df = s.fs / s.nfft;
    sub = `${hz(sel.f2 - sel.f1)} Hz wide · ${b.count} FFT bin${b.count === 1 ? "" : "s"}`;
    h = b.count
      ? `Bins <b>k = ${b.k1} … ${b.k2}</b> (${b.count}), ${fHz(b.k1 * df, df)} – ${fHz(b.k2 * df, df)}. The mirror bins N<sub>fft</sub> − k get the same gain, so the output stays real.`
      : "<b>No FFT bin</b> lies inside this range.";
    if (b.k1 === 0 && b.count) h += " Includes DC (k = 0).";
    if (s.nfft % 2 === 0 && b.k2 === s.nfft / 2 && b.count)
      h += " Includes Nyquist (k = N/2).";
  } else if (s.stft && s.stft.ok) {
    const r = D.tfRegion(sel, s.stft.P),
      df = s.fs / s.stft.P.nfft;
    sub = `from ${ST.selTF.t1.toFixed(2)} s to ${ST.selTF.t2.toFixed(2)} s`;
    h =
      r.frames && r.bins
        ? `Frames <b>m = ${r.m1} … ${r.m2}</b> (${r.frames}, centres in range) · bins <b>k = ${r.k1} … ${r.k2}</b> (${r.bins}, ${fHz(r.k1 * df, df)} – ${fHz(r.k2 * df, df)})`
        : "<b>The box covers no frame centre or no bin.</b>";
  } else {
    sub = "";
    h = "";
  }
  $("#selSub").textContent = sub;
  $("#binInfo").innerHTML = h;
}
function syncShape() {
  $$("#shapeSeg button").forEach((b) =>
    b.classList.toggle("on", b.dataset.shape === ST.shape),
  );
  $("#smoothF").hidden = ST.shape !== "smooth";
  $("#wTwrap").hidden = ST.domain !== "stft";
  $("#shapeNote").textContent =
    ST.shape === "hard"
      ? "Hard: the gain jumps at the edges of the range. Very selective, but the edit can ring in time."
      : "Smooth: the gain changes along a raised-cosine ramp of the given width outside each edge. Less ringing, but neighbouring frequencies inside the ramp are partly changed too.";
}
function renderPanel(fromEdit) {
  const s = ST.s,
    isF = ST.domain === "fft";
  $("#selT").hidden = isF;
  $("#specCtl").hidden = !isF;
  $("#tfCtl").hidden = isF;
  $("#wTwrap").hidden = isF;
  $("#snapLab").textContent = isF
    ? "Snap edges to FFT bins"
    : "Snap frequencies to STFT bins";
  $("#hint").innerHTML = isF
    ? "<b>Drag</b> to select a frequency range."
    : "<b>Drag a box</b> to select a time–frequency region.";
  syncSelInputs();
  const ops = curOps();
  $("#undo").disabled = !ops.length;
  $("#reset").disabled = !(s.fftOps.length || s.stftOps.length);
  $("#hist").textContent = ops.length
    ? ops.map(opLabel).join(" · ")
    : "No edits yet.";
  const pad = s.nfft - s.N;
  $("#fftNote").innerHTML =
    `N = ${s.N}, N<sub>fft</sub> = ${s.nfft}${pad ? `: ${pad} zeros appended. Bins are ${fe(s.fs / s.nfft, 6)} Hz apart, but the true resolution is still 1/T = ${fe(s.fs / s.N, 6)} Hz (zero padding only interpolates). The output keeps the first N samples of the IFFT.` : ": no padding, bin spacing = resolution = " + fe(s.fs / s.N, 6) + " Hz."} ${D.isPow2(s.nfft) ? "Radix-2 FFT." : "Bluestein FFT (exact DFT for any length)."}`;
  updateGainNote();
  showStftState();
}
function syncStftInputs() {
  const c = ST.stftCfg;
  $("#sWin").value = c.win;
  $("#sL").value = c.L;
  $("#sH").value = c.H;
  $("#sN").value = c.nfft;
  overlapNote();
}
function overlapNote() {
  const L = +$("#sL").value,
    H = +$("#sH").value;
  $("#sOverlap").textContent =
    H > 0 ? `overlap ${((1 - H / L) * 100).toFixed(1)} %` : "";
}
function showStftState() {
  const s = ST.s,
    err = $("#stftErr");
  if (!s || !s.stft) {
    err.hidden = true;
    $("#stftState").textContent = "";
    $("#stftNote").textContent = "Computed when you open the Spectrogram tab.";
    return;
  }
  const st = s.stft;
  if (!st.ok) {
    err.hidden = ST.domain !== "stft";
    err.innerHTML =
      "<b>These STFT settings cannot reconstruct the signal, so spectrogram editing is off.</b>" +
      st.P.errors.map(esc).join("<br>") +
      "<br>Change them under Advanced settings → STFT.";
    $("#stftState").textContent = "· invalid";
    $("#stftNote").textContent = "";
    return;
  }
  err.hidden = true;
  const P = st.P;
  $("#stftState").textContent = P.cola ? "· COLA" : "· WOLA";
  $("#stftNote").innerHTML =
    `${P.M} frames, front padding P<sub>f</sub> = L − H = ${P.Pf}, bin spacing ${fe(s.fs / P.nfft, 5)} Hz, frame length ${((P.L / s.fs) * 1000).toFixed(1)} ms. Σw² ranges ${fe(P.dmin, 4)} – ${fe(P.dmax, 4)} (${P.cola ? "constant" : "not constant; divided out sample by sample"}).`;
}

/* ======================================================================
     DRAWERS
     ====================================================================== */
function openDrawer(which) {
  if (ST.drawer === which) {
    closeDrawers();
    return;
  }
  ST.drawer = which;
  $("#setDrawer").classList.add("open");
  $("#scrim").hidden = false;
}
function closeDrawers() {
  ST.drawer = null;
  $("#setDrawer").classList.remove("open");
  $("#scrim").hidden = true;
}
function trow(cells, cls) {
  return (
    "<tr>" +
    cells
      .map((c, i) => `<td class="${(cls || [])[i] || ""}">${c}</td>`)
      .join("") +
    "</tr>"
  );
}
function renderVerify() {
  const s = ST.s,
    el = $("#verify");
  if (!s) return;
  const m = C.metrics(s),
    ex = checks(),
    isF = s.domain === "fft";
  const act = C.activeExperiment(s);
  const caseId = act
    ? "Experiment " + act.id.slice(1) + " · " + EXP_UI[act.id].title
    : s.meta.testId
      ? TEST_UI[s.meta.testId].name + " · own edit"
      : s.meta.name;
  let h = `<header><div><h2>Analysis</h2><div class="lab">${esc(caseId)}</div></div><div class="sp"></div><button class="btn sm" id="vJson">Export verification JSON</button><button class="btn sm" id="vClose">Close <kbd>Esc</kbd></button></header>
      <p class="intro">Numbers behind the current edit. (1) round-trip error = precision of the transforms; (2) the difference edited − original = the intended change; (3) error against a known ideal signal = only for the built-in test signals.</p>`;
  if (ex) {
    h += `<section><span class="lab"><i>00</i>Experiment ${ex.id.slice(1)} · expected vs measured</span><p>${esc(ex.text)} Expected values come from the signal parameters or closed-form DTFT expressions, never from the FFT result they are compared with.</p>
      <table class="t"><tr><th>Quantity</th><th class="n">Expected</th><th class="n">Measured</th><th class="n">|error|</th><th class="n">Tol.</th><th></th></tr>`;
    for (const r of ex.rows)
      h += trow(
        [
          esc(r.q) + (r.note ? `<small>${esc(r.note)}</small>` : ""),
          fe(r.theory, 8) + (r.unit ? " " + r.unit : ""),
          fe(r.measured, 8) + (r.unit ? " " + r.unit : ""),
          fe(r.err, 2),
          r.tol == null ? "—" : fe(r.tol, 0),
          r.ok === null
            ? '<span class="na">info</span>'
            : r.ok
              ? '<span class="ok">✓</span>'
              : '<span class="bad">✕</span>',
        ],
        ["", "n", "n", "n", "n", "n"],
      );
    h += "</table></section>";
  }
  h += `<section><span class="lab"><i>01</i>Transform</span><table class="t">
      ${trow(["Sampling frequency f<sub>s</sub>", s.fs + " Hz"], ["", "n"])}
      ${trow(["Signal length N (real samples)", s.N + " (" + (s.N / s.fs).toFixed(4) + " s)"], ["", "n"])}
      ${trow(["FFT length N<sub>fft</sub> / zero padding", s.nfft + " / " + (s.nfft - s.N)], ["", "n"])}
      ${trow(["Bin spacing Δf = f<sub>s</sub>/N<sub>fft</sub>", fe(m.binSpacing, 8) + " Hz"], ["", "n"])}
      ${trow(["Frequency resolution ≈ 1/T = f<sub>s</sub>/N", fe(m.resolution, 8) + " Hz"], ["", "n"])}
      ${trow(["Coherent gain of the analysis window", "1 (rectangular, whole clip)"], ["", "n"])}
      ${trow(["Edit mode", isF ? "Spectrum: FFT of the whole signal" : "Spectrogram: STFT (" + m.stft.win + ", L=" + m.stft.L + ", H=" + m.stft.H + ", N<sub>fft</sub>=" + m.stft.nfft + ", M=" + m.stft.M + " frames)"], ["", "n"])}
      </table></section>`;
  h += `<section><span class="lab"><i>02</i>Numerical reconstruction (no edit)</span><p>Round-trip error of the transforms alone: floating-point error, not an edit.</p><table class="t">
      ${trow(["FFT→IFFT: RMSE(IFFT(FFT(x)), x)", fe(m.identity.rmse, 3)], ["", "n"])}
      ${trow(["FFT→IFFT: max |IFFT(FFT(x)) − x|", fe(m.identity.maxAbs, 3)], ["", "n"])}
      ${trow(["Conjugate symmetry: max |X[k] − X*[N−k]|", fe(m.identity.conj, 3) + "<small>relative to max |X| = " + fe(maxAbsC(s.X), 4) + "</small>"], ["", "n"])}
      ${m.stftIdentity ? trow(["STFT→ISTFT: max |y − x| (no mask)", fe(m.stftIdentity.maxAbs, 3)], ["", "n"]) : ""}
      ${m.maxImag != null ? trow([`Max |imag| of the inverse transform after the edit`, fe(m.maxImag, 3) + "<small>≈ 0 shows the mask kept Y conjugate-symmetric</small>"], ["", "n"]) : ""}
      ${isF && s.nfft > s.N ? trow(["Energy in the discarded IFFT tail (samples N … N<sub>fft</sub>−1)", fe(m.tailEnergy, 3)], ["", "n"]) : ""}
      </table></section>`;
  const ops = isF ? s.fftOps : s.stftOps;
  h += `<section><span class="lab"><i>03</i>Edit (intended change)</span>`;
  if (!ops.length) h += "<p>No edit: edited = original.</p>";
  else {
    h += `<table class="t"><tr><th>#</th><th>Operation</th><th class="n">Gain</th><th class="n">Gain (dB)</th><th class="n">Region</th></tr>`;
    ops.forEach((o, i) => {
      let reg;
      if (isF) {
        const b = D.binsInRange(o.f1, o.f2, s.fs, s.nfft);
        reg = `k ${b.k1}–${b.k2} (${b.count})`;
      } else {
        const r = D.tfRegion(o, s.stft.P);
        reg = `m ${r.m1}–${r.m2} × k ${r.k1}–${r.k2}`;
      }
      h += trow(
        [
          i + 1,
          esc(opLabel(o)),
          "×" + fe(o.gain, 6),
          o.gain > 0 ? (20 * Math.log10(o.gain)).toFixed(4) : "−∞",
          reg,
        ],
        ["", "", "n", "n", "n"],
      );
    });
    h += "</table>";
    if (!isF && m.regions) {
      h += `<table class="t" style="margin-top:10px"><tr><th>Region</th><th class="n">Σ|S|² before</th><th class="n">Σ|G·S|² (masked)</th><th class="n">Σ|S|² of STFT(y)</th><th class="n">Change</th></tr>`;
      m.regions.forEach(
        (r, i) =>
          (h += trow(
            [
              "#" + (i + 1),
              fe(r.eBefore, 4),
              fe(r.eMasked, 4),
              fe(r.eAfter, 4),
              r.eBefore > 0
                ? r.eAfter > 0
                  ? (10 * Math.log10(r.eAfter / r.eBefore)).toFixed(2) + " dB"
                  : "−∞"
                : "—",
            ],
            ["", "n", "n", "n", "n"],
          )),
      );
      h +=
        '</table><p style="margin-top:8px">The masked STFT is generally not the STFT of any signal. After overlap-add, re-analysing y gives the energy that actually remains (third column).</p>';
    }
  }
  h += `<table class="t" style="margin-top:10px">
      ${trow(["RMS original / edited", fe(m.rmsBefore, 7) + " / " + fe(m.rmsAfter, 7)], ["", "n"])}
      ${trow(["Energy Σx² / Σy²", fe(m.energyBefore, 7) + " / " + fe(m.energyAfter, 7)], ["", "n"])}
      ${trow(["Energy retention E<sub>y</sub>/E<sub>x</sub>", fe(m.energyRatio, 8) + (m.energyRatio > 0 ? " (" + (10 * Math.log10(m.energyRatio)).toFixed(3) + " dB)" : "")], ["", "n"])}
      ${trow(["Edit difference RMS(y − x) / max |y − x|", fe(m.diffRms, 4) + " / " + fe(m.diffMax, 4) + "<small>size of the intended change, not an error</small>"], ["", "n"])}
      ${trow(["Peak |x| / peak |y|", fe(m.peakBefore, 5) + " / " + fe(m.peakAfter, 5)], ["", "n"])}
      </table></section>`;
  const ks = new Map();
  for (const p of m.peaksBefore.concat(m.peaksAfter)) ks.set(p.k, p.f);
  const A0 = isF ? s.fftRes.A0 : D.singleSidedAmp(s.X.re, s.X.im, s.N);
  let A1 = s.fftRes.A1;
  if (!isF) {
    const Y = D.fftReal(C.output(s), s.nfft);
    A1 = D.singleSidedAmp(Y.re, Y.im, s.N);
  }
  h += `<section><span class="lab"><i>04</i>Detected peaks (single-sided amplitude, rectangular window)</span><table class="t"><tr><th>Bin k</th><th class="n">f (Hz)</th><th class="n">|X| before</th><th class="n">|Y| after</th><th class="n">20·log10(after/before)</th></tr>`;
  [...ks.keys()]
    .sort((a, b) => a - b)
    .slice(0, 14)
    .forEach(
      (k) =>
        (h += trow(
          [
            k,
            fe(ks.get(k), 9),
            fe(A0[k], 8),
            fe(A1[k], 8),
            A0[k] > 0
              ? A1[k] > 0
                ? (20 * Math.log10(A1[k] / A0[k])).toFixed(4) + " dB"
                : "−∞"
              : "—",
          ],
          ["", "n", "n", "n", "n"],
        )),
    );
  h +=
    '</table><p style="margin-top:8px">Local maxima above −60 dB of the largest bin (up to 8 per spectrum). For tones between bins the peak bin underestimates the true amplitude (scalloping).</p></section>';
  h += `<section><span class="lab"><i>05</i>Error against a known target</span>`;
  if (m.target)
    h += `<p>${esc(m.target.label)}. Written from the signal model, independent of the FFT.</p><table class="t">${trow(["RMSE(y, target)", fe(m.target.rmse, 4)], ["", "n"])}${trow(["max |y − target|", fe(m.target.maxAbs, 4)], ["", "n"])}</table>
      ${m.target.kind === "model" && s.meta.testId === "T4" ? '<p style="margin-top:8px">For the off-bin tone the model predicts the mask gain at 1000.5 Hz, but the tone is not on a bin: its energy is spread over all bins, so the edit cannot reach the prediction. This is the leakage limit, not a bug.</p>' : ""}`;
  else
    h += `<p>${s.meta.kind === "file" || s.meta.kind === "sample" ? "Real or sample audio has no known clean target, so no target error, SNR improvement or accuracy is reported. Only the round-trip error (02) and the edit statistics (03) are meaningful." : "No closed-form target for this edit (gated tones or spectrogram editing outside an experiment). Load Experiment 3 for the localized-removal check."}</p>`;
  h += "</section>";
  if (s.meta.testId === "T4") h += leakSection();
  h += `<section><span class="lab"><i>06</i>Definitions</span><div class="defs">
      <p><b>DFT</b> <span class="mth">X[k] = Σ<sub>n=0</sub><sup>N−1</sup> x[n] e<sup>−j2πkn/N<sub>fft</sub></sup></span>, <b>IDFT</b> <span class="mth">y[n] = (1/N<sub>fft</sub>) Σ Y[k] e<sup>+j2πkn/N<sub>fft</sub></sup></span>, bin frequency <span class="mth">f[k] = k·f<sub>s</sub>/N<sub>fft</sub></span>.</p>
      <p><b>Mask</b> <span class="mth">Y[k] = M[k]·X[k]</span>, M real and <span class="mth">M[N<sub>fft</sub>−k] = M[k]</span>, so Y stays conjugate-symmetric and y is real. Each edit: <span class="mth">1 + (g−1)·w(f)</span>, w = 1 in the band, raised-cosine ramp (smooth) or 0 outside; edits multiply.</p>
      <p><b>Amplitude</b> <span class="mth">A[k] = c<sub>k</sub>|X[k]| / (N·CG)</span>, c = 1 at DC and Nyquist, 2 otherwise; N = real samples, CG = mean(window) (1 for rectangular). dB values are <span class="mth">20·log10(A)</span> re 1.0; energy ratios use <span class="mth">10·log10</span>. Exact zeros are −∞ dB and are never replaced by the display floor in tables.</p>
      <p><b>STFT</b> periodic window w of length L, hop H, front padding P<sub>f</sub> = L−H. <span class="mth">S[m,k] = FFT(w·x<sub>m</sub>)</span>; <span class="mth">y[n] = Σ<sub>m</sub> w[n−mH]·ifft(G·S)[n−mH] / Σ<sub>m</sub> w²[n−mH]</span>. Settings are rejected if Σw² reaches 0 (NOLA) or N<sub>fft</sub> &lt; L.</p>
      <p><b>Errors</b> RMSE(a,b) = √(1/N Σ(a−b)²), max-abs = max|a−b|.</p>
      <p><b>Playback</b> uses one common gain for Original and Edited (≤ 1, only when a peak exceeds 1); metrics and exports use the unscaled float64 data.</p></div></section>`;
  el.innerHTML = h;
  $("#vClose").onclick = closeDrawers;
  $("#vJson").onclick = exportJSON;
  if (s.meta.testId === "T4") drawLeak();
}
function maxAbsC(X) {
  let m = 0;
  for (let k = 0; k < X.re.length; k++)
    m = Math.max(m, Math.hypot(X.re[k], X.im[k]));
  return m;
}
let LEAK = null;
function leakSection() {
  LEAK = LEAK || C.leakageLab(16000);
  let h = `<section><span class="lab"><i>E4</i>Leakage lab — window, bin alignment, zero padding</span>
      <p>A sine at 1000.5 Hz (1 s, Δf = 1 Hz) lies half-way between two bins. Its energy spreads over every bin, so zeroing the nearest bins cannot remove it. A Hann window concentrates the leakage near the peak but widens the main lobe.</p>
      <div class="legend"><span style="--c:${COL.ink}">1000 Hz · rect</span><span style="--c:${COL.acc}">1000.5 Hz · rect</span><span style="--c:${COL.cool}">1000.5 Hz · Hann</span></div>
      <div class="lab2"><canvas id="leakA"></canvas></div>
      <table class="t"><tr><th>Case</th><th class="n">Peak bin</th><th class="n">Peak amp</th><th class="n">Loss (dB)</th><th class="n">Theory (dB)</th><th class="n">Energy in ±3 bins</th><th class="n">Level 10 bins away</th></tr>`;
  LEAK.table.forEach(
    (r) =>
      (h += trow(
        [
          r.label,
          r.peakF + " Hz",
          fe(r.peakA, 7),
          fe(r.lossDb, 4),
          fe(r.theoryDb, 4),
          (r.frac3 * 100).toFixed(3) + " %",
          fe(r.sideDb, 4) + " dB",
        ],
        ["", "n", "n", "n", "n", "n", "n"],
      )),
  );
  h += `</table><p style="margin-top:8px">Theory: rectangular |sinc(½)| = 2/π → −3.92 dB; Hann (2/π)/(3/4) → −1.42 dB (large-N limits, CG-normalised).</p>
      <p style="margin-top:14px">Two tones at 1000 and 1004 Hz. Zero padding makes the curve smoother but cannot separate them: resolution is set by the observation time T.</p>
      <div class="legend"><span style="--c:${COL.ink3}">T = 0.125 s, N<sub>fft</sub> = N</span><span style="--c:${COL.acc}">T = 0.125 s, zero-padded ×16</span><span style="--c:${COL.cool}">T = 1 s</span></div>
      <div class="lab2"><canvas id="leakB"></canvas></div>
      <table class="t"><tr><th>Case</th><th class="n">Bin spacing</th><th class="n">Resolution 1/T</th><th class="n">Main-lobe peaks 985–1020 Hz</th></tr>`;
  LEAK.resTable.forEach(
    (r) =>
      (h += trow(
        [
          r.label,
          fe(r.binSpacing, 4) + " Hz",
          fe(r.resolution, 4) + " Hz",
          r.peaks,
        ],
        ["", "n", "n", "n"],
      )),
  );
  return h + "</table></section>";
}
function drawLeak() {
  const L = LEAK;
  const plot = (id, series, fa, fb) => {
    const cv = $("#" + id);
    if (!cv) return;
    const { ctx, W, H } = fitCanvas(cv);
    const l = 46,
      r = 10,
      t = 8,
      b = 24,
      fx = (f) => l + ((f - fa) / (fb - fa)) * (W - l - r),
      top = 0,
      fl = -80,
      yv = (db) =>
        t +
        ((top - Math.max(fl, Math.min(top, db))) / (top - fl)) * (H - t - b);
    ctx.font = FONT(560, 10);
    ctx.fillStyle = COL.ink2;
    ctx.strokeStyle = COL.line;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let db = 0; db >= fl; db -= 20) {
      const y = Math.round(yv(db)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(l, y);
      ctx.lineTo(W - r, y);
      ctx.stroke();
      ctx.fillText(db + " dB", l - 5, y);
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const st = niceStep(fb - fa, 8);
    for (let f = Math.ceil(fa / st) * st; f <= fb; f += st)
      ctx.fillText(f, fx(f), H - b + 6);
    series.forEach(([sp, c, stem], i) => {
      const df = sp.df,
        ka = Math.ceil(fa / df),
        kb = Math.floor(fb / df);
      ctx.strokeStyle = c;
      ctx.fillStyle = c;
      ctx.lineWidth = 1.3;
      const db = (k) => (sp.A[k] > 0 ? 20 * Math.log10(sp.A[k]) : -999),
        off = stem ? (i - 1) * 2.5 : 0;
      if (stem)
        for (let k = ka; k <= kb; k++) {
          const x = fx(k * df) + off,
            y = yv(db(k));
          ctx.beginPath();
          ctx.moveTo(x, H - b);
          ctx.lineTo(x, y);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x, y, 2.4, 0, 7);
          ctx.fill();
        }
      else {
        ctx.beginPath();
        for (let k = ka; k <= kb; k++) {
          const x = fx(k * df),
            y = yv(db(k));
          k === ka ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    });
  };
  plot(
    "leakA",
    [
      [L.spectra[0], COL.ink, true],
      [L.spectra[1], COL.acc, true],
      [L.spectra[2], COL.cool, true],
    ],
    990,
    1011,
  );
  plot(
    "leakB",
    [
      [L.res[0], COL.ink3, true],
      [L.res[1], COL.acc, false],
      [L.res[2], COL.cool, true],
    ],
    985,
    1020,
  );
}

/* ======================================================================
     EXPORT
     ====================================================================== */
function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}
function baseName() {
  const m = ST.s.meta;
  return (
    (C.activeExperiment(ST.s) || {}).id ||
    m.testId ||
    (m.name || "audio").replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "_")
  );
}
function exportWav(kind) {
  const s = ST.s;
  if (!s) return;
  if (kind === "orig") {
    const r = W.encode(s.x, s.fs, "float32");
    download(
      new Blob([r.buffer], { type: "audio/wav" }),
      baseName() + "_original_" + s.fs + "Hz.wav",
    );
    toast("Original exported (32-bit float, unscaled).");
    return;
  }
  const y = C.output(s),
    r = W.encode(y, s.fs, kind === "wavf" ? "float32" : "pcm16");
  download(
    new Blob([r.buffer], { type: "audio/wav" }),
    baseName() + "_edited_" + (kind === "wavf" ? "f32" : "pcm16") + ".wav",
  );
  toast(
    kind === "wavf"
      ? "Edited audio downloaded (32-bit float WAV)."
      : r.clipped
        ? `Downloaded 16-bit WAV: ${r.clipped} samples exceeded ±1 and were clipped. Use the 32-bit float option to keep them.`
        : "Edited audio downloaded (16-bit WAV, no clipping).",
    kind !== "wavf" && r.clipped > 0,
  );
}
function exportJSON() {
  const s = ST.s;
  if (!s) return;
  busy("Building JSON", () => {
    const ex = C.buildExport(s);
    const txt = JSON.stringify(ex);
    download(
      new Blob([txt], { type: "application/json" }),
      "verification_" + baseName() + ".json",
    );
    toast(`Verification data exported (${(txt.length / 1e6).toFixed(2)} MB).`);
  });
}

/* ======================================================================
     DOMAIN SWITCH, CONTROLS, KEYS
     ====================================================================== */
async function setDomain(d, silent) {
  ST.domain = d;
  if (ST.s) ST.s.domain = d;
  $$("#domainSeg button").forEach((b) =>
    b.classList.toggle("on", b.dataset.dom === d),
  );
  syncShape();
  if (silent || !ST.s) return;
  if (d === "stft" && (ST.stftDirty || !ST.s.stft))
    await busy("Computing spectrogram", computeSTFT);
  refreshDisplayCache();
  audioChanged();
  renderAll();
  scanFlash();
  status(
    d === "fft"
      ? "Spectrum mode: an edit changes a frequency range over the whole clip."
      : "Spectrogram mode: an edit changes a frequency range only inside the selected time span.",
  );
}
function syncAxisSeg() {
  $$("#axisSeg button").forEach((b) =>
    b.classList.toggle("on", b.dataset.axis === ST.view.axis),
  );
}
function setGain(which, v) {
  (which === "att" ? $("#gAtt") : $("#gAmp")).value = v;
  const o = [...$("#gainSel").options].find(
    (o) => Math.abs(+o.value - v) < 1e-12,
  );
  if (o) $("#gainSel").value = o.value;
  gNote();
}
function gNote() {
  const a = +$("#gAtt").value,
    b = +$("#gAmp").value;
  $("#gNote").textContent =
    `Attenuate ${a > 0 ? (20 * Math.log10(a)).toFixed(3) : "−∞"} dB, amplify +${b > 0 ? (20 * Math.log10(b)).toFixed(3) : "—"} dB. Adjust Gain in the Edit panel sets these values.`;
}
$$("#domainSeg button").forEach(
  (b) => (b.onclick = () => setDomain(b.dataset.dom)),
);
$("#file").onchange = (e) => {
  onFile(e.target.files[0]);
  e.target.value = "";
};
$("#opRemove").onclick = () => applyOp("remove");
$("#opGain").onclick = () => {
  const g = +$("#gainSel").value;
  if (g < 1) {
    setGain("att", g);
    applyOp("attenuate");
  } else {
    setGain("amp", g);
    applyOp("amplify");
  }
};
$("#undo").onclick = undo;
$("#reset").onclick = resetEdits;
$("#gAtt").onchange = (e) => setGain("att", +e.target.value);
$("#gAmp").onchange = (e) => setGain("amp", +e.target.value);
$$("#shapeSeg button").forEach(
  (b) =>
    (b.onclick = () => {
      ST.shape = b.dataset.shape;
      syncShape();
      drawOverlay();
    }),
);
$("#wF").oninput = drawOverlay;
$("#wT").oninput = drawOverlay;
function selFromInputs() {
  if (!ST.s || $("#f1").value === "" || $("#f2").value === "") return;
  if (ST.domain === "stft" && ($("#t1").value === "" || $("#t2").value === ""))
    return;
  const f1 = +$("#f1").value,
    f2 = +$("#f2").value;
  if (!Number.isFinite(f1) || !Number.isFinite(f2)) return;
  const first = !ST.selMade[ST.domain];
  ST.selMade[ST.domain] = true;
  if (ST.domain === "fft")
    ST.selF = { f1: clampF(Math.min(f1, f2)), f2: clampF(Math.max(f1, f2)) };
  else {
    const t1 = +$("#t1").value,
      t2 = +$("#t2").value;
    ST.selTF = {
      f1: clampF(Math.min(f1, f2)),
      f2: clampF(Math.max(f1, f2)),
      t1: Math.max(0, Math.min(t1, t2)),
      t2: Math.min(duration(), Math.max(t1, t2)),
    };
  }
  syncSelInputs();
  drawOverlay();
  drawWaveOverlay();
  renderBanner();
  if (first) selectionDone();
  else updateEditorState();
}
["f1", "f2", "t1", "t2"].forEach((id) =>
  $("#" + id).addEventListener("change", selFromInputs),
);
$("#nfftMode").onchange = async (e) => {
  ST.nfftMode = e.target.value;
  const s = ST.s;
  if (!s) return;
  await busy("FFT", () => {
    const ns = C.newSession(s.x, s.fs, s.meta, nfftFor(s.N));
    Object.assign(ns, {
      domain: s.domain,
      fftOps: s.fftOps,
      stftOps: s.stftOps,
      stft: s.stft,
      stftCfg: s.stftCfg,
    });
    ST.s = ns;
    C.applyFFT(ns);
    refreshDisplayCache();
    audioChanged();
  });
  renderAll();
  scanFlash();
};
$$("#axisSeg button").forEach(
  (b) =>
    (b.onclick = () => {
      const v = ST.view;
      v.axis = b.dataset.axis;
      if (v.axis === "log") v.f0 = Math.max(v.f0, 20);
      syncAxisSeg();
      drawSpec();
    }),
);
$("#yScale").onchange = (e) => {
  ST.view.y = e.target.value;
  drawSpec();
};
$("#dbFloor").onchange = (e) => {
  ST.view.floor = +e.target.value;
  drawSpec();
};
$("#zoomFull").onclick = () => {
  ST.view.f0 = ST.view.axis === "log" ? 20 : 0;
  ST.view.f1 = ST.s.fs / 2;
  drawSpec();
};
$("#zoomSel").onclick = () => {
  const { f1, f2 } = ST.selF,
    w = Math.max(f2 - f1, 8 * ST.disp.df),
    c = (f1 + f2) / 2;
  if (ST.view.axis === "log") {
    ST.view.f0 = Math.max(1, f1 - w || 1);
    ST.view.f1 = Math.min(ST.s.fs / 2, f2 + w);
  } else {
    ST.view.f0 = Math.max(0, c - 1.5 * w);
    ST.view.f1 = Math.min(ST.s.fs / 2, c + 1.5 * w);
  }
  drawSpec();
};
$$("#tfViewSeg button").forEach(
  (b) =>
    (b.onclick = () => {
      ST.view.tfView = b.dataset.v;
      $$("#tfViewSeg button").forEach((x) => x.classList.toggle("on", x === b));
      $("#showMask").checked = false;
      drawTF();
    }),
);
$("#showMask").onchange = () => {
  if (ST.domain === "stft") drawTF();
};
$("#tfRange").onchange = (e) => {
  ST.view.tfRange = +e.target.value;
  if (ST.domain === "stft") drawTF();
};
$("#tfFmax").onchange = (e) => {
  const v = +e.target.value;
  if (v > 0) {
    ST.view.tfFmax = Math.min(ST.s.fs / 2, v);
    e.target.value = ST.view.tfFmax;
    if (ST.domain === "stft") drawTF();
  }
};
$("#sL").onchange = () => {
  $("#sN").value = Math.max(+$("#sN").value, +$("#sL").value);
  $("#sH").value = Math.round(+$("#sL").value / 4);
  overlapNote();
};
$("#sH").oninput = overlapNote;
$("#sApply").onclick = async () => {
  ST.stftCfg = {
    L: +$("#sL").value,
    H: Math.round(+$("#sH").value),
    nfft: +$("#sN").value,
    win: $("#sWin").value,
  };
  await busy("Computing spectrogram", computeSTFT);
  audioChanged();
  renderAll();
  scanFlash();
  const st = ST.s.stft;
  status(
    st.ok
      ? `STFT ${st.P.win}, L = ${st.P.L}, H = ${st.P.H}, N_fft = ${st.P.nfft}: ${st.P.M} frames.`
      : "STFT settings rejected: " + st.P.errors[0],
    !st.ok,
  );
};
$("#segApply").onclick = () => {
  ST.seg = {
    start: +$("#segStart").value || 0,
    len: +$("#segLen").value || 1,
    mono: $("#segMono").value,
  };
  applySegment();
};
$("#showDiff").onchange = drawWave;
$("#tZoom").onclick = () => {
  if (ST.region) {
    ST.tw = { t0: ST.region.t0, t1: ST.region.t1 };
    drawWave();
  } else toast("Drag on the waveform to mark a region first.");
};
$("#tFull").onclick = () => {
  ST.tw = { t0: 0, t1: duration() };
  drawWave();
};
$$("#ab .pbtn").forEach((b) => (b.onclick = () => playWhich(b.dataset.ab)));
$("#autoAB").onchange = () => {
  if ($("#autoAB").checked && duration() <= 2.5 && !$("#loop").checked) {
    $("#loop").checked = true;
    if (AU.playing) play(position());
  }
  if (AU.ctx) {
    const lr = loopRegion();
    AU.abBase = AU.which;
    AU.abT =
      AU.ctx.currentTime -
      (AU.playing && abPeriod().perPass ? position() - (lr ? lr.a : 0) : 0);
  }
};
$("#loop").onchange = () => {
  if (AU.playing) play(position());
};
$("#vol").oninput = setVolume;
$("#safeGain").onchange = () => audioChanged();
$("#setBtn").onclick = () => openDrawer("settings");
$("#setClose").onclick = closeDrawers;
$("#scrim").onclick = closeDrawers;
$("#dlWav").onclick = () => exportWav("wav16");
$$("#setDrawer [data-x]").forEach(
  (b) => (b.onclick = () => exportWav(b.dataset.x)),
);
$("#exJson").onclick = () => exportJSON();
$$("#tabsNav button").forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
$("#toEditor").onclick = () => setTab("editor");
$$("#demoBar .pbtn").forEach(
  (b) => (b.onclick = () => playWhich(b.dataset.ab)),
);
$("#dRemove").onclick = async () => {
  if (demoRemoved()) {
    await resetEdits();
    setAB("A");
    renderDemoUI();
  } else await demoRemove();
};
const ov = $("#ov");
ov.addEventListener("pointerdown", ovDown);
ov.addEventListener("pointermove", ovMove);
ov.addEventListener("pointerup", ovUp);
ov.addEventListener("pointercancel", () => {
  drag = null;
});
ov.addEventListener("pointerleave", () => {
  if (!drag) {
    ST.hover = null;
    drawOverlay();
  }
});
ov.addEventListener("wheel", ovWheel, { passive: false });
document.addEventListener("keydown", (e) => {
  const tag = (e.target.tagName || "").toLowerCase();
  if (e.key === "Escape") {
    closeDrawers();
    return;
  }
  if (tag === "input" || tag === "select" || tag === "textarea") return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === "z") {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
    return;
  }
  if (mod && e.key.toLowerCase() === "y") {
    e.preventDefault();
    redo();
    return;
  }
  if (mod || e.altKey) return;
  if (e.key === " ") {
    e.preventDefault();
    playWhich(AU.which);
  } else if (e.key === "b" || e.key === "B")
    setAB(AU.which === "A" ? "B" : "A");
  else if ((e.key === "r" || e.key === "R") && ST.tab === "editor")
    applyOp("remove");
});
/* drag & drop a file anywhere */
let dragN = 0;
window.addEventListener("dragenter", (e) => {
  if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) {
    dragN++;
    document.body.classList.add("dragging");
  }
});
window.addEventListener("dragleave", () => {
  dragN = Math.max(0, dragN - 1);
  if (!dragN) document.body.classList.remove("dragging");
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragN = 0;
  document.body.classList.remove("dragging");
  const f = e.dataTransfer && e.dataTransfer.files[0];
  if (f) {
    if (ST.tab !== "editor") await setTab("editor");
    onFile(f);
  }
});
new ResizeObserver(() => drawEditor()).observe($("#plotWrap"));
new ResizeObserver(() => drawWave()).observe($("#waveWrap"));

/* brand: Hunger-Archive style letter jitter near the cursor (title only, never data) */
(function () {
  const b = $("#brandText"),
    txt = b.textContent;
  b.textContent = "";
  for (const ch of txt) {
    const s = document.createElement("span");
    s.className = "ch";
    s.textContent = ch;
    s.dataset.c = ch;
    b.appendChild(s);
  }
  b.setAttribute("aria-label", txt);
  if (RM) return;
  b.addEventListener("pointermove", (e) => {
    for (const s of b.children) {
      const r = s.getBoundingClientRect();
      if (
        Math.hypot(
          r.left + r.width / 2 - e.clientX,
          r.top + r.height / 2 - e.clientY,
        ) > 30 ||
        Math.random() > 0.5
      )
        continue;
      s.style.setProperty(
        "--dx",
        ((Math.random() - 0.5) * 6).toFixed(1) + "px",
      );
      s.style.setProperty(
        "--dy",
        ((Math.random() - 0.5) * 3).toFixed(1) + "px",
      );
      s.classList.add("j");
      if (Math.random() < 0.3 && s.dataset.c !== " ")
        s.textContent = GL[(Math.random() * GL.length) | 0];
      clearTimeout(s._t);
      s._t = setTimeout(() => {
        s.classList.remove("j");
        s.textContent = s.dataset.c;
      }, 170);
    }
  });
})();

/* ---------------- pages: Demo / Editor / Experiments ----------------
     Each page keeps its own signal, edits, selection and view; switching
     only swaps which state the (unchanged) editor and player work on. */
const TAB_KEYS = [
  "selMade",
  "s",
  "full",
  "seg",
  "domain",
  "shape",
  "exp",
  "selF",
  "selTF",
  "tw",
  "region",
  "stftCfg",
  "fftRedo",
  "stftRedo",
  "demoRef",
  "stftDirty",
  "nfftMode",
];
const TABS = {};
async function setTab(t) {
  if (t === ST.tab && (ST.s || t === "editor")) return;
  if (AU.playing) pause();
  closeDrawers();
  if (ST.s) {
    const o = {};
    TAB_KEYS.forEach((k) => (o[k] = ST[k]));
    o.view = Object.assign({}, ST.view);
    o.loop = $("#loop").checked;
    o.which = AU.which;
    TABS[ST.tab] = o;
  }
  ST.tab = t;
  document.body.dataset.tab = t;
  $$("#tabsNav button").forEach((b) =>
    b.classList.toggle("on", b.dataset.tab === t),
  );
  const o = TABS[t];
  if (o) {
    TAB_KEYS.forEach((k) => (ST[k] = o[k]));
    ST.view = Object.assign({}, o.view);
    $("#loop").checked = o.loop;
    AU.pos = 0;
    AU.dirty = true;
    $("#nfftMode").value = ST.nfftMode;
    syncStftInputs();
    syncShape();
    await setDomain(ST.domain, true);
    syncAxisSeg();
    $("#tfFmax").value = ST.view.tfFmax;
    $$("#tfViewSeg button").forEach((x) =>
      x.classList.toggle("on", x.dataset.v === ST.view.tfView),
    );
    refreshDisplayCache();
    audioChanged();
    setAB(o.which);
    renderAll();
  } else {
    ST.s = null;
    if (t === "exp") await loadExperiment("E1");
    else if (t === "editor") editorEmpty();
    else await loadSample();
  }
  requestAnimationFrame(drawAllCanvases);
}

/* small hook for automated testing (read-only use) */
window.__APP__ = {
  ST,
  AU,
  C,
  D,
  SG,
  setTab,
  playWhich,
  demoRemove,
  loadTest,
  loadSample,
  loadExperiment,
  runPreset,
  selectStep,
  applyOp,
  undo,
  redo,
  setDomain,
  resetEdits,
  exportJSON,
  exportWav,
  openDrawer,
  closeDrawers,
  setAB,
  buildExport: () => C.buildExport(ST.s),
};

syncShape();
gNote();
setVolume();
ST.tab = "demo";
const g0 = SG.sampleAudio();
ST.demoRef = g0.clean;
setSession(g0.x, g0.fs, {
  kind: "sample",
  name: SG.SAMPLE.name,
  note: SG.SAMPLE.note,
  fsFile: g0.fs,
  channels: 1,
  decoder: "generated in code (float64)",
  mono: "—",
});
status(
  "Demo loaded: a melody with a steady 1500 Hz tone. Play Original, press Remove Interference, then Play Edited.",
);
