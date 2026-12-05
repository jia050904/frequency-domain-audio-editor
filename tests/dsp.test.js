import test from "node:test";
import assert from "node:assert/strict";
import * as D from "../src/dsp.js";
import * as C from "../src/core.js";
import * as S from "../src/signals.js";
import * as W from "../src/wav.js";

for (const n of [1, 8, 17, 63, 128]) {
  test(`FFT agrees with direct DFT and reconstructs a complex signal (N=${n})`, () => {
    const re = Float64Array.from({ length: n }, (_, i) => Math.sin(i * 0.7));
    const im = Float64Array.from(
      { length: n },
      (_, i) => Math.cos(i * 0.3) * 0.2,
    );
    const x = D.fft(re, im),
      reference = D.dftNaive(re, im),
      y = D.ifft(x.re, x.im);
    assert.ok(D.maxAbsDiff(x.re, reference.re) < 1e-10);
    assert.ok(D.maxAbsDiff(x.im, reference.im) < 1e-10);
    assert.ok(D.maxAbsDiff(y.re, re) < 1e-12);
    assert.ok(D.maxAbsDiff(y.im, im) < 1e-12);
  });
}
for (const id of ["E1", "E2"]) {
  test(`${id} reproduces its closed-form target`, () => {
    const e = S.EXPERIMENTS[id],
      g = S.generate(e.signal);
    const s = C.newSession(g.x, g.fs, { expId: id });
    s.fftOps = structuredClone(e.ops);
    C.applyFFT(s);
    assert.ok(D.rmse(C.output(s), S.experimentTarget(id)) < 1e-10);
    assert.ok(s.fftRes.maxImag < 1e-10);
  });
}
test("STFT overlap-add reconstructs the signal and rejects a NOLA failure", () => {
  const g = S.generate("T1");
  const p = D.stftPlan(g.N, g.fs, { L: 1024, H: 256, nfft: 2048, win: "hann" });
  assert.equal(p.ok, true);
  assert.ok(D.maxAbsDiff(D.istft(D.stft(g.x, p), p).y, g.x) < 1e-12);
  assert.equal(
    D.stftPlan(g.N, g.fs, { L: 1024, H: 1024, nfft: 1024, win: "hann" }).ok,
    false,
  );
});
test("E3 removes localized interference while preserving the wanted note", () => {
  const e = S.EXPERIMENTS.E3,
    g = S.generate(e.signal),
    s = C.newSession(g.x, g.fs, { expId: "E3" });
  s.domain = "stft";
  s.stftOps = structuredClone(e.ops);
  C.setupSTFT(s, e.stft);
  C.applySTFT(s);
  const y = C.output(s),
    target = S.experimentTarget("E3");
  assert.ok(
    D.rmse(y, target, Math.round(2.2 * g.fs), Math.round(3.8 * g.fs)) < 0.01,
  );
  assert.ok(
    D.maxAbsDiff(y, g.x, Math.round(0.6 * g.fs), Math.round(1.4 * g.fs)) <
      1e-10,
  );
});
test("E4 leakage measurements agree with independent closed-form theory", () => {
  const e = S.EXPERIMENTS.E4,
    g = S.generate(e.signal),
    s = C.newSession(g.x, g.fs, { expId: "E4" });
  s.fftOps = structuredClone(e.ops);
  C.applyFFT(s);
  const theory = S.leakageTheory(0.5, 1000.5, g.fs, g.N, 1000, 1001);
  assert.ok(
    Math.abs(D.energy(C.output(s)) / D.energy(g.x) - theory.ratio) < 1e-10,
  );
});
for (const kind of ["pcm16", "float32"]) {
  test(`WAV ${kind} round trip preserves sample rate and samples`, () => {
    const x = Float64Array.of(-0.8, -0.25, 0, 0.25, 0.8),
      encoded = W.encode(x, 22050, kind);
    const decoded = W.parse(encoded.buffer);
    assert.equal(decoded.fs, 22050);
    assert.equal(decoded.channels.length, 1);
    assert.ok(
      D.maxAbsDiff(x, decoded.channels[0]) <
        (kind === "pcm16" ? 1 / 32768 : 1e-7),
    );
    assert.equal(encoded.clipped, 0);
  });
}
test("PCM clipping is counted and malformed WAV is rejected", () => {
  assert.equal(W.encode(Float64Array.of(-2, 2), 16000, "pcm16").clipped, 2);
  assert.throws(() => W.parse(new ArrayBuffer(12)), /RIFF/);
});
