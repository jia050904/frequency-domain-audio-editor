/* =====================================================================
   TEST SIGNALS, EXPERIMENTS AND CLOSED-FORM THEORY
   Nothing in this file calls the FFT: theoretical values come from the
   signal parameters and from closed-form DTFT expressions, so they can be
   compared against the FFT-based measurements without sharing code.
   ===================================================================== */

const TAU = 2 * Math.PI;

/* Each component: a * scale * sin(2 pi f t + phi) * gate(t)
     gate: null (always on) or {t0, t1, ramp}: raised-cosine fade of `ramp` s inside [t0, t1]. */
const TEST_SIGNALS = {
  T1: {
    id: "T1",
    name: "Two-tone",
    fs: 16000,
    duration: 1,
    scale: 0.5,
    note: "x(t) = s[sin(2π·400t) + 0.5 sin(2π·1000t)], s = 0.5 (playback headroom). Both tones fall exactly on FFT bins (Δf = 1 Hz).",
    components: [
      { f: 400, a: 1.0, phi: 0, label: "400 Hz" },
      { f: 1000, a: 0.5, phi: 0, label: "1000 Hz" },
    ],
  },
  T2: {
    id: "T2",
    name: "Multi-tone",
    fs: 16000,
    duration: 1,
    scale: 1,
    note: "Five bin-aligned sines: 200, 500, 1000, 2000, 3500 Hz with amplitudes 0.20, 0.15, 0.10, 0.15, 0.10.",
    components: [
      { f: 200, a: 0.2, phi: 0 },
      { f: 500, a: 0.15, phi: 0 },
      { f: 1000, a: 0.1, phi: 0 },
      { f: 2000, a: 0.15, phi: 0 },
      { f: 3500, a: 0.1, phi: 0 },
    ],
  },
  T3: {
    id: "T3",
    name: "Localized interference",
    fs: 16000,
    duration: 6,
    scale: 1,
    note: "400 Hz base (0.4) for 0–6 s; a wanted 1000 Hz note (0.2) at 0.5–1.5 s; 1000 Hz interference (0.3) at 2.0–4.0 s. Gated tones use 10 ms raised-cosine fades.",
    components: [
      { f: 400, a: 0.4, phi: 0, role: "base" },
      {
        f: 1000,
        a: 0.2,
        phi: 0,
        gate: { t0: 0.5, t1: 1.5, ramp: 0.01 },
        role: "wanted",
      },
      {
        f: 1000,
        a: 0.3,
        phi: 0,
        gate: { t0: 2.0, t1: 4.0, ramp: 0.01 },
        role: "interference",
      },
    ],
  },
  T4: {
    id: "T4",
    name: "Spectral leakage",
    fs: 16000,
    duration: 1,
    scale: 1,
    note: "One sine at 1000.5 Hz (amplitude 0.5): exactly half-way between FFT bins 1000 and 1001 (Δf = 1 Hz).",
    components: [{ f: 1000.5, a: 0.5, phi: 0 }],
  },
};

function gateValue(t, g) {
  if (!g) return 1;
  if (t < g.t0 || t > g.t1) return 0;
  const r = g.ramp || 0;
  if (r > 0 && t < g.t0 + r)
    return 0.5 * (1 - Math.cos((Math.PI * (t - g.t0)) / r));
  if (r > 0 && t > g.t1 - r)
    return 0.5 * (1 - Math.cos((Math.PI * (g.t1 - t)) / r));
  return 1;
}
/** Sample a component list. Amplitudes are multiplied by `scale`. */
function synth(components, fs, N, scale) {
  const x = new Float64Array(N);
  for (const c of components) {
    const a = c.a * (scale == null ? 1 : scale);
    for (let n = 0; n < N; n++) {
      const t = n / fs;
      x[n] +=
        a *
        Math.sin((TAU * c.f * n) / fs + (c.phi || 0)) *
        gateValue(t, c.gate);
    }
  }
  return x;
}
function generate(id) {
  const s = TEST_SIGNALS[id];
  const N = Math.round(s.fs * s.duration);
  return { spec: s, fs: s.fs, N, x: synth(s.components, s.fs, N, s.scale) };
}

/* ---------------- experiments ----------------
     target: the signal the edit should ideally produce, written explicitly
     from the signal model (never from the FFT result). */
