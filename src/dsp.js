/* =====================================================================
   DSP ENGINE — pure math, no DOM. Runs in the browser and in Node.
   Conventions (match MATLAB fft/ifft):
     X[k] = sum_{n=0}^{N-1} x[n] exp(-j 2 pi k n / N)
     x[n] = (1/N) sum_{k=0}^{N-1} X[k] exp(+j 2 pi k n / N)
   Arrays are Float64Array (separate real / imaginary parts).
   ===================================================================== */

const TAU = 2 * Math.PI;
const isPow2 = (n) => n > 0 && (n & (n - 1)) === 0;
const nextPow2 = (n) => {
  let p = 1;
  while (p < n) p *= 2;
  return p;
};

/* ---------------- FFT: radix-2 (power of two) ---------------- */
const twCache = new Map();
function twiddles(n) {
  // cos / sin of 2*pi*k/n for k < n/2
  let t = twCache.get(n);
  if (t) return t;
  const h = n >> 1,
    c = new Float64Array(h),
    s = new Float64Array(h);
  for (let k = 0; k < h; k++) {
    const a = (TAU * k) / n;
    c[k] = Math.cos(a);
    s[k] = Math.sin(a);
  }
  t = { c, s };
  twCache.set(n, t);
  if (twCache.size > 16) twCache.delete(twCache.keys().next().value);
  return t;
}

// In-place forward transform, n must be a power of two.
function fftPow2InPlace(re, im) {
  const n = re.length;
  if (n <= 1) return;
  for (let i = 1, j = 0; i < n; i++) {
    // bit-reversal permutation
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  const { c, s } = twiddles(n);
  for (let len = 2; len <= n; len <<= 1) {
    // butterflies
    const half = len >> 1,
      step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let j = 0, t = 0; j < half; j++, t += step) {
        const wr = c[t],
          wi = -s[t]; // W = exp(-j 2 pi t / n)
        const a = i + j,
          b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
}
function ifftPow2InPlace(re, im) {
  // conj -> FFT -> conj -> /n
  const n = re.length;
  for (let i = 0; i < n; i++) im[i] = -im[i];
  fftPow2InPlace(re, im);
  for (let i = 0; i < n; i++) {
    re[i] /= n;
    im[i] = -im[i] / n;
  }
}

/* ---------------- FFT: Bluestein chirp-z (any length) ----------------
     2kn = k^2 + n^2 - (k-n)^2  =>
     X[k] = w[k] * sum_n (x[n] w[n]) conj(w[k-n]),   w[n] = exp(-j pi n^2 / N)
     The sum is a linear convolution, done with power-of-two FFTs of size M >= 2N-1. */
const blueCache = new Map();
function bluesteinPlan(n) {
  let p = blueCache.get(n);
  if (p) return p;
  const m = nextPow2(2 * n - 1),
    n2 = 2 * n;
  const wr = new Float64Array(n),
    wi = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const kk = (k * k) % n2; // exact integer (k < 2^26), keeps the angle small
    const a = (Math.PI * kk) / n;
    wr[k] = Math.cos(a);
    wi[k] = -Math.sin(a);
  }
  const br = new Float64Array(m),
    bi = new Float64Array(m);
  br[0] = wr[0];
  bi[0] = -wi[0];
  for (let k = 1; k < n; k++) {
    br[k] = br[m - k] = wr[k];
    bi[k] = bi[m - k] = -wi[k];
  }
  fftPow2InPlace(br, bi);
  p = { m, wr, wi, br, bi };
  blueCache.set(n, p);
  if (blueCache.size > 4) blueCache.delete(blueCache.keys().next().value);
  return p;
}
function bluestein(re, im) {
  const n = re.length,
    P = bluesteinPlan(n),
    m = P.m;
  const ar = new Float64Array(m),
    ai = new Float64Array(m);
  for (let k = 0; k < n; k++) {
    ar[k] = re[k] * P.wr[k] - im[k] * P.wi[k];
    ai[k] = re[k] * P.wi[k] + im[k] * P.wr[k];
  }
  fftPow2InPlace(ar, ai);
  for (let k = 0; k < m; k++) {
    const r = ar[k] * P.br[k] - ai[k] * P.bi[k];
    ai[k] = ar[k] * P.bi[k] + ai[k] * P.br[k];
    ar[k] = r;
  }
  ifftPow2InPlace(ar, ai);
  const Xr = new Float64Array(n),
    Xi = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    Xr[k] = ar[k] * P.wr[k] - ai[k] * P.wi[k];
    Xi[k] = ar[k] * P.wi[k] + ai[k] * P.wr[k];
  }
  return { re: Xr, im: Xi };
}

