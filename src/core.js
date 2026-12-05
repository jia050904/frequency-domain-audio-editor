/* =====================================================================
   CORE — edit pipeline, metrics, experiment checks and export builder.
   Pure functions over a plain "session" object; used by the page and by
   tests/dsp.test.js (Node), so both produce identical numbers.
   session = { x, fs, N, nfft, X, domain:'fft'|'stft', fftOps, fftRes,
               stftCfg, stft:{P,S0,G,y,S1}, stftOps, meta:{kind,testId,expId,...} }
   ===================================================================== */
import * as DSP from "./dsp.js";
import * as SIG from "./signals.js";

function newSession(x, fs, meta, nfft) {
  const N = x.length;
  nfft = nfft || N;
  return {
    x,
    fs,
    N,
    nfft,
    X: DSP.fftReal(x, nfft),
    domain: "fft",
    fftOps: [],
    fftRes: null,
    stftCfg: null,
    stft: null,
    stftOps: [],
    meta: meta || { kind: "array" },
    identity: null,
  };
}
function applyFFT(s) {
  s.fftRes = DSP.fftEdit(s.x, s.fs, s.nfft, s.fftOps, s.X);
  s.fftRes.A0 = DSP.singleSidedAmp(s.X.re, s.X.im, s.N);
  s.fftRes.A1 = DSP.singleSidedAmp(s.fftRes.Y.re, s.fftRes.Y.im, s.N);
  return s.fftRes;
}
function setupSTFT(s, cfg) {
  s.stftCfg = Object.assign({}, cfg);
  const P = DSP.stftPlan(s.N, s.fs, cfg);
  if (!P.ok) {
    s.stft = { P, ok: false };
    return s.stft;
  }
  s.stft = { P, ok: true, S0: DSP.stft(s.x, P) };
  return s.stft;
}
function applySTFT(s) {
  if (!s.stft || !s.stft.ok) return null;
  const st = s.stft;
  st.G = DSP.buildTFMask(s.stftOps, st.P);
  const r = DSP.istft(st.S0, st.P, s.stftOps.length ? st.G : null);
  st.y = r.y;
  st.maxImag = r.maxImag;
  st.S1 = DSP.stft(st.y, st.P); // re-analysis of the output (what you actually get)
  return st;
}
/** The signal the user hears as "edited". */
function output(s) {
  if (s.domain === "stft")
    return s.stft && s.stft.ok && s.stft.y ? s.stft.y : s.x;
  return s.fftRes ? s.fftRes.y : s.x;
}
/** STFT amplitude at frame m, bin k: c_k |S| / sum(w). */
function stftAmp(S, P, m, k) {
  const b = m * P.K + k,
    edge = k === 0 || k === P.K - 1;
  return ((edge ? 1 : 2) * Math.hypot(S.re[b], S.im[b])) / P.sumW;
}
function nearestFrame(P, t) {
  let best = 0;
  for (let m = 0; m < P.M; m++)
    if (Math.abs(P.frameCenters[m] - t) < Math.abs(P.frameCenters[best] - t))
      best = m;
  return best;
}

const sameOps = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Experiment preset still unmodified? */
function activeExperiment(s) {
  const id = s.meta && s.meta.expId;
  if (!id) return null;
  const e = SIG.EXPERIMENTS[id];
  if (!e || s.meta.testId !== e.signal || s.domain !== e.domain) return null;
  const ops = e.domain === "fft" ? s.fftOps : s.stftOps;
  if (!sameOps(ops.map(stripOp), e.ops.map(stripOp))) return null;
  if (e.domain === "fft" && s.nfft !== s.N) return null;
  if (e.domain === "stft" && !sameOps(pickCfg(s.stftCfg), pickCfg(e.stft)))
    return null;
  return e;
}
const pickCfg = (c) =>
  c ? { L: c.L, H: c.H, nfft: c.nfft, win: c.win } : null;