const EXPERIMENTS = {
  E1: {
    id: "E1",
    title: "Frequency component removal",
    signal: "T1",
    domain: "fft",
    ops: [
      { kind: "remove", gain: 0, f1: 950, f2: 1050, shape: "hard", width: 0 },
    ],
    target: [{ f: 400, a: 0.5, phi: 0 }],
    text: "Remove 950–1050 Hz from the two-tone signal. Expected: 400 Hz kept at amplitude 0.5, 1000 Hz removed, y = 0.5 sin(2π·400t).",
  },
  E2: {
    id: "E2",
    title: "Frequency gain modification",
    signal: "T2",
    domain: "fft",
    ops: [
      {
        kind: "attenuate",
        gain: 0.5,
        f1: 950,
        f2: 1050,
        shape: "hard",
        width: 0,
      },
      {
        kind: "amplify",
        gain: 2.0,
        f1: 1950,
        f2: 2050,
        shape: "hard",
        width: 0,
      },
    ],
    target: [
      { f: 200, a: 0.2 },
      { f: 500, a: 0.15 },
      { f: 1000, a: 0.05 },
      { f: 2000, a: 0.3 },
      { f: 3500, a: 0.1 },
    ],
    text: "1000 Hz × 0.5 (−6.02 dB) and 2000 Hz × 2.0 (+6.02 dB). Other tones must stay unchanged.",
  },
  E3: {
    id: "E3",
    title: "Localized noise removal (STFT)",
    signal: "T3",
    domain: "stft",
    stft: { L: 1024, H: 256, nfft: 1024, win: "hann" },
    ops: [
      {
        kind: "remove",
        gain: 0,
        t1: 2.0,
        t2: 4.0,
        f1: 900,
        f2: 1100,
        shape: "hard",
        width: 0,
        widthT: 0,
      },
    ],
    targetRoles: ["base", "wanted"],
    text: "Remove 900–1100 Hz only for frames centred in 2.0–4.0 s. The wanted 1000 Hz note at 0.5–1.5 s must survive; a global FFT notch would delete it.",
  },
  E4: {
    id: "E4",
    title: "Spectral leakage and editing limits",
    signal: "T4",
    domain: "fft",
    ops: [
      { kind: "remove", gain: 0, f1: 1000, f2: 1001, shape: "hard", width: 0 },
    ],
    target: [],
    text: "Remove the two bins nearest to 1000.5 Hz (1000 and 1001 Hz). A bin-aligned tone would vanish; this one leaks into all bins, so energy remains.",
  },
};

/** Target signal of an experiment (time domain, closed form). */
function experimentTarget(expId) {
  const e = EXPERIMENTS[expId],
    s = TEST_SIGNALS[e.signal];
  const N = Math.round(s.fs * s.duration);
  if (e.targetRoles)
    return synth(
      s.components.filter((c) => e.targetRoles.includes(c.role)),
      s.fs,
      N,
      s.scale,
    );
  return synth(e.target, s.fs, N, 1);
}

/* ---------------- closed-form DFT of a sampled sine ----------------
     x[n] = a sin(w0 n + phi), n = 0..N-1, w0 = 2 pi f0 / fs.
     X(w) = a/(2j) [e^{j phi} D(w0 - w) - e^{-j phi} D(-w0 - w)],
     D(th) = sum_{n=0}^{N-1} e^{j th n} = e^{j th (N-1)/2} sin(N th / 2) / sin(th / 2).
     Evaluated at w_k = 2 pi k / nfft this gives the zero-padded FFT bin X[k]. */
function dirichlet(th, N) {
  const s = Math.sin(th / 2);
  if (Math.abs(s) < 1e-12) return { re: N, im: 0 }; // th = 2 pi m: every term is 1
  const mag = Math.sin((N * th) / 2) / s;
  const ph = (th * (N - 1)) / 2;
  return { re: mag * Math.cos(ph), im: mag * Math.sin(ph) };
}
function sineDFTBin(a, f0, phi, fs, N, k, nfft) {
  const w0 = (TAU * f0) / fs,
    wk = (TAU * k) / (nfft || N);
  const d1 = dirichlet(w0 - wk, N),
    d2 = dirichlet(-w0 - wk, N);
  const e1 = { re: Math.cos(phi), im: Math.sin(phi) },
    e2 = { re: Math.cos(phi), im: -Math.sin(phi) };
  // A = e1*d1 - e2*d2 ; X = a/(2j) * A = (a/2) * (A.im - j A.re)
  const Are = e1.re * d1.re - e1.im * d1.im - (e2.re * d2.re - e2.im * d2.im);
  const Aim = e1.re * d1.im + e1.im * d1.re - (e2.re * d2.im + e2.im * d2.re);
  return { re: (a / 2) * Aim, im: (-a / 2) * Are };
}
/** Theory for Experiment 4 (no FFT): bin amplitudes and energy left after
      zeroing bins k1..k2 (and mirrors), via Parseval: E = (1/N) sum |X[k]|^2. */