/** Forward DFT of any length. Inputs are not modified. */
function fft(re, im) {
  const n = re.length;
  if (!im) im = new Float64Array(n);
  if (isPow2(n)) {
    const r = Float64Array.from(re),
      i = Float64Array.from(im);
    fftPow2InPlace(r, i);
    return { re: r, im: i };
  }
  return bluestein(re, im);
}
/** Inverse DFT with 1/N normalisation. */
function ifft(re, im) {
  const n = re.length,
    ci = new Float64Array(n);
  for (let i = 0; i < n; i++) ci[i] = -im[i];
  const R = fft(re, ci);
  for (let i = 0; i < n; i++) {
    R.re[i] /= n;
    R.im[i] = -R.im[i] / n;
  }
  return R;
}
/** Direct O(N^2) DFT — reference for tests only. */
function dftNaive(re, im) {
  const n = re.length,
    Xr = new Float64Array(n),
    Xi = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let sr = 0,
      si = 0;
    for (let t = 0; t < n; t++) {
      const a = (-TAU * ((k * t) % n)) / n,
        c = Math.cos(a),
        s = Math.sin(a);
      sr += re[t] * c - (im ? im[t] : 0) * s;
      si += re[t] * s + (im ? im[t] : 0) * c;
    }
    Xr[k] = sr;
    Xi[k] = si;
  }
  return { re: Xr, im: Xi };
}

/** FFT of a real signal x (length N) zero-padded to nfft >= N. */
function fftReal(x, nfft) {
  nfft = nfft || x.length;
  if (nfft < x.length) throw new Error("FFT length must be >= signal length");
  const r = new Float64Array(nfft);
  r.set(x);
  return fft(r, new Float64Array(nfft));
}

/* ---------------- frequency axis and amplitude ---------------- */
const binFreq = (k, fs, nfft) => (k * fs) / nfft;

/** Single-sided amplitude spectrum, k = 0..floor(nfft/2).
      A[k] = c_k |X[k]| / (Nsig * CG), c_k = 1 for DC and Nyquist, 2 otherwise.
      Nsig = number of real samples (NOT the padded FFT length), CG = mean(window). */
function singleSidedAmp(Xre, Xim, nsig, cg) {
  const nfft = Xre.length,
    K = Math.floor(nfft / 2) + 1,
    A = new Float64Array(K);
  const scale = 1 / (nsig * (cg || 1));
  for (let k = 0; k < K; k++) {
    const edge = k === 0 || (nfft % 2 === 0 && k === nfft / 2);
    A[k] = (edge ? 1 : 2) * Math.hypot(Xre[k], Xim[k]) * scale;
  }
  return A;
}
const ampDb = (a) => 20 * Math.log10(a); // amplitude ratio
const powDb = (p) => 10 * Math.log10(p); // power / energy ratio

/* ---------------- frequency mask  Y[k] = M[k] X[k] ----------------
     An edit op: {gain g, f1, f2 (Hz), shape:'hard'|'smooth', width W (Hz)}
     weight w(f) = 1 inside [f1,f2]; smooth: raised-cosine ramp of width W just
     outside each edge; 0 elsewhere.  Gain of the op: 1 + (g - 1) w(f).
     Several ops multiply. The mask is evaluated on |f| so M[N-k] = M[k]. */
