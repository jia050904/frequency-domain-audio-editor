/* ---------------- formatting ---------------- */
function fe(v, p) {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  if (v === Infinity) return "+∞";
  if (v === -Infinity) return "−∞";
  if (v === 0) return "0";
  const a = Math.abs(v);
  if (a < 1e-3 || a >= 1e6)
    return v.toExponential(p == null ? 3 : p).replace("-", "−");
  return String(+v.toPrecision(p == null ? 7 : Math.max(1, p))).replace(
    "-",
    "−",
  );
}
const fdb = (a) =>
  a > 0 ? (20 * Math.log10(a)).toFixed(1).replace("-", "−") + " dB" : "−∞ dB";
function fHz(f, df) {
  const d = Math.max(0, Math.min(4, Math.ceil(-Math.log10(df || 1)) + 1));
  return f.toFixed(d) + " Hz";
}
function hz(f) {
  if (Math.abs(f - Math.round(f)) < 1e-6)
    return Math.round(f).toLocaleString("en-US");
  return (+f.toFixed(2)).toLocaleString("en-US", { maximumFractionDigits: 2 });
}
const fs3 = (t) => t.toFixed(3) + " s";
const mmss = (t) => {
  t = Math.max(0, t);
  const m = Math.floor(t / 60),
    s = t - 60 * m;
  return m + ":" + (s < 10 ? "0" : "") + s.toFixed(1);
};
const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
const pct = (v) => (v * 100).toFixed(2) + " %";

export { fe, fdb, fHz, hz, fs3, mmss, esc, pct };