function leakageTheory(a, f0, fs, N, k1, k2) {
  let Etot = 0,
    Ekept = 0;
  const amp = {};
  for (let k = 0; k < N; k++) {
    const X = sineDFTBin(a, f0, 0, fs, N, k, N);
    const p = X.re * X.re + X.im * X.im;
    Etot += p;
    const kk = k <= N / 2 ? k : N - k;
    if (!(kk >= k1 && kk <= k2)) Ekept += p;
    if (k >= k1 - 2 && k <= k2 + 2) amp[k] = (2 * Math.sqrt(p)) / N;
  }
  return { Etot: Etot / N, Ekept: Ekept / N, ratio: Ekept / Etot, amp };
}
/** Energy of a sampled sine sum_n (a sin(w0 n))^2 in closed form. */
function sineEnergy(a, f0, fs, N) {
  const w = (TAU * f0) / fs;
  // sum sin^2 = N/2 - (1/2) sum cos(2 w n) ; sum cos(2wn) = Re D(2w)
  const s = Math.sin(w);
  const sc =
    Math.abs(s) < 1e-15 ? N : (Math.sin(N * w) * Math.cos((N - 1) * w)) / s;
  return a * a * (N / 2 - sc / 2);
}

/* ---------------- default demo audio (not part of any experiment) ----------------
     A familiar public-domain melody (Beethoven, "Ode to Joy", first phrase) with a
     simple bass, plus a steady 1500 Hz tone that the user removes with the FFT editor.
     Fixed formula, no random numbers and no normalisation, so MATLAB can rebuild the
     same samples independently. The clean melody is returned as a reference. */
const SAMPLE = {
  name: "Demo: melody + 1500 Hz tone",
  fs: 22050,
  duration: 8,
  beat: 0.5,
  tone: 1500,
  toneAmp: 0.3,
  toneFade: 0.03,
  remove: [1480, 1520],
  melody: [
    [76, 1],
    [76, 1],
    [77, 1],
    [79, 1],
    [79, 1],
    [77, 1],
    [76, 1],
    [74, 1],
    [72, 1],
    [72, 1],
    [74, 1],
    [76, 1],
    [76, 1.5],
    [74, 0.5],
    [74, 2],
  ],
  bass: [
    [48, 2],
    [43, 2],
    [48, 2],
    [43, 2],
    [48, 2],
    [43, 2],
    [48, 2],
    [43, 2],
  ],
  lead: { amp: 0.3, harm: [1, 0.35, 0.12], tau: 0.6 },
  low: { amp: 0.16, harm: [1, 0.3], tau: 0.9 },
  attack: 0.01,
  release: 0.03,
  note: 'Generated in code: "Ode to Joy" melody (public domain) with a bass line, plus a steady 1500 Hz tone (amplitude 0.3) to be removed.',
};
function sampleAudio() {
  const S = SAMPLE,
    fs = S.fs,
    N = Math.round(fs * S.duration);
  const clean = new Float64Array(N),
    tone = new Float64Array(N);
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const voice = (notes, P) => {
    let beat = 0;
    for (const [m, len] of notes) {
      const f0 = hz(m),
        n0 = Math.round(beat * S.beat * fs),
        n1 = Math.min(N, Math.round((beat + len) * S.beat * fs));
      for (let n = n0; n < n1; n++) {
        const t = (n - n0) / fs,
          env =
            Math.min(1, t / S.attack) *
            Math.exp(-t / P.tau) *
            Math.min(1, (n1 - n) / (S.release * fs));
        let v = 0;
        for (let h = 0; h < P.harm.length; h++)
          v += P.harm[h] * Math.sin(TAU * (h + 1) * f0 * t);
        clean[n] += P.amp * env * v;
      }
      beat += len;
    }
  };
  voice(S.melody, S.lead);
  voice(S.bass, S.low);
  for (let n = 0; n < N; n++) {
    const t = n / fs,
      g = Math.min(1, t / S.toneFade, (S.duration - t) / S.toneFade);
    tone[n] = S.toneAmp * g * Math.sin((TAU * S.tone * n) / fs);
  }
  const x = new Float64Array(N);
  for (let n = 0; n < N; n++) x[n] = clean[n] + tone[n];
  return { fs, N, x, clean, tone, spec: S };
}

export {
  SAMPLE,
  sampleAudio,
  TEST_SIGNALS,
  EXPERIMENTS,
  gateValue,
  synth,
  generate,
  experimentTarget,
  dirichlet,
  sineDFTBin,
  leakageTheory,
  sineEnergy,
};