function bandWeight(f, op, tol) {
  tol = tol || 0;
  if (f >= op.f1 - tol && f <= op.f2 + tol) return 1;
  if (op.shape === "smooth" && op.width > 0) {
    const W = op.width;
    if (f < op.f1 && f > op.f1 - W)
      return 0.5 * (1 - Math.cos((Math.PI * (f - (op.f1 - W))) / W));
    if (f > op.f2 && f < op.f2 + W)
      return 0.5 * (1 + Math.cos((Math.PI * (f - op.f2)) / W));
  }
  return 0;
}
function maskGainAt(f, ops, tol) {
  let g = 1;
  for (const op of ops) g *= 1 + (op.gain - 1) * bandWeight(f, op, tol);
  return g;
}
/** Half mask G[k], k = 0..floor(nfft/2) (real, non-negative). */
function buildHalfMask(ops, nfft, fs) {
  const K = Math.floor(nfft / 2) + 1,
    G = new Float64Array(K),
    df = fs / nfft;
  const tol = 1e-9 * df;
  for (let k = 0; k < K; k++) G[k] = maskGainAt(k * df, ops, tol);
  return G;
}
/** Full two-sided mask: M[k] = G[k] for k <= nfft/2, M[k] = G[nfft-k] otherwise. */
function fullMask(G, nfft) {
  const M = new Float64Array(nfft);
  for (let k = 0; k < nfft; k++) M[k] = G[k <= nfft / 2 ? k : nfft - k];
  return M;
}
/** Y = M .* X, applied to both the positive bin k and its mirror N-k. */
function applyHalfMask(Xre, Xim, G) {
  const nfft = Xre.length,
    Yr = new Float64Array(nfft),
    Yi = new Float64Array(nfft);
  for (let k = 0; k < nfft; k++) {
    const g = G[k <= nfft / 2 ? k : nfft - k];
    Yr[k] = Xre[k] * g;
    Yi[k] = Xim[k] * g;
  }
  return { re: Yr, im: Yi };
}
/** Bin indices (positive side) covered by [f1,f2], inclusive. */
function binsInRange(f1, f2, fs, nfft) {
  const df = fs / nfft,
    tol = 1e-9 * df,
    K = Math.floor(nfft / 2);
  let k1 = Math.ceil((f1 - tol) / df),
    k2 = Math.floor((f2 + tol) / df);
  k1 = Math.max(0, k1);
  k2 = Math.min(K, k2);
  return { k1, k2, count: Math.max(0, k2 - k1 + 1) };
}
/** Largest |X[k] - conj(X[N-k])| : 0 for a real-valued time signal. */
function conjSymmetryError(Xre, Xim) {
  const n = Xre.length;
  let e = 0;
  for (let k = 1; k < n; k++)
    e = Math.max(e, Math.hypot(Xre[k] - Xre[n - k], Xim[k] + Xim[n - k]));
  return Math.max(e, Math.abs(Xim[0]), n % 2 === 0 ? Math.abs(Xim[n / 2]) : 0);
}

/** Complete FFT edit: x (length N) -> X (nfft) -> Y = M X -> y = first N samples of IFFT(Y). */
function fftEdit(x, fs, nfft, ops, Xcached) {
  const N = x.length;
  const X = Xcached || fftReal(x, nfft);
  const G = buildHalfMask(ops, nfft, fs);
  const Y = applyHalfMask(X.re, X.im, G);
  const yc = ifft(Y.re, Y.im);
  const y = yc.re.slice(0, N);
  let maxImag = 0,
    tailEnergy = 0;
  for (let i = 0; i < nfft; i++)
    maxImag = Math.max(maxImag, Math.abs(yc.im[i]));
  for (let i = N; i < nfft; i++) tailEnergy += yc.re[i] * yc.re[i];
  return { X, G, Y, y, maxImag, tailEnergy };
}