const stripOp = (o) => {
  const r = {
    gain: o.gain,
    f1: o.f1,
    f2: o.f2,
    shape: o.shape,
    width: o.width || 0,
  };
  if (o.t1 != null) {
    r.t1 = o.t1;
    r.t2 = o.t2;
    r.widthT = o.widthT || 0;
  }
  return r;
};

/** Theoretical target: experiment target, or the model prediction for
      stationary test signals edited in the FFT domain (each tone scaled by
      the mask's gain function at its exact frequency). */
function target(s) {
  const e = activeExperiment(s);
  if (e)
    return {
      y: SIG.experimentTarget(e.id),
      kind: "experiment",
      label: "Experiment " + e.id + " target",
    };
  const id = s.meta && s.meta.testId;
  if (!id || s.domain !== "fft") return null;
  const spec = SIG.TEST_SIGNALS[id];
  if (spec.components.some((c) => c.gate)) return null;
  const comps = spec.components.map((c) =>
    Object.assign({}, c, {
      a: c.a * spec.scale * DSP.maskGainAt(c.f, s.fftOps, 0),
    }),
  );
  return {
    y: SIG.synth(comps, spec.fs, s.N, 1),
    kind: "model",
    label: "Model prediction Σ a_i·G(f_i)·sin(2πf_i t)",
    comps,
  };
}

function metrics(s) {
  const x = s.x,
    y = output(s),
    N = s.N;
  if (!s.identity) {
    // un-edited FFT -> IFFT round trip
    const r = DSP.ifft(s.X.re, s.X.im);
    s.identity = {
      rmse: DSP.rmse(r.re, x),
      maxAbs: DSP.maxAbsDiff(r.re, x),
      conj: DSP.conjSymmetryError(s.X.re, s.X.im),
    };
  }
  const m = {
    fs: s.fs,
    N,
    nfft: s.nfft,
    zeroPad: s.nfft - N,
    binSpacing: s.fs / s.nfft,
    resolution: s.fs / N,
    duration: N / s.fs,
    identity: s.identity,
    rmsBefore: DSP.rms(x),
    rmsAfter: DSP.rms(y),
    energyBefore: DSP.energy(x),
    energyAfter: DSP.energy(y),
    peakBefore: DSP.peakAbs(x),
    peakAfter: DSP.peakAbs(y),
    diffRms: DSP.rmse(y, x),
    diffMax: DSP.maxAbsDiff(y, x),
  };
  m.energyRatio = m.energyBefore > 0 ? m.energyAfter / m.energyBefore : NaN;
  if (s.domain === "fft" && s.fftRes) {
    m.maxImag = s.fftRes.maxImag;
    m.tailEnergy = s.fftRes.tailEnergy;
    m.peaksBefore = DSP.findPeaks(s.fftRes.A0, s.fs, s.nfft);
    m.peaksAfter = DSP.findPeaks(s.fftRes.A1, s.fs, s.nfft);
  } else {
    const A0 = DSP.singleSidedAmp(s.X.re, s.X.im, N),
      Y = DSP.fftReal(y, s.nfft),
      A1 = DSP.singleSidedAmp(Y.re, Y.im, N);
    m.peaksBefore = DSP.findPeaks(A0, s.fs, s.nfft);
    m.peaksAfter = DSP.findPeaks(A1, s.fs, s.nfft);
  }
  if (s.stft && s.stft.ok) {
    const st = s.stft;
    if (!st.identity) {
      const r = DSP.istft(st.S0, st.P, null);
      st.identity = { rmse: DSP.rmse(r.y, x), maxAbs: DSP.maxAbsDiff(r.y, x) };
    }
    m.stftIdentity = st.identity;
    m.stft = {
      L: st.P.L,
      H: st.P.H,
      nfft: st.P.nfft,
      win: st.P.win,
      M: st.P.M,
      Pf: st.P.Pf,
      cola: st.P.cola,
      dmin: st.P.dmin,
      dmax: st.P.dmax,
    };
    if (s.domain === "stft") {
      m.maxImag = st.maxImag;
      m.regions = s.stftOps.map((op) => {
        const r = DSP.tfRegion(op, st.P);
        if (!r.frames || !r.bins)
          return Object.assign(r, { eBefore: 0, eMasked: 0, eAfter: 0 });
        const eB = DSP.tfEnergy(st.S0, st.P, r.m1, r.m2, r.k1, r.k2);
        let eM = 0;
        for (let mm = r.m1; mm <= r.m2; mm++)
          for (let k = r.k1; k <= r.k2; k++) {
            const b = mm * st.P.K + k,
              g = st.G[b];
            eM += g * g * (st.S0.re[b] ** 2 + st.S0.im[b] ** 2);
          }
        return Object.assign(r, {
          eBefore: eB,
          eMasked: eM,
          eAfter: DSP.tfEnergy(st.S1, st.P, r.m1, r.m2, r.k1, r.k2),
        });
      });
    }
  }
  const t = target(s);
  if (t)
    m.target = {
      kind: t.kind,
      label: t.label,
      rmse: DSP.rmse(y, t.y),
      maxAbs: DSP.maxAbsDiff(y, t.y),
    };
  return m;
}

