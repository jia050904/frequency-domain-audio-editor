// Canvas rendering receives session state and callbacks explicitly.
export function createSpectrum({
  ST,
  niceCeil,
  $,
  fitCanvas,
  FONT,
  COL,
  tickLabel,
  niceStep,
  demoRemoved,
  SG,
  hz,
  drawGhosts,
  getDrag,
  fHz,
  fdb,
  fe,
}) {
  /* ======================================================================
     SPECTRUM EDITOR (FFT)
     ====================================================================== */
  const SG_ = { L: 62, R: 22, T: 50, B: 40, laneT: 12, laneB: 36 };
  function specMap(W) {
    const v = ST.view,
      pw = W - SG_.L - SG_.R;
    if (v.axis === "log") {
      const a = Math.log(Math.max(v.f0, 1)),
        b = Math.log(Math.max(v.f1, Math.max(v.f0, 1) * 1.001));
      return {
        fx: (f) => SG_.L + ((Math.log(Math.max(f, 1e-9)) - a) / (b - a)) * pw,
        xf: (x) => Math.exp(a + ((x - SG_.L) / pw) * (b - a)),
        pw,
      };
    }
    return {
      fx: (f) => SG_.L + ((f - v.f0) / (v.f1 - v.f0)) * pw,
      xf: (x) => v.f0 + ((x - SG_.L) / pw) * (v.f1 - v.f0),
      pw,
    };
  }
  function specY(H) {
    const v = ST.view,
      t = SG_.T,
      b = H - SG_.B,
      d = ST.disp;
    if (v.y === "db") {
      const top = d.topDb,
        fl = v.floor;
      return {
        top,
        fl,
        yv: (db) =>
          t + ((top - Math.max(fl, Math.min(top, db))) / (top - fl)) * (b - t),
        t,
        b,
      };
    }
    let mx = 0;
    for (let k = 0; k < d.A0.length; k++) mx = Math.max(mx, d.A0[k], d.A1[k]);
    const top = niceCeil(mx * 1.05);
    return {
      top,
      fl: 0,
      yv: (a) => t + ((top - Math.max(0, Math.min(top, a))) / top) * (b - t),
      t,
      b,
    };
  }
  function drawEnvelope(ctx, arr, M, yv, x0, x1, color, width, df, fill) {
    // per pixel column: min/max of the bins whose frequency falls in that column
    const K = arr.length;
    ctx.beginPath();
    let started = false,
      xs = null,
      xl = null;
    for (let px = Math.floor(x0); px < x1; px++) {
      const fa = M.xf(px),
        fb = M.xf(px + 1);
      let ka = Math.max(0, Math.ceil(fa / df - 1e-9)),
        kb = Math.min(K - 1, Math.ceil(fb / df - 1e-9) - 1);
      if (kb < ka) continue;
      let lo = Infinity,
        hi = -Infinity;
      for (let k = ka; k <= kb; k++) {
        const v = arr[k];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      let x;
      if (ka === kb) {
        x = M.fx(ka * df);
        started ? ctx.lineTo(x, yv(hi)) : ctx.moveTo(x, yv(hi));
      } else {
        x = px + 0.5;
        started ? ctx.lineTo(x, yv(hi)) : ctx.moveTo(x, yv(hi));
        ctx.lineTo(x, yv(lo));
      }
      if (xs === null) xs = x;
      xl = x;
      started = true;
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = "round";
    ctx.stroke();
    if (fill && started) {
      ctx.lineTo(xl, fill.base);
      ctx.lineTo(xs, fill.base);
      ctx.closePath();
      ctx.fillStyle = fill.color;
      ctx.fill();
    }
  }
  function drawSpec() {
    const cv = $("#cv"),
      { ctx, W, H } = fitCanvas(cv),
      d = ST.disp,
      s = ST.s;
    ctx.clearRect(0, 0, W, H);
    if (!s) return;
    const M = specMap(W),
      Y = specY(H),
      v = ST.view,
      df = d.df,
      x0 = SG_.L,
      x1 = W - SG_.R;
    // grid + axes
    ctx.font = FONT(560, 11);
    ctx.fillStyle = COL.ink2;
    ctx.strokeStyle = COL.line;
    ctx.lineWidth = 1;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    if (v.y === "db") {
      const st = Y.top - Y.fl > 150 ? 40 : 20;
      for (let db = Y.top; db >= Y.fl - 1e-9; db -= st) {
        const y = Math.round(Y.yv(db)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(x1, y);
        ctx.stroke();
        ctx.fillText(tickLabel(db, 1), x0 - 8, y);
      }
    } else {
      const st = niceStep(Y.top, 5);
      for (let a = 0; a <= Y.top + 1e-12; a += st) {
        const y = Math.round(Y.yv(a)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(x1, y);
        ctx.stroke();
        ctx.fillText(tickLabel(a, st), x0 - 8, y);
      }
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const ticks = [];
    if (v.axis === "log") {
      for (let p = 0; p <= 5; p++)
        for (const m of [1, 2, 5]) {
          const f = m * Math.pow(10, p);
          if (f >= v.f0 && f <= v.f1) ticks.push(f);
        }
    } else {
      const st = niceStep(v.f1 - v.f0, Math.max(4, (x1 - x0) / 90));
      for (let f = Math.ceil(v.f0 / st) * st; f <= v.f1 + 1e-9; f += st)
        ticks.push(f);
    }
    const tst = ticks.length > 1 ? ticks[1] - ticks[0] : 1;
    for (const f of ticks) {
      const x = Math.round(M.fx(f)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, Y.t);
      ctx.lineTo(x, Y.b);
      ctx.stroke();
      ctx.fillText(
        v.axis === "log" ? (f >= 1000 ? f / 1000 + "k" : f) : tickLabel(f, tst),
        x,
        Y.b + 7,
      );
    }
    ctx.strokeStyle = COL.ink;
    ctx.beginPath();
    ctx.moveTo(x0 + 0.5, Y.t);
    ctx.lineTo(x0 + 0.5, Y.b + 0.5);
    ctx.lineTo(x1, Y.b + 0.5);
    ctx.stroke();
    ctx.font = FONT(600, 10.5);
    ctx.fillStyle = COL.ink2;
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    ctx.fillText(
      "Frequency (Hz)" + (v.axis === "log" ? " · log scale" : ""),
      x1,
      Y.b + 23,
    );
    ctx.save();
    ctx.translate(15, (Y.t + Y.b) / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillText(v.y === "db" ? "Amplitude (dB)" : "Amplitude (linear)", 0, 0);
    ctx.restore();
    // data
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, Y.t - 2, x1 - x0, Y.b - Y.t + 4);
    ctx.clip();
    const edited = s.fftOps.length > 0;
    const a0 = v.y === "db" ? d.A0db : d.A0,
      a1 = v.y === "db" ? d.A1db : d.A1;
    const binsPerPx = (v.f1 - v.f0) / df / M.pw;
    drawEnvelope(
      ctx,
      a0,
      M,
      Y.yv,
      x0,
      x1,
      edited ? COL.cool2 : COL.cool,
      edited ? 1.1 : 1.3,
      df,
      { base: Y.b, color: "rgba(95,120,152,.07)" },
    );
    if (edited) drawEnvelope(ctx, a1, M, Y.yv, x0, x1, COL.acc, 1.4, df);
    if (v.axis === "lin" && binsPerPx < 0.2) {
      // zoomed in: show the discrete bins as stems
      const ka = Math.max(0, Math.ceil(v.f0 / df)),
        kb = Math.min(a0.length - 1, Math.floor(v.f1 / df));
      for (const [arr, c] of edited
        ? [
            [a0, COL.cool2],
            [a1, COL.acc],
          ]
        : [[a0, COL.cool]]) {
        ctx.strokeStyle = c;
        ctx.fillStyle = c;
        ctx.lineWidth = 1;
        for (let k = ka; k <= kb; k++) {
          const x = M.fx(k * df),
            y = Y.yv(arr[k]);
          ctx.beginPath();
          ctx.moveTo(x, Y.b);
          ctx.lineTo(x, y);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x, y, 2.4, 0, 7);
          ctx.fill();
        }
      }
    }
    // default demo: point at the interference peak until it is removed
    if (ST.tab === "demo" && s.meta.kind === "sample" && !demoRemoved()) {
      const fT = SG.SAMPLE.tone,
        kT = Math.round(fT / df),
        xp = M.fx(fT),
        yp = Y.yv(v.y === "db" ? d.A0db[kT] : d.A0[kT]);
      if (xp > x0 && xp < x1) {
        const txt = "Beep tone · 1500 Hz",
          lx = xp + 46,
          lyy = Math.max(Y.t + 14, yp + 6);
        ctx.font = FONT(650, 11);
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.strokeStyle = COL.ink;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(xp + 3, yp + 1);
        ctx.lineTo(lx - 4, lyy);
        ctx.stroke();
        ctx.fillStyle = COL.ink;
        ctx.beginPath();
        ctx.arc(xp, yp, 3.5, 0, 7);
        ctx.fill();
        const tw = ctx.measureText(txt).width + 14;
        ctx.beginPath();
        ctx.roundRect
          ? ctx.roundRect(lx - 4, lyy - 10, tw, 20, 10)
          : ctx.rect(lx - 4, lyy - 10, tw, 20);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.fillText(txt, lx + 3, lyy + 0.5);
      }
    }
    // edited ranges: shaded and labelled so the change is visible at a glance
    ctx.font = FONT(650, 10.5);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const op of s.fftOps) {
      let xa = M.fx(op.f1 - (op.width || 0)),
        xb = M.fx(op.f2 + (op.width || 0));
      if (xb - xa < 3) {
        const c = (xa + xb) / 2;
        xa = c - 1.5;
        xb = c + 1.5;
      }
      ctx.fillStyle =
        op.gain === 0 ? "rgba(166,85,83,.16)" : "rgba(31,30,35,.07)";
      ctx.fillRect(xa, Y.t, xb - xa, Y.b - Y.t);
      const txt =
        (op.gain === 0 ? "Removed " : op.gain < 1 ? "Quieter " : "Louder ") +
        hz(op.f1) +
        "–" +
        hz(op.f2) +
        " Hz";
      const tw = ctx.measureText(txt).width + 14,
        cy = Y.t + 32;
      const cx =
        xb + 10 + tw <= x1
          ? xb + 10 + tw / 2
          : xa - 10 - tw >= x0
            ? xa - 10 - tw / 2
            : Math.max(
                x0 + tw / 2 + 2,
                Math.min(x1 - tw / 2 - 2, (xa + xb) / 2),
              );
      ctx.fillStyle = COL.ink;
      ctx.beginPath();
      ctx.roundRect
        ? ctx.roundRect(cx - tw / 2, cy - 9, tw, 18, 9)
        : ctx.rect(cx - tw / 2, cy - 9, tw, 18);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.fillText(txt, cx, cy + 0.5);
    }
    ctx.restore();
    // gain lane (the mask M[k]); not shown on the Demo page
    if (ST.tab !== "demo") {
      const G = s.fftRes.G;
      let gmax = 1;
      for (let k = 0; k < G.length; k++) gmax = Math.max(gmax, G[k]);
      const ly = (g) => SG_.laneB - (g / gmax) * (SG_.laneB - SG_.laneT);
      ctx.strokeStyle = COL.line2;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(x0, ly(1) + 0.5);
      ctx.lineTo(x1, ly(1) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, SG_.laneT - 2, x1 - x0, SG_.laneB - SG_.laneT + 4);
      ctx.clip();
      drawEnvelope(ctx, G, M, ly, x0, x1, COL.ink, 1.2, df);
      ctx.restore();
      ctx.font = FONT(600, 10);
      ctx.fillStyle = COL.ink2;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText("Gain", x0 - 8, (SG_.laneT + SG_.laneB) / 2);
    }
    // legend
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = FONT(600, 11);
    let lx = x0 + 10;
    const ly0 = Y.t - 0 + 12;
    const item = (txt, c) => {
      ctx.fillStyle = c;
      ctx.fillRect(lx, ly0 - 1.5, 16, 3);
      ctx.fillStyle = COL.ink2;
      ctx.fillText(txt, lx + 22, ly0);
      lx += ctx.measureText(txt).width + 44;
    };
    item("Original", edited ? COL.cool2 : COL.cool);
    if (edited) item("Edited", COL.acc);
    drawSpecOverlay();
  }
  function drawSpecOverlay() {
    const cv = $("#ov"),
      { ctx, W, H } = fitCanvas(cv),
      s = ST.s;
    ctx.clearRect(0, 0, W, H);
    if (!s) return;
    const M = specMap(W),
      Y = specY(H),
      x0 = SG_.L,
      x1 = W - SG_.R,
      d = ST.disp;
    if (ST.tab === "demo") {
      drawGhosts(ctx, M, Y);
      demoHover(ctx, M, Y, d, s, x0, x1);
      return;
    }
    // selection band (only once the user has chosen a range)
    if (ST.selMade.fft) {
      const { f1, f2 } = ST.selF;
      let xa = M.fx(f1),
        xb = M.fx(f2);
      if (xb - xa < 2) {
        const c = (xa + xb) / 2;
        xa = c - 1;
        xb = c + 1;
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, 0, x1 - x0, H);
      ctx.clip();
      ctx.fillStyle = COL.accSoft;
      ctx.fillRect(xa, SG_.laneT - 4, xb - xa, Y.b - SG_.laneT + 4);
      if (ST.shape === "smooth" && +$("#wF").value > 0) {
        const w = +$("#wF").value;
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = COL.acc;
        for (const x of [M.fx(f1 - w), M.fx(f2 + w)]) {
          ctx.beginPath();
          ctx.moveTo(x, Y.t);
          ctx.lineTo(x, Y.b);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      ctx.fillStyle = COL.acc;
      for (const x of [xa, xb]) {
        ctx.fillRect(Math.round(x) - 1, SG_.laneT - 4, 2, Y.b - SG_.laneT + 4);
        ctx.beginPath();
        ctx.roundRect
          ? ctx.roundRect(Math.round(x) - 4, Y.b - 22, 8, 22, 3)
          : ctx.rect(Math.round(x) - 4, Y.b - 22, 8, 22);
        ctx.fill();
      }
      ctx.restore();
      // edge labels
      ctx.font = FONT(650, 11);
      ctx.textBaseline = "middle";
      const la = hz(f1) + " Hz",
        lb = hz(f2) + " Hz",
        yL = Y.t - 10;
      if (Math.abs(f2 - f1) < 1e-9) {
        ctx.textAlign = "center";
        tag(ctx, la, Math.max(x0 + 30, Math.min(x1 - 30, xa)), yL);
      } else {
        const wa = ctx.measureText(la).width + 12,
          wb = ctx.measureText(lb).width + 12;
        let pa = xa - wa / 2,
          pb = xb - wb / 2;
        if (pb < pa + wa + 4) {
          const mid = (xa + xb) / 2;
          pa = mid - wa - 2;
          pb = mid + 2;
        }
        ctx.textAlign = "left";
        tag(ctx, la, Math.max(x0, Math.min(x1 - wa, pa)) + 6, yL);
        tag(ctx, lb, Math.max(x0, Math.min(x1 - wb, pb)) + 6, yL);
      }
    }
    // ghosts (glitch feedback; drawn on the overlay only, data canvas is untouched)
    drawGhosts(ctx, M, Y);
    // hover
    const h = ST.hover;
    if (h && h.where === "spec" && h.x >= x0 && h.x <= x1 && !getDrag()) {
      const df = d.df,
        f = M.xf(h.x),
        k = Math.max(0, Math.min(d.A0.length - 1, Math.round(f / df))),
        xk = M.fx(k * df);
      ctx.strokeStyle = COL.ink;
      ctx.lineWidth = 1;
      ctx.setLineDash([1, 3]);
      ctx.beginPath();
      ctx.moveTo(Math.round(xk) + 0.5, SG_.laneT);
      ctx.lineTo(Math.round(xk) + 0.5, Y.b);
      ctx.stroke();
      ctx.setLineDash([]);
      const v0 = ST.view.y === "db" ? d.A0db[k] : d.A0[k],
        v1 = ST.view.y === "db" ? d.A1db[k] : d.A1[k];
      ctx.fillStyle = COL.cool;
      ctx.beginPath();
      ctx.arc(xk, Y.yv(v0), 3.5, 0, 7);
      ctx.fill();
      if (s.fftOps.length) {
        ctx.fillStyle = COL.acc;
        ctx.beginPath();
        ctx.arc(xk, Y.yv(v1), 3.5, 0, 7);
        ctx.fill();
      }
      const g = s.fftRes.G[k];
      $("#readout").textContent =
        `${fHz(k * df, df)}\nOriginal  ${fdb(d.A0[k])}\nEdited    ${fdb(d.A1[k])}\nGain      × ${fe(g, 4)}${g > 0 ? "  (" + (20 * Math.log10(g)).toFixed(1).replace("-", "−") + " dB)" : ""}`;
    } else $("#readout").textContent = "";
  }
  function demoHover(ctx, M, Y, d, s, x0, x1) {
    const h = ST.hover;
    if (!(h && h.where === "spec" && h.x >= x0 && h.x <= x1)) {
      $("#readout").textContent = "";
      return;
    }
    const df = d.df,
      k = Math.max(0, Math.min(d.A0.length - 1, Math.round(M.xf(h.x) / df))),
      xk = M.fx(k * df);
    ctx.strokeStyle = COL.ink;
    ctx.lineWidth = 1;
    ctx.setLineDash([1, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.round(xk) + 0.5, Y.t);
    ctx.lineTo(Math.round(xk) + 0.5, Y.b);
    ctx.stroke();
    ctx.setLineDash([]);
    $("#readout").textContent =
      `${hz(Math.round(k * df))} Hz\nOriginal  ${fdb(d.A0[k])}` +
      (s.fftOps.length ? `\nEdited    ${fdb(d.A1[k])}` : "");
  }
  function tag(ctx, txt, x, y) {
    const w = ctx.measureText(txt).width,
      al = ctx.textAlign,
      l = al === "center" ? x - w / 2 : x;
    ctx.fillStyle = COL.acc;
    ctx.beginPath();
    ctx.roundRect
      ? ctx.roundRect(l - 6, y - 9, w + 12, 18, 9)
      : ctx.rect(l - 6, y - 9, w + 12, 18);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.fillText(txt, x, y + 0.5);
  }

  return { SG_, specMap, drawEnvelope, drawSpec, drawSpecOverlay, tag };
}
