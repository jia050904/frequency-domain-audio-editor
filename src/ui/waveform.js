// Canvas rendering receives session state and callbacks explicitly.
export function createWaveform({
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
  position,
  fs3,
  drawTFOverlay,
}) {
  /* ======================================================================
     WAVEFORMS
     ====================================================================== */
  const WG = { L: 62, R: 22, T: 6, B: 24 };
  function waveRows() {
    return $("#showDiff").checked ? 3 : 2;
  }
  function wMap(W) {
    const pw = W - WG.L - WG.R,
      a = ST.tw.t0,
      b = ST.tw.t1;
    return {
      tx: (t) => WG.L + ((t - a) / (b - a)) * pw,
      xt: (x) => a + ((x - WG.L) / pw) * (b - a),
      pw,
    };
  }
  function drawWaveRow(ctx, x, fs, M, yc, hh, scale, color) {
    const a = ST.tw.t0,
      b = ST.tw.t1,
      n0 = Math.max(0, Math.floor(a * fs)),
      n1 = Math.min(x.length - 1, Math.ceil(b * fs));
    const spp = (n1 - n0) / M.pw,
      yv = (v) => yc - (v / scale) * hh;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (spp <= 1.5) {
      for (let n = n0; n <= n1; n++) {
        const X = M.tx(n / fs),
          Y = yv(x[n]);
        n === n0 ? ctx.moveTo(X, Y) : ctx.lineTo(X, Y);
      }
      ctx.stroke();
      if (spp < 0.25) {
        ctx.fillStyle = color;
        for (let n = n0; n <= n1; n++) {
          ctx.beginPath();
          ctx.arc(M.tx(n / fs), yv(x[n]), 1.8, 0, 7);
          ctx.fill();
        }
      }
    } else {
      for (let px = 0; px < M.pw; px++) {
        const sa = n0 + Math.floor(px * spp),
          sb = Math.min(n1, n0 + Math.floor((px + 1) * spp));
        let lo = Infinity,
          hi = -Infinity;
        for (let n = sa; n <= sb; n++) {
          if (x[n] < lo) lo = x[n];
          if (x[n] > hi) hi = x[n];
        }
        const X = WG.L + px + 0.5;
        ctx.moveTo(X, yv(hi));
        ctx.lineTo(X, yv(lo) + 0.01);
      }
      ctx.stroke();
    }
  }
  function drawWave() {
    const cv = $("#wv"),
      { ctx, W, H } = fitCanvas(cv),
      s = ST.s;
    ctx.clearRect(0, 0, W, H);
    if (!s) return;
    const M = wMap(W),
      rows = waveRows(),
      rh = (H - WG.T - WG.B) / rows,
      y = C.output(s);
    const sc = niceCeil(Math.max(D.peakAbs(s.x), D.peakAbs(y), 1e-12));
    let dsc = 1,
      diff = null;
    if (rows === 3) {
      diff = new Float64Array(s.N);
      for (let i = 0; i < s.N; i++) diff[i] = y[i] - s.x[i];
      dsc = niceCeil(Math.max(D.peakAbs(diff), 1e-15));
    }
    $("#waveScale").textContent =
      `same amplitude scale ±${fe(sc, 3)}` +
      (rows === 3 ? ` · difference ±${fe(dsc, 3)}` : "");
    const defs = [
      [s.x, "Original", AU.which === "A" ? COL.cool : COL.cool2, sc],
      [y, "Edited", AU.which === "B" ? COL.acc : "rgba(166,85,83,.55)", sc],
    ];
    if (rows === 3)
      defs.push([diff, "Difference (edited − original)", COL.ink, dsc]);
    defs.forEach(([arr, lab, c, scale], i) => {
      const top = WG.T + i * rh,
        yc = top + rh / 2,
        hh = rh / 2 - 4;
      ctx.strokeStyle = COL.line;
      ctx.beginPath();
      ctx.moveTo(WG.L, Math.round(yc) + 0.5);
      ctx.lineTo(W - WG.R, Math.round(yc) + 0.5);
      ctx.stroke();
      if (i) {
        ctx.strokeStyle = COL.line2;
        ctx.beginPath();
        ctx.moveTo(WG.L, Math.round(top) + 0.5);
        ctx.lineTo(W - WG.R, Math.round(top) + 0.5);
        ctx.stroke();
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(WG.L, top, W - WG.L - WG.R, rh);
      ctx.clip();
      if (i === 1 && ST.tab === "editor" && !ST.hasEdit) {
        ctx.font = FONT(560, 12);
        ctx.fillStyle = COL.ink3;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("No edit yet", (WG.L + W - WG.R) / 2, yc);
      } else drawWaveRow(ctx, arr, s.fs, M, yc, hh, scale, c);
      ctx.restore();
      ctx.font = FONT(600, 11);
      ctx.fillStyle = i === 1 ? COL.acc : i === 0 ? COL.cool : COL.ink;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(lab.split(" ")[0], WG.L - 8, yc);
    });
    ctx.font = FONT(560, 10.5);
    ctx.fillStyle = COL.ink2;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const st = niceStep(ST.tw.t1 - ST.tw.t0, Math.max(4, M.pw / 100)),
      yb = H - WG.B;
    ctx.strokeStyle = COL.ink;
    ctx.beginPath();
    ctx.moveTo(WG.L, yb + 0.5);
    ctx.lineTo(W - WG.R, yb + 0.5);
    ctx.stroke();
    for (let t = Math.ceil(ST.tw.t0 / st) * st; t <= ST.tw.t1 + 1e-9; t += st) {
      const x = Math.round(M.tx(t)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, yb);
      ctx.lineTo(x, yb + 4);
      ctx.stroke();
      ctx.fillText(tickLabel(t, st), x, yb + 6);
    }
    ctx.textAlign = "right";
    ctx.font = FONT(600, 10.5);
    ctx.fillText("Time (s)", WG.L - 10, yb + 6);
    drawWaveOverlay();
  }
  function drawWaveOverlay() {
    const cv = $("#wvo"),
      { ctx, W, H } = fitCanvas(cv),
      s = ST.s;
    ctx.clearRect(0, 0, W, H);
    if (!s) return;
    const M = wMap(W),
      yb = H - WG.B;
    ctx.save();
    ctx.beginPath();
    ctx.rect(WG.L, 0, W - WG.L - WG.R, H);
    ctx.clip();
    if (ST.domain === "stft" && ST.selMade.stft) {
      const r = ST.selTF,
        a = M.tx(r.t1),
        b = M.tx(r.t2);
      ctx.fillStyle = "rgba(166,85,83,.09)";
      ctx.fillRect(a, WG.T, b - a, yb - WG.T);
    }
    if (ST.region) {
      const a = M.tx(ST.region.t0),
        b = M.tx(ST.region.t1);
      ctx.fillStyle = "rgba(31,30,35,.07)";
      ctx.fillRect(a, WG.T, b - a, yb - WG.T);
      ctx.fillStyle = COL.ink;
      ctx.fillRect(a, WG.T, 1, yb - WG.T);
      ctx.fillRect(b - 1, WG.T, 1, yb - WG.T);
    }
    const p = position(),
      x = M.tx(p);
    ctx.fillStyle = AU.which === "B" ? COL.acc : COL.cool;
    ctx.fillRect(Math.round(x) - 0.5, 0, 2, yb);
    ctx.beginPath();
    ctx.moveTo(x - 5, 0);
    ctx.lineTo(x + 6, 0);
    ctx.lineTo(x + 0.5, 7);
    ctx.fill();
    const h = ST.hover;
    if (h && h.where === "wave") {
      ctx.strokeStyle = COL.ink3;
      ctx.setLineDash([1, 3]);
      ctx.beginPath();
      ctx.moveTo(h.x + 0.5, WG.T);
      ctx.lineTo(h.x + 0.5, yb);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = COL.ink;
      ctx.font = FONT(600, 10.5);
      ctx.textAlign = "left";
      ctx.fillText(fs3(M.xt(h.x)), h.x + 6, yb - 8);
    }
    ctx.restore();
    if (ST.domain === "stft" && AU.playing) drawTFOverlay();
  }

  return { wMap, drawWave, drawWaveOverlay };
}
