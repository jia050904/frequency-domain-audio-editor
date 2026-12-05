import * as D from "../dsp.js";
import * as C from "../core.js";
import { mmss } from "../ui/format.js";

export function createPlayer({
  ST,
  $,
  $$,
  drawWave,
  drawWaveOverlay,
  renderBanner,
}) {
  /* ======================================================================
     AUDIO ENGINE — two sources started together, A/B by gain crossfade.
     One common gain for both; no per-signal normalisation.
     ====================================================================== */
  const AU = {
    ctx: null,
    master: null,
    gA: null,
    gB: null,
    src: [],
    bufA: null,
    bufB: null,
    dirty: true,
    playing: false,
    t0: 0,
    off: 0,
    pos: 0,
    which: "A",
    token: 0,
    resampled: false,
    playGain: 1,
    abT: 0,
    abBase: "A",
  };
  function ensureCtx() {
    if (AU.ctx) return AU.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    AU.ctx = new AC();
    AU.master = AU.ctx.createGain();
    AU.master.connect(AU.ctx.destination);
    AU.gA = AU.ctx.createGain();
    AU.gB = AU.ctx.createGain();
    AU.gA.connect(AU.master);
    AU.gB.connect(AU.master);
    AU.gA.gain.value = AU.which === "A" ? 1 : 0;
    AU.gB.gain.value = AU.which === "B" ? 1 : 0;
    setVolume();
    return AU.ctx;
  }
  function playbackGain() {
    const s = ST.s;
    if (!s) return 1;
    const p = Math.max(D.peakAbs(s.x), D.peakAbs(C.output(s)));
    return $("#safeGain").checked && p > 1 ? 1 / p : 1;
  }
  function makeBuffer(x, fs, g) {
    const ctx = AU.ctx;
    try {
      const b = ctx.createBuffer(1, x.length, fs),
        d = b.getChannelData(0);
      for (let i = 0; i < x.length; i++) d[i] = x[i] * g;
      AU.resampled = false;
      return b;
    } catch (e) {
      // sample rate not accepted: linear resample for playback only
      const r = ctx.sampleRate,
        n = Math.round((x.length * r) / fs),
        b = ctx.createBuffer(1, n, r),
        d = b.getChannelData(0);
      for (let i = 0; i < n; i++) {
        const t = (i * fs) / r,
          k = Math.floor(t),
          u = t - k;
        d[i] = g * ((x[k] || 0) * (1 - u) + (x[k + 1] || 0) * u);
      }
      AU.resampled = true;
      return b;
    }
  }
  function buildBuffers() {
    if (!AU.ctx || !ST.s) return;
    AU.playGain = playbackGain();
    AU.bufA = makeBuffer(ST.s.x, ST.s.fs, AU.playGain);
    AU.bufB = makeBuffer(C.output(ST.s), ST.s.fs, AU.playGain);
    AU.dirty = false;
    updateGainNote();
  }
  function duration() {
    return ST.s ? ST.s.N / ST.s.fs : 0;
  }
  function loopRegion() {
    if (!$("#loop").checked) return null;
    if (ST.region && ST.region.t1 - ST.region.t0 > 0.01)
      return { a: ST.region.t0, b: ST.region.t1 };
    return { a: 0, b: duration() };
  }
  function position() {
    if (!AU.playing) return AU.pos;
    let p = AU.off + (AU.ctx.currentTime - AU.t0);
    const lr = loopRegion();
    if (lr && p > lr.b) p = lr.a + ((p - lr.a) % (lr.b - lr.a));
    return Math.max(0, Math.min(duration(), p));
  }
  function stopSources() {
    AU.token++;
    for (const s of AU.src) {
      try {
        s.stop();
      } catch (e) {}
      s.disconnect();
    }
    AU.src = [];
  }
  function play(from) {
    if (!ST.s) return;
    ensureCtx();
    if (AU.ctx.state === "suspended") AU.ctx.resume();
    if (AU.dirty) buildBuffers();
    stopSources();
    let off = from == null ? AU.pos : from;
    if (off >= duration() - 1e-3) off = 0;
    const lr = loopRegion();
    if (lr && (off < lr.a || off >= lr.b)) off = lr.a;
    const when = AU.ctx.currentTime + 0.03,
      tok = AU.token;
    [
      [AU.bufA, AU.gA],
      [AU.bufB, AU.gB],
    ].forEach(([b, g], i) => {
      const s = AU.ctx.createBufferSource();
      s.buffer = b;
      s.connect(g);
      if (lr) {
        s.loop = true;
        s.loopStart = lr.a;
        s.loopEnd = lr.b;
      }
      if (i === 0)
        s.onended = () => {
          if (tok === AU.token && AU.playing) {
            AU.playing = false;
            AU.pos = 0;
            updateTransport();
            drawWaveOverlay();
          }
        };
      s.start(when, off);
      AU.src.push(s);
    });
    AU.t0 = when;
    AU.off = off;
    AU.playing = true;
    AU.abBase = AU.which;
    AU.abT = when - (abPeriod().perPass ? off - (lr ? lr.a : 0) : 0);
    updateTransport();
    tick();
  }
  /* Auto A/B period: one full pass for short clips (E1, E2, E4 are 1 s long), else 2 s. */
  function abPeriod() {
    const lr = loopRegion(),
      span = lr ? lr.b - lr.a : duration();
    return span <= 2.5
      ? { per: span, perPass: true }
      : { per: 2, perPass: false };
  }
  /* Play button for one version: start it, switch to it while playing (sample-synchronous), or pause it. */
  function playWhich(w) {
    if (!ST.s) return;
    if (w === "A") AU.listened = true;
    if (AU.playing && AU.which === w) pause();
    else if (AU.playing) setAB(w);
    else {
      setAB(w);
      play();
    }
    if (ST.exp || ST.s.meta.kind === "sample") renderBanner();
  }
  function showNP() {
    const w = AU.which;
    $$("#ab .pbtn, #demoBar .pbtn").forEach((x) => {
      x.classList.toggle("on", x.dataset.ab === w);
      x.classList.toggle("playing", AU.playing && x.dataset.ab === w);
    });
  }
  function pause() {
    if (!AU.playing) return;
    AU.pos = position();
    AU.playing = false;
    stopSources();
    updateTransport();
    drawWaveOverlay();
  }
  function togglePlay() {
    AU.playing ? pause() : play();
  }
  function seek(t) {
    t = Math.max(0, Math.min(duration(), t));
    if (AU.playing) play(t);
    else {
      AU.pos = t;
      updateTransport();
      drawWaveOverlay();
    }
  }
  function setAB(w, fromAuto) {
    if (AU.which === w) return;
    AU.which = w;
    if (!fromAuto) {
      AU.abBase = w;
      if (AU.ctx) {
        const lr = loopRegion();
        AU.abT =
          AU.ctx.currentTime -
          (AU.playing && abPeriod().perPass ? position() - (lr ? lr.a : 0) : 0);
      }
    }
    showNP(false);
    $("#prog").classList.toggle("b", w === "B");
    if (AU.ctx) {
      const t = AU.ctx.currentTime;
      AU.gA.gain.setTargetAtTime(w === "A" ? 1 : 0, t, 0.004);
      AU.gB.gain.setTargetAtTime(w === "B" ? 1 : 0, t, 0.004);
    }
    drawWave();
  }
  function setVolume() {
    const v = +$("#vol").value;
    $("#volDb").textContent =
      v > 0 ? (20 * Math.log10(v)).toFixed(1).replace("-", "−") + " dB" : "−∞";
    if (AU.master) AU.master.gain.setTargetAtTime(v, AU.ctx.currentTime, 0.01);
  }
  function audioChanged() {
    AU.dirty = true;
    updateGainNote();
    if (AU.ctx) {
      const was = AU.playing,
        p = position();
      buildBuffers();
      if (was) play(p);
    }
  }
  function updateTransport() {
    const p = position(),
      T = duration(),
      f = T > 0 ? p / T : 0;
    showNP(false);
    $("#time").textContent = mmss(p) + " / " + mmss(T);
    $("#prog .fill").style.width = f * 100 + "%";
    $("#prog .knob").style.left = f * 100 + "%";
    const mk = $("#prog .mark");
    if (ST.region && T > 0) {
      mk.style.display = "block";
      mk.style.left = (ST.region.t0 / T) * 100 + "%";
      mk.style.width = ((ST.region.t1 - ST.region.t0) / T) * 100 + "%";
    } else mk.style.display = "none";
  }
  function tick() {
    if (!AU.playing) return;
    if ($("#autoAB").checked) {
      const k = Math.floor(
          (AU.ctx.currentTime - AU.abT) / abPeriod().per + 1e-6,
        ),
        other = AU.abBase === "A" ? "B" : "A",
        want = k % 2 ? other : AU.abBase;
      if (want !== AU.which) setAB(want, true);
    }
    updateTransport();
    drawWaveOverlay();
    requestAnimationFrame(tick);
  }
  function updateGainNote() {
    if (!ST.s) return;
    const px = D.peakAbs(ST.s.x),
      py = D.peakAbs(C.output(ST.s)),
      p = Math.max(px, py),
      safe = $("#safeGain").checked;
    const g = safe && p > 1 ? 1 / p : 1;
    let t = `Peak original ${px.toFixed(4)}, peak edited ${py.toFixed(4)}. Playback gain ${g === 1 ? "1 (0 dB)" : g.toFixed(4) + " (" + (20 * Math.log10(g)).toFixed(2) + " dB)"}, the same for both, so loudness differences are real.`;
    if (!safe && p > 1)
      t += " Warning: the edited signal exceeds 1.0 and will clip on playback.";
    if (AU.resampled)
      t += " This sample rate was linearly resampled for playback only.";
    $("#gainNote").textContent = t;
    $("#gainNote").className = "note" + (!safe && p > 1 ? " warn" : "");
  }

  return {
    AU,
    ensureCtx,
    playbackGain,
    makeBuffer,
    buildBuffers,
    duration,
    loopRegion,
    position,
    stopSources,
    play,
    abPeriod,
    playWhich,
    showNP,
    pause,
    togglePlay,
    seek,
    setAB,
    setVolume,
    audioChanged,
    updateTransport,
    tick,
    updateGainNote,
  };
}