/* ---------------- experiment checks: theory vs. measured ---------------- */
function row(q, theory, measured, tol, unit, note) {
  const err =
    Number.isFinite(theory) && Number.isFinite(measured)
      ? Math.abs(measured - theory)
      : NaN;
  return {
    q,
    theory,
    measured,
    err,
    tol,
    unit: unit || "",
    ok: Number.isFinite(err) && tol != null ? err <= tol : null,
    note: note || "",
  };
}
function experimentChecks(s) {
  const e = activeExperiment(s);
  if (!e) return null;
  const y = output(s),
    fs = s.fs,
    rows = [];
  const tgt = SIG.experimentTarget(e.id);
  const spec = SIG.TEST_SIGNALS[e.signal];
  if (e.id === "E1" || e.id === "E2") {
    const A0 = s.fftRes.A0,
      A1 = s.fftRes.A1,
      df = fs / s.nfft;
    spec.components.forEach((c) => {
      const k = Math.round(c.f / df),
        t = e.target.find((q) => q.f === c.f);
      rows.push(
        row(`Amplitude ${c.f} Hz before`, c.a * spec.scale, A0[k], 1e-9),
      );
      rows.push(row(`Amplitude ${c.f} Hz after`, t ? t.a : 0, A1[k], 1e-9));
    });
    if (e.id === "E1") {
      const k = Math.round(1000 / df),
        ratio = A1[k] / A0[k];
      rows.push(
        row(
          "Change at 1000 Hz, 20·log10(A_after/A_before)",
          -Infinity,
          ratio > 0 ? DSP.ampDb(ratio) : -Infinity,
          null,
          "dB",
          "theory −∞; a measured −∞ means the bin is exactly 0 (gain 0 multiplies exactly)",
        ),
      );
      const E400 = SIG.sineEnergy(0.5, 400, fs, s.N),
        E1k = SIG.sineEnergy(0.25, 1000, fs, s.N);
      rows.push(
        row(
          "Energy retention E_y / E_x",
          E400 / (E400 + E1k),
          DSP.energy(y) / DSP.energy(s.x),
          1e-9,
          "",
          "closed form Σ a² sin²",
        ),
      );
    } else {
      rows.push(
        row(
          "Gain at 1000 Hz (dB)",
          20 * Math.log10(0.5),
          DSP.ampDb(A1[Math.round(1000 / df)] / A0[Math.round(1000 / df)]),
          1e-9,
          "dB",
        ),
      );
      rows.push(
        row(
          "Gain at 2000 Hz (dB)",
          20 * Math.log10(2),
          DSP.ampDb(A1[Math.round(2000 / df)] / A0[Math.round(2000 / df)]),
          1e-9,
          "dB",
        ),
      );
    }
    rows.push(row("RMSE(y, target)", 0, DSP.rmse(y, tgt), 1e-12));
    rows.push(row("max |y − target|", 0, DSP.maxAbsDiff(y, tgt), 1e-12));
  } else if (e.id === "E3") {
    const st = s.stft,
      P = st.P,
      k = Math.round(1000 / (fs / P.nfft));
    const mW = nearestFrame(P, 1.0),
      mI = nearestFrame(P, 3.0);
    rows.push(
      row(
        `Wanted note 1000 Hz at t=${P.frameCenters[mW].toFixed(3)} s (STFT amp, after)`,
        0.2,
        stftAmp(st.S1, P, mW, k),
        1e-4,
      ),
    );
    rows.push(
      row(
        `Interference 1000 Hz at t=${P.frameCenters[mI].toFixed(3)} s (before)`,
        0.3,
        stftAmp(st.S0, P, mI, k),
        1e-4,
      ),
    );
    rows.push(
      row(
        `Interference 1000 Hz at t=${P.frameCenters[mI].toFixed(3)} s (after, re-analysed)`,
        0,
        stftAmp(st.S1, P, mI, k),
        1e-4,
      ),
    );
    const seg = (a, b) =>
      DSP.rmse(y, tgt, Math.round(a * fs), Math.round(b * fs));
    rows.push(
      row(
        "RMSE(y, target) 0–1.9 s (untouched, wanted note)",
        0,
        seg(0, 1.9),
        1e-9,
      ),
    );
    rows.push(
      row(
        "RMSE(y, target) 2.1–3.9 s (inside edit)",
        0,
        seg(2.1, 3.9),
        1e-3,
        "",
        "small, not zero: masked STFT is not exactly consistent",
      ),
    );
    rows.push(
      row(
        "RMSE(y, target) 1.9–2.1 s (boundary)",
        0,
        seg(1.9, 2.1),
        null,
        "",
        "burst onset energy reaches frames centred before 2.0 s and bins outside 900–1100 Hz",
      ),
    );
    rows.push(
      row("RMSE(y, target) 3.9–4.1 s (boundary)", 0, seg(3.9, 4.1), null),
    );
    rows.push(row("RMSE(y, target) 4.1–6 s (untouched)", 0, seg(4.1, 6), 1e-9));
    const wide = [
      {
        gain: 0,
        t1: 2 - P.L / 2 / fs,
        t2: 4 + P.L / 2 / fs,
        f1: 600,
        f2: 1400,
        shape: "hard",
        width: 0,
        widthT: 0,
      },
    ];
    const yw = DSP.istft(st.S0, P, DSP.buildTFMask(wide, P)).y;
    rows.push(
      row(
        `Comparison: region widened by L/2 in time and to 600–1400 Hz, RMSE 1.9–2.1 s`,
        0,
        DSP.rmse(yw, tgt, Math.round(1.9 * fs), Math.round(2.1 * fs)),
        null,
        "",
        "covers the onset in time and in frequency",
      ),
    );
    const g = DSP.fftEdit(
      s.x,
      fs,
      s.N,
      [{ gain: 0, f1: 900, f2: 1100, shape: "hard" }],
      s.nfft === s.N ? s.X : null,
    );
    rows.push(
      row(
        "Comparison: global FFT notch 900–1100 Hz, RMSE 0–1.9 s",
        0,
        DSP.rmse(g.y, tgt, 0, Math.round(1.9 * fs)),
        null,
        "",
        "a global edit destroys the wanted note",
      ),
    );
  } else if (e.id === "E4") {
    const c = spec.components[0],
      N = s.N,
      A0 = s.fftRes.A0;
    const th = SIG.leakageTheory(c.a, c.f, fs, N, 1000, 1001);
    rows.push(
      row(
        "Amplitude bin 1000 (closed-form DTFT)",
        th.amp[1000],
        A0[1000],
        1e-9,
      ),
    );
    rows.push(
      row(
        "Amplitude bin 1001 (closed-form DTFT)",
        th.amp[1001],
        A0[1001],
        1e-9,
      ),
    );
    rows.push(
      row(
        "Peak amplitude vs true 0.5 (scalloping, dB)",
        DSP.ampDb(2 / Math.PI),
        DSP.ampDb(Math.max(A0[1000], A0[1001]) / 0.5),
        5e-3,
        "dB",
        "large-N theory sinc(½) = 2/π → −3.92 dB",
      ),
    );
    rows.push(
      row(
        "Energy left after zeroing bins 1000–1001",
        th.ratio,
        DSP.energy(y) / DSP.energy(s.x),
        1e-9,
        "",
        "Parseval over closed-form bins",
      ),
    );
    for (const w of [5, 20, 100]) {
      const t2 = SIG.leakageTheory(c.a, c.f, fs, N, 1000 - w + 1, 1001 + w - 1);
      const r = DSP.fftEdit(
        s.x,
        fs,
        N,
        [{ gain: 0, f1: 1000 - w + 1, f2: 1001 + w - 1, shape: "hard" }],
        s.X,
      );
      rows.push(
        row(
          `Energy left after zeroing ${2 * w} bins (${1000 - w + 1}–${1001 + w - 1} Hz)`,
          t2.ratio,
          DSP.energy(r.y) / DSP.energy(s.x),
          1e-9,
        ),
      );
    }
  }
  return { id: e.id, title: e.title, text: e.text, rows };
}