/* ---------------- windows ---------------- */
// Periodic (DFT-even) windows, n = 0..L-1. Matches MATLAB hann(L,'periodic') etc.
const WINDOWS = {
  rect: () => 1,
  hann: (n, L) => 0.5 - 0.5 * Math.cos((TAU * n) / L),
  hamming: (n, L) => 0.54 - 0.46 * Math.cos((TAU * n) / L),
  blackman: (n, L) =>
    0.42 - 0.5 * Math.cos((TAU * n) / L) + 0.08 * Math.cos((2 * TAU * n) / L),
};
function makeWindow(type, L) {
  const f = WINDOWS[type];
  if (!f) throw new Error("Unknown window " + type);
  const w = new Float64Array(L);
  for (let n = 0; n < L; n++) w[n] = f(n, L);
  return w;
}
const coherentGain = (w) => w.reduce((a, b) => a + b, 0) / w.length;

/* ---------------- STFT / ISTFT ----------------
     Padding: Pf = L - H zeros in front, so that every original sample is
     covered by the same number of frames as an interior sample.
     Frame m covers padded samples [mH, mH + L).  M = floor((Pf + N - 1)/H) + 1.
     Analysis:  S[m,k] = FFT_nfft( w[n] xp[mH + n] )
     Synthesis (weighted overlap-add, least-squares ISTFT):
        y[n] = sum_m w[n - mH] ifft(S'[m])[n - mH] / D[n],  D[n] = sum_m w^2[n - mH]
     Unedited: y = x exactly whenever D[n] > 0 for every original sample (NOLA). */
function stftPlan(N, fs, cfg) {
  const L = cfg.L | 0,
    H = cfg.H | 0,
    nfft = cfg.nfft | 0,
    win = cfg.win || "hann";
  const errors = [];
  if (!(L >= 16)) errors.push("Window length L must be at least 16 samples.");
  if (!(H >= 1)) errors.push("Hop size H must be at least 1 sample.");
  if (H > L)
    errors.push(
      "Hop size H must not exceed the window length L (gaps between frames).",
    );
  if (!isPow2(nfft)) errors.push("FFT size must be a power of two.");
  if (nfft < L)
    errors.push(
      "FFT size must be >= window length L (otherwise frames are truncated).",
    );
  if (L > N) errors.push("Window length L exceeds the signal length.");
  if (errors.length) return { ok: false, errors };
  const w = makeWindow(win, L);
  const Pf = L - H;
  const M = Math.floor((Pf + N - 1) / H) + 1;
  const Lp = (M - 1) * H + L;
  const D = new Float64Array(Lp);
  for (let m = 0; m < M; m++) {
    const o = m * H;
    for (let n = 0; n < L; n++) D[o + n] += w[n] * w[n];
  }
  let dmin = Infinity,
    dmax = 0;
  for (let n = Pf; n < Pf + N; n++) {
    dmin = Math.min(dmin, D[n]);
    dmax = Math.max(dmax, D[n]);
  }
  if (!(dmin > 1e-10 * dmax)) {
    return {
      ok: false,
      errors: [
        "NOLA condition fails: sum of squared windows reaches zero (min " +
          dmin.toExponential(2) +
          "). This window/hop pair cannot reconstruct the signal. Use a smaller hop.",
      ],
    };
  }
  const K = nfft / 2 + 1;
  const frameCenters = new Float64Array(M); // seconds, in original time
  for (let m = 0; m < M; m++) frameCenters[m] = (m * H + L / 2 - Pf) / fs;
  return {
    ok: true,
    N,
    fs,
    L,
    H,
    nfft,
    win,
    w,
    Pf,
    M,
    Lp,
    K,
    D,
    dmin,
    dmax,
    cg: coherentGain(w),
    sumW: w.reduce((a, b) => a + b, 0),
    frameCenters,
    cola: dmax - dmin <= 1e-9 * dmax,
  };
}
/** Returns half spectra: re/im Float64Array of size M*K (frame-major). */
function stft(x, P) {
  const { M, K, L, H, nfft, Pf, w } = P;
  const Sre = new Float64Array(M * K),
    Sim = new Float64Array(M * K);
  const fr = new Float64Array(nfft),
    fi = new Float64Array(nfft);
  for (let m = 0; m < M; m++) {
    fr.fill(0);
    fi.fill(0);
    const o = m * H - Pf; // index into the unpadded x
    for (let n = 0; n < L; n++) {
      const i = o + n;
      fr[n] = i >= 0 && i < x.length ? x[i] * w[n] : 0;
    }
    fftPow2InPlace(fr, fi);
    Sre.set(fr.subarray(0, K), m * K);
    Sim.set(fi.subarray(0, K), m * K);
  }
  return { re: Sre, im: Sim };
}
/** Inverse STFT with optional real gain mask G (size M*K). Negative-frequency
      bins are rebuilt as conjugates: S[N-k] = conj(S[k]) — the same gain is
      therefore applied to k and N-k and every frame stays real. */
