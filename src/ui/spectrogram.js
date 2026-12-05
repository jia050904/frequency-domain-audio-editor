// Canvas rendering receives session state and callbacks explicitly.
export function createSpectrogram({
  ST,
  $,
  fitCanvas,
  FONT,
  COL,
  niceStep,
  tickLabel,
  position,
  hz,
  tag,
  getDrag,
  C,
  fs3,
  fHz,
  fdb,
  fe,
  RM,
  scanFlash,
  drawOverlay,
  SG_,
  drawEnvelope,
}) {
  /* ======================================================================
     SPECTROGRAM EDITOR (STFT)
     ====================================================================== */
  const TG = { L: 62, R: 74, T: 20, B: 40 };
  const CMAP = (() => {
    // paper -> pale blue -> slate -> ink (monotonic in lightness)
    const stops = [
      [0, [250, 249, 247]],
      [0.3, [205, 215, 229]],
      [0.55, [140, 157, 180]],
      [0.78, [79, 93, 117]],
      [1, [31, 30, 35]],
    ];
    const lut = new Uint8Array(256 * 3);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let j = 0;
      while (j < stops.length - 2 && t > stops[j + 1][0]) j++;
      const [ta, ca] = stops[j],
        [tb, cb] = stops[j + 1],
        u = (t - ta) / (tb - ta);
      for (let c = 0; c < 3; c++)
        lut[i * 3 + c] = Math.round(ca[c] + (cb[c] - ca[c]) * u);
    }
    return lut;
  })();
  function tfMap(W, H) {
    const s = ST.s,
      P = s.stft.P,
      pw = W - TG.L - TG.R,
      ph = H - TG.T - TG.B,
      T = s.N / s.fs,
      fmax = ST.view.tfFmax;
    return {
      tx: (t) => TG.L + (t / T) * pw,
      xt: (x) => ((x - TG.L) / pw) * T,
      fy: (f) => TG.T + ph - (f / fmax) * ph,
      yf: (y) => ((TG.T + ph - y) / ph) * fmax,
      pw,
      ph,
      T,
      fmax,
      P,
    };
  }
  function tfKind() {
    return $("#showMask").checked ? "mask" : ST.view.tfView;
  }
  function tfImage(kind) {
    const s = ST.s,
      st = s.stft,
      P = st.P,
      df = s.fs / P.nfft,
      kTop = Math.min(P.K - 1, Math.ceil(ST.view.tfFmax / df));
    const key = kind + "|" + ST.view.tfRange + "|" + kTop + "|" + ST.ver;
    if (ST.img[kind] && ST.img[kind].key === key) return ST.img[kind];
    const cv = document.createElement("canvas");
    cv.width = P.M;
    cv.height = kTop + 1;
    const g = cv.getContext("2d"),
      im = g.createImageData(P.M, kTop + 1),
      px = im.data;
    const top = ST.disp.topDb,
      rng = ST.view.tfRange;
    for (let m = 0; m < P.M; m++) {
      for (let k = 0; k <= kTop; k++) {
        const o = ((kTop - k) * P.M + m) * 4,
          b = m * P.K + k;
        let r, gg, bb;
        if (kind === "mask") {
          const G = st.G ? st.G[b] : 1,
            db = G > 0 ? 20 * Math.log10(G) : -99,
            u = Math.max(-1, Math.min(1, db / 24));
          if (u < 0) {
            const a = -u;
            r = 250 + (166 - 250) * a;
            gg = 249 + (85 - 249) * a;
            bb = 247 + (83 - 247) * a;
          } else {
            r = 250 + (31 - 250) * u;
            gg = 249 + (30 - 249) * u;
            bb = 247 + (35 - 247) * u;
          }
        } else {
          const S = kind === "orig" ? st.S0 : st.S1,
            edge = k === 0 || k === P.K - 1;
          const a = ((edge ? 1 : 2) * Math.hypot(S.re[b], S.im[b])) / P.sumW,
            db = a > 0 ? 20 * Math.log10(a) : -999;
          const t = Math.max(0, Math.min(1, (db - (top - rng)) / rng)),
            i = Math.round(t * 255) * 3;
          r = CMAP[i];
          gg = CMAP[i + 1];
          bb = CMAP[i + 2];
        }
        px[o] = r;
        px[o + 1] = gg;
        px[o + 2] = bb;
        px[o + 3] = 255;
      }
    }
    g.putImageData(im, 0, 0);
    return (ST.img[kind] = { key, cv, kTop, df });
  }
  function drawTF() {
    const cv = $("#cv"),
      { ctx, W, H } = fitCanvas(cv),
      s = ST.s;
    ctx.clearRect(0, 0, W, H);
    if (!s || !s.stft || !s.stft.ok) {
      drawTFOverlay();
      return;
    }
    const M = tfMap(W, H),
      P = M.P,
      kind = tfKind(),
      im = tfImage(kind),
      x0 = TG.L,
      x1 = W - TG.R,
      y1 = TG.T + M.ph;
    const H2 = P.H / s.fs / 2,
      tA = P.frameCenters[0] - H2,
      tB = P.frameCenters[P.M - 1] + H2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, TG.T, x1 - x0, M.ph);
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      im.cv,
      M.tx(tA),
      M.fy((im.kTop + 0.5) * im.df),
      M.tx(tB) - M.tx(tA),
      M.fy(-0.5 * im.df) - M.fy((im.kTop + 0.5) * im.df),
    );
    ctx.restore();
    // axes
    ctx.font = FONT(560, 11);
    ctx.fillStyle = COL.ink2;
    ctx.strokeStyle = "rgba(31,30,35,.16)";
    ctx.lineWidth = 1;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    const fst = niceStep(M.fmax, Math.max(3, M.ph / 50));
    for (let f = 0; f <= M.fmax + 1e-9; f += fst) {
      const y = Math.round(M.fy(f)) + 0.5;
      ctx.fillText(tickLabel(f, fst), x0 - 8, y);
      ctx.beginPath();
      ctx.moveTo(x0 - 4, y);
      ctx.lineTo(x0, y);
      ctx.stroke();
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const tst = niceStep(M.T, Math.max(4, M.pw / 90));
    for (let t = 0; t <= M.T + 1e-9; t += tst) {
      const x = Math.round(M.tx(t)) + 0.5;
      ctx.fillText(tickLabel(t, tst), x, y1 + 7);
      ctx.beginPath();
      ctx.moveTo(x, y1);
      ctx.lineTo(x, y1 + 4);
      ctx.stroke();
    }
    ctx.strokeStyle = COL.ink;
    ctx.beginPath();
    ctx.moveTo(x0 + 0.5, TG.T);
    ctx.lineTo(x0 + 0.5, y1 + 0.5);
    ctx.lineTo(x1, y1 + 0.5);
    ctx.stroke();
    ctx.font = FONT(600, 10.5);
    ctx.textAlign = "right";
    ctx.fillText("Time (s)", x1, y1 + 23);
    ctx.save();
    ctx.translate(15, TG.T + M.ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillText("Frequency (Hz)", 0, 0);
    ctx.restore();
    // colour bar
    const bx = x1 + 16,
      bw = 10;
    if (kind === "mask") {
      for (let i = 0; i < M.ph; i++) {
        const u = 1 - (2 * i) / M.ph;
        let c;
        if (u < 0) {
          const a = -u;
          c = `rgb(${(250 + (166 - 250) * a) | 0},${(249 + (85 - 249) * a) | 0},${(247 + (83 - 247) * a) | 0})`;
        } else
          c = `rgb(${(250 + (31 - 250) * u) | 0},${(249 + (30 - 249) * u) | 0},${(247 + (35 - 247) * u) | 0})`;
        ctx.fillStyle = c;
        ctx.fillRect(bx, TG.T + i, bw, 1);
      }
      ctx.fillStyle = COL.ink2;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = FONT(560, 10);
      ctx.fillText("+24 dB", bx + bw + 4, TG.T + 4);
      ctx.fillText("×1", bx + bw + 4, TG.T + M.ph / 2);
      ctx.fillText("≤ −24", bx + bw + 4, y1 - 4);
    } else {
      const top = ST.disp.topDb,
        rng = ST.view.tfRange;
      for (let i = 0; i < M.ph; i++) {
        const j = Math.round((1 - i / M.ph) * 255) * 3;
        ctx.fillStyle = `rgb(${CMAP[j]},${CMAP[j + 1]},${CMAP[j + 2]})`;
        ctx.fillRect(bx, TG.T + i, bw, 1);
      }
      ctx.strokeStyle = COL.line2;
      ctx.strokeRect(bx + 0.5, TG.T + 0.5, bw, M.ph);
      ctx.fillStyle = COL.ink2;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = FONT(560, 10);
      for (let db = top; db >= top - rng; db -= 30)
        ctx.fillText(
          tickLabel(db, 1),
          bx + bw + 4,
          TG.T + ((top - db) / rng) * M.ph,
        );
      ctx.fillText("dB", bx + bw + 4, y1 + 12);
    }
    drawTFOverlay();
  }
  function drawTFOverlay() {
    const cv = $("#ov"),
      { ctx, W, H } = fitCanvas(cv),
      s = ST.s;
    ctx.clearRect(0, 0, W, H);
    if (!s || !s.stft || !s.stft.ok) {
      $("#readout").textContent = "";
      return;
    }
    const M = tfMap(W, H),
      r = ST.selTF,
      P = M.P,
      has = ST.selMade.stft;
    const xa = M.tx(r.t1),
      xb = M.tx(r.t2),
      ya = M.fy(r.f2),
      yb = M.fy(r.f1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(TG.L, TG.T, W - TG.L - TG.R, M.ph);
    ctx.clip();
    if (has) {
      ctx.fillStyle = "rgba(166,85,83,.12)";
      ctx.fillRect(xa, ya, xb - xa, yb - ya);
      ctx.strokeStyle = COL.acc;
      ctx.lineWidth = 2;
      ctx.strokeRect(xa, ya, xb - xa, yb - ya);
      if (ST.shape === "smooth") {
        const wf = +$("#wF").value || 0,
          wt = +$("#wT").value || 0;
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        ctx.strokeRect(
          M.tx(r.t1 - wt),
          M.fy(r.f2 + wf),
          M.tx(r.t2 + wt) - M.tx(r.t1 - wt),
          M.fy(r.f1 - wf) - M.fy(r.f2 + wf),
        );
        ctx.setLineDash([]);
      }
      ctx.fillStyle = COL.acc;
      for (const [x, y] of [
        [xa, ya],
        [xb, ya],
        [xa, yb],
        [xb, yb],
      ])
        ctx.fillRect(x - 3.5, y - 3.5, 7, 7);
    }
    drawGhosts(ctx, null, null, M);
    const p = position();
    ctx.strokeStyle = COL.ink;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(M.tx(p), TG.T);
    ctx.lineTo(M.tx(p), TG.T + M.ph);
    ctx.stroke();
    ctx.restore();
    ctx.font = FONT(650, 11);
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    const lbl = `${r.t1.toFixed(2)}–${r.t2.toFixed(2)} s · ${hz(r.f1)}–${hz(r.f2)} Hz`;
    if (has)
      tag(
        ctx,
        lbl,
        Math.max(
          TG.L + 6,
          Math.min(W - TG.R - ctx.measureText(lbl).width - 8, xa + 6),
        ),
        Math.max(TG.T + 12, ya - 13),
      );
    const h = ST.hover;
    if (
      h &&
      h.where === "tf" &&
      !getDrag() &&
      h.x >= TG.L &&
      h.x <= W - TG.R &&
      h.y >= TG.T &&
      h.y <= TG.T + M.ph
    ) {
      const t = M.xt(h.x),
        f = M.yf(h.y),
        df = s.fs / P.nfft,
        k = Math.max(0, Math.min(P.K - 1, Math.round(f / df))),
        m = C.nearestFrame(P, t);
      const a0 = C.stftAmp(s.stft.S0, P, m, k),
        a1 = C.stftAmp(s.stft.S1, P, m, k),
        g = s.stft.G ? s.stft.G[m * P.K + k] : 1;
      $("#readout").textContent =
        `${fs3(P.frameCenters[m])} · ${fHz(k * df, df)}\nOriginal  ${fdb(a0)}\nEdited    ${fdb(a1)}\nGain      × ${fe(g, 4)}`;
    } else $("#readout").textContent = "";
  }

  /* ---------------- glitch ghosts ---------------- */
  const FX = { ghosts: [], raf: 0 };
  function addGhost(g) {
    if (RM) return;
    g.t = performance.now();
    g.dur = 520;
    FX.ghosts.push(g);
    scanFlash();
    if (!FX.raf) FX.raf = requestAnimationFrame(fxLoop);
  }
  function fxLoop() {
    const now = performance.now();
    FX.ghosts = FX.ghosts.filter((g) => now - g.t < g.dur);
    drawOverlay();
    FX.raf = FX.ghosts.length ? requestAnimationFrame(fxLoop) : 0;
  }
  function drawGhosts(ctx, M, Y, TFM) {
    const now = performance.now();
    for (const g of FX.ghosts) {
      const p = Math.min(1, (now - g.t) / g.dur),
        a = (1 - p) * (1 - p);
      if (g.type === "fft" && M && ST.domain === "fft") {
        const d = ST.disp,
          arr =
            ST.view.y === "db"
              ? g.restore
                ? d.A1db
                : d.A0db
              : g.restore
                ? d.A1
                : d.A0,
          df = d.df;
        const xa = Math.max(SG_.L, M.fx(g.f1)),
          xb = Math.min(M.fx(g.f2), M.fx(ST.view.f1));
        if (xb <= xa) continue;
        ctx.save();
        ctx.beginPath();
        ctx.rect(xa - 8, Y.t, xb - xa + 16, Y.b - Y.t);
        ctx.clip();
        ctx.globalAlpha = a;
        for (const [c, sx] of [
          ["rgba(166,85,83,.9)", 5],
          ["rgba(95,120,152,.9)", -5],
        ]) {
          ctx.save();
          ctx.translate(sx * (1 - p), 0);
          for (let y = Y.t; y < Y.b; y += 14) {
            const dx = (Math.random() - 0.5) * 18 * (1 - p);
            ctx.save();
            ctx.beginPath();
            ctx.rect(xa - 8, y, xb - xa + 16, 14);
            ctx.clip();
            ctx.translate(dx, 0);
            drawEnvelope(ctx, arr, M, Y.yv, xa, xb, c, 1.4, df);
            ctx.restore();
          }
          ctx.restore();
        }
        ctx.restore();
      } else if (g.type === "tf" && TFM && ST.domain === "stft") {
        const xa = TFM.tx(g.t1),
          xb = TFM.tx(g.t2),
          ya = TFM.fy(g.f2),
          yb = TFM.fy(g.f1);
        ctx.save();
        ctx.globalAlpha = a * 0.85;
        const n = 7,
          hh = (yb - ya) / n;
        for (let i = 0; i < n; i++) {
          const dx = (Math.random() - 0.5) * 26 * (1 - p);
          ctx.fillStyle =
            i % 2 ? "rgba(166,85,83,.35)" : "rgba(95,120,152,.35)";
          ctx.fillRect(xa + dx, ya + i * hh, xb - xa, hh * 0.8);
        }
        ctx.strokeStyle = "rgba(166,85,83,.8)";
        ctx.strokeRect(xa + 4 * (1 - p), ya, xb - xa, yb - ya);
        ctx.strokeStyle = "rgba(95,120,152,.8)";
        ctx.strokeRect(xa - 4 * (1 - p), ya, xb - xa, yb - ya);
        ctx.restore();
      }
    }
  }

  return { tfMap, drawTF, drawTFOverlay, addGhost, drawGhosts };
}