/* ---------------- Experiment 4 lab: leakage, windows, zero padding ---------------- */
function leakageLab(fs) {
  fs = fs || 16000;
  const out = { spectra: [], table: [], res: [], resTable: [] };
  const N = fs; // 1 s, Δf = 1 Hz
  const cases = [
    { label: "1000 Hz · rect", f: 1000, win: "rect" },
    { label: "1000.5 Hz · rect", f: 1000.5, win: "rect" },
    { label: "1000.5 Hz · Hann", f: 1000.5, win: "hann" },
  ];
  for (const c of cases) {
    const x = SIG.synth([{ f: c.f, a: 0.5 }], fs, N, 1),
      w = DSP.makeWindow(c.win, N);
    for (let n = 0; n < N; n++) x[n] *= w[n];
    const X = DSP.fftReal(x),
      A = DSP.singleSidedAmp(X.re, X.im, N, DSP.coherentGain(w));
    let kmax = 0;
    for (let k = 0; k < A.length; k++) if (A[k] > A[kmax]) kmax = k;
    let e = 0,
      e3 = 0;
    for (let k = 0; k < A.length; k++) {
      e += A[k] * A[k];
      if (Math.abs(k - c.f) <= 3) e3 += A[k] * A[k];
    }
    out.spectra.push({ label: c.label, A, df: 1 });
    const theory =
      c.win === "rect"
        ? c.f % 1
          ? 2 / Math.PI
          : 1
        : c.f % 1
          ? 2 / Math.PI / 0.75
          : 1;
    out.table.push({
      label: c.label,
      peakF: kmax,
      peakA: A[kmax],
      lossDb: DSP.ampDb(A[kmax] / 0.5),
      theoryDb: DSP.ampDb(theory),
      frac3: e3 / e,
      sideDb: DSP.ampDb(A[Math.round(c.f) + 10] / A[kmax]),
    });
  }
  // resolution vs zero padding: 1000 Hz + 1004 Hz, equal amplitude
  const two = [
    { f: 1000, a: 0.25 },
    { f: 1004, a: 0.25 },
  ];
  const rc = [
    { label: "T = 0.125 s, nfft = N (2000)", N: fs / 8, nfft: fs / 8 },
    { label: "T = 0.125 s, zero-padded nfft = 32000", N: fs / 8, nfft: 32000 },
    { label: "T = 1 s, nfft = N (16000)", N: fs, nfft: fs },
  ];
  for (const c of rc) {
    const x = SIG.synth(two, fs, c.N, 1),
      X = DSP.fftReal(x, c.nfft),
      A = DSP.singleSidedAmp(X.re, X.im, c.N);
    const df = fs / c.nfft,
      k1 = Math.ceil(985 / df),
      k2 = Math.floor(1020 / df);
    let amax = 0;
    for (let k = k1; k <= k2; k++) amax = Math.max(amax, A[k]);
    // count main-lobe peaks only (>= half the maximum); rect sidelobes are at -13 dB
    let peaks = 0;
    for (let k = k1; k <= k2; k++)
      if (A[k] > A[k - 1] && A[k] >= A[k + 1] && A[k] >= 0.5 * amax) peaks++;
    out.res.push({ label: c.label, A, df });
    out.resTable.push({
      label: c.label,
      binSpacing: df,
      resolution: fs / c.N,
      peaks,
    });
  }
  return out;
}