function istft(S, P, G) {
  const { M, K, L, H, nfft, Pf, w, D, N } = P;
  const yp = new Float64Array(P.Lp);
  const fr = new Float64Array(nfft),
    fi = new Float64Array(nfft);
  let maxImag = 0;
  for (let m = 0; m < M; m++) {
    const b = m * K;
    for (let k = 0; k < K; k++) {
      const g = G ? G[b + k] : 1;
      fr[k] = S.re[b + k] * g;
      fi[k] = S.im[b + k] * g;
    }
    fi[0] = 0;
    fi[K - 1] = 0; // DC and Nyquist of a real frame are real
    for (let k = 1; k < K - 1; k++) {
      fr[nfft - k] = fr[k];
      fi[nfft - k] = -fi[k];
    }
    ifftPow2InPlace(fr, fi);
    for (let n = 0; n < nfft; n++) maxImag = Math.max(maxImag, Math.abs(fi[n]));
    const o = m * H;
    for (let n = 0; n < L; n++) yp[o + n] += w[n] * fr[n];
  }
  const y = new Float64Array(N);
  for (let n = 0; n < N; n++) y[n] = yp[Pf + n] / D[Pf + n];
  return { y, maxImag };
}
/** Time-frequency mask. op: {gain, t1, t2, f1, f2, shape, width (Hz), widthT (s)} */
function timeWeight(t, op) {
  if (t >= op.t1 - 1e-12 && t <= op.t2 + 1e-12) return 1;
  if (op.shape === "smooth" && op.widthT > 0) {
    const W = op.widthT;
    if (t < op.t1 && t > op.t1 - W)
      return 0.5 * (1 - Math.cos((Math.PI * (t - (op.t1 - W))) / W));
    if (t > op.t2 && t < op.t2 + W)
      return 0.5 * (1 + Math.cos((Math.PI * (t - op.t2)) / W));
  }
  return 0;
}
function buildTFMask(ops, P) {
  const { M, K, fs, nfft, frameCenters } = P,
    G = new Float64Array(M * K).fill(1);
  const df = fs / nfft,
    tol = 1e-9 * df;
  for (const op of ops) {
    const fop = { f1: op.f1, f2: op.f2, shape: op.shape, width: op.width };
    const wf = new Float64Array(K);
    for (let k = 0; k < K; k++) wf[k] = bandWeight(k * df, fop, tol);
    for (let m = 0; m < M; m++) {
      const wt = timeWeight(frameCenters[m], op);
      if (wt === 0) continue;
      const b = m * K;
      for (let k = 0; k < K; k++)
        if (wf[k]) G[b + k] *= 1 + (op.gain - 1) * wt * wf[k];
    }
  }
  return G;
}
/** Frames / bins touched by a TF op (hard region only). */
function tfRegion(op, P) {
  let m1 = -1,
    m2 = -1;
  for (let m = 0; m < P.M; m++)
    if (
      P.frameCenters[m] >= op.t1 - 1e-12 &&
      P.frameCenters[m] <= op.t2 + 1e-12
    ) {
      if (m1 < 0) m1 = m;
      m2 = m;
    }
  const b = binsInRange(op.f1, op.f2, P.fs, P.nfft);
  return {
    m1,
    m2,
    frames: m1 < 0 ? 0 : m2 - m1 + 1,
    k1: b.k1,
    k2: b.k2,
    bins: b.count,
  };
}
/** Energy sum |S|^2 over frames m1..m2 and bins k1..k2 (half spectrum). */
function tfEnergy(S, P, m1, m2, k1, k2) {
  let e = 0;
  for (let m = Math.max(0, m1); m <= Math.min(P.M - 1, m2); m++) {
    const b = m * P.K;
    for (let k = k1; k <= k2; k++)
      e += S.re[b + k] * S.re[b + k] + S.im[b + k] * S.im[b + k];
  }
  return e;
}

/* ---------------- metrics (definitions in the Verification panel) ---------------- */
function energy(x, a, b) {
  a = a || 0;
  b = b == null ? x.length : b;
  let e = 0;
  for (let i = a; i < b; i++) e += x[i] * x[i];
  return e;
}
function rms(x, a, b) {
  a = a || 0;
  b = b == null ? x.length : b;
  return b > a ? Math.sqrt(energy(x, a, b) / (b - a)) : 0;
}
function rmse(x, y, a, b) {
  a = a || 0;
  b = b == null ? Math.min(x.length, y.length) : b;
  let e = 0;
  for (let i = a; i < b; i++) {
    const d = x[i] - y[i];
    e += d * d;
  }
  return b > a ? Math.sqrt(e / (b - a)) : 0;
}
function maxAbsDiff(x, y, a, b) {
  a = a || 0;
  b = b == null ? Math.min(x.length, y.length) : b;
  let e = 0;
  for (let i = a; i < b; i++) e = Math.max(e, Math.abs(x[i] - y[i]));
  return e;
}
function peakAbs(x) {
  let p = 0;
  for (let i = 0; i < x.length; i++) {
    const v = Math.abs(x[i]);
    if (v > p) p = v;
  }
  return p;
}
/** Local maxima of an amplitude spectrum above relThresh * max (and absThresh). */
function findPeaks(A, fs, nfft, opt) {
  opt = opt || {};
  const rel = opt.relThresh == null ? 1e-3 : opt.relThresh,
    maxN = opt.maxPeaks || 8;
  let amax = 0;
  for (let k = 0; k < A.length; k++) amax = Math.max(amax, A[k]);
  const th = Math.max(amax * rel, opt.absThresh || 1e-9),
    out = [];
  for (let k = 0; k < A.length; k++) {
    const l = k > 0 ? A[k - 1] : -1,
      r = k < A.length - 1 ? A[k + 1] : -1;
    if (A[k] >= th && A[k] > l && A[k] >= r)
      out.push({ k, f: (k * fs) / nfft, a: A[k] });
  }
  out.sort((p, q) => q.a - p.a);
  return out.slice(0, maxN).sort((p, q) => p.f - q.f);
}

export {
  TAU,
  isPow2,
  nextPow2,
  fft,
  ifft,
  dftNaive,
  fftReal,
  fftPow2InPlace,
  ifftPow2InPlace,
  binFreq,
  singleSidedAmp,
  ampDb,
  powDb,
  bandWeight,
  maskGainAt,
  buildHalfMask,
  fullMask,
  applyHalfMask,
  binsInRange,
  conjSymmetryError,
  fftEdit,
  WINDOWS,
  makeWindow,
  coherentGain,
  stftPlan,
  stft,
  istft,
  timeWeight,
  buildTFMask,
  tfRegion,
  tfEnergy,
  energy,
  rms,
  rmse,
  maxAbsDiff,
  peakAbs,
  findPeaks,
};