/* ---------------- export for MATLAB ---------------- */
const arr = (a) => Array.from(a);
function buildExport(s, opt) {
  opt = opt || {};
  const m = metrics(s),
    y = output(s),
    big = s.nfft > (opt.maxComplex || 262144);
  const ex = {
    schema: "freq-editor-verification/1",
    created: opt.created || new Date().toISOString(),
    case_id:
      (activeExperiment(s) || {}).id ||
      (s.meta.testId ? s.meta.testId + "-custom" : "audio"),
    source:
      s.meta.kind === "test"
        ? {
            kind: "test",
            id: s.meta.testId,
            generator: SIG.TEST_SIGNALS[s.meta.testId],
          }
        : {
            kind: s.meta.kind,
            name: s.meta.name,
            fs_file: s.meta.fsFile,
            decoded_by: s.meta.decoder,
            channels: s.meta.channels,
            mono: s.meta.mono,
            segment_start_s: s.meta.segStart,
          },
    conventions: {
      dft: "X[k] = sum_n x[n] exp(-j2*pi*k*n/nfft), n,k from 0; MATLAB fft(x, nfft)",
      mask: "Y[k] = M[k] X[k]; M[k] = G[k] for k <= nfft/2, M[k] = G[nfft-k] otherwise; G = prod over ops of 1 + (gain-1)*w(f_k)",
      output: "y = first N samples of real(ifft(Y))",
      stft: "Pf = L-H zeros in front; frame m = padded samples m*H .. m*H+L-1 (0-based); S = fft(w .* frame, nfft); y = sum w*ifft / sum w^2",
    },
    fs: s.fs,
    N: s.N,
    nfft: s.nfft,
    zero_padding: s.nfft - s.N,
    bin_spacing_hz: s.fs / s.nfft,
    domain: s.domain,
    fft_ops: s.fftOps,
    stft_ops: s.stftOps,
    x: arr(s.x),
    y: arr(y),
    metrics: m,
    experiment_checks: experimentChecks(s),
  };
  if (s.domain === "fft" && s.fftRes) {
    ex.mask_half = arr(s.fftRes.G);
    if (!big) {
      ex.X_re = arr(s.X.re);
      ex.X_im = arr(s.X.im);
      ex.Y_re = arr(s.fftRes.Y.re);
      ex.Y_im = arr(s.fftRes.Y.im);
    } else
      ex.omitted = [
        "X_re",
        "X_im",
        "Y_re",
        "Y_im (nfft > 262144; recompute with fft)",
      ];
  }
  if (s.stft && s.stft.ok) {
    const P = s.stft.P;
    ex.stft = {
      L: P.L,
      H: P.H,
      nfft: P.nfft,
      win: P.win,
      window_definition: "periodic",
      Pf: P.Pf,
      M: P.M,
      K: P.K,
      frame_start_padded: Array.from({ length: P.M }, (_, i) => i * P.H),
      frame_centers_s: arr(P.frameCenters),
      cola: P.cola,
      nola_min: P.dmin,
    };
    if (s.domain === "stft" && s.stft.G) ex.tf_mask = arr(s.stft.G); // frame-major, M x K
  }
  // metrics contain typed arrays only through peaks objects -> plain already
  return ex;
}

export {
  newSession,
  applyFFT,
  setupSTFT,
  applySTFT,
  output,
  metrics,
  target,
  activeExperiment,
  experimentChecks,
  leakageLab,
  buildExport,
  stftAmp,
  nearestFrame,
};
