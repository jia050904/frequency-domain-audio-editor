/* =====================================================================
   WAV CODEC — reads PCM/float WAV at the file's own sample rate (no
   browser resampling) and writes 16-bit PCM or 32-bit float WAV.
   ===================================================================== */

const str4 = (dv, o) =>
  String.fromCharCode(
    dv.getUint8(o),
    dv.getUint8(o + 1),
    dv.getUint8(o + 2),
    dv.getUint8(o + 3),
  );

/** Parse a RIFF/WAVE ArrayBuffer. Returns {fs, channels:[Float64Array...], bits, format} or throws. */
function parse(buf) {
  const dv = new DataView(buf);
  if (buf.byteLength < 12 || str4(dv, 0) !== "RIFF" || str4(dv, 8) !== "WAVE")
    throw new Error("Not a RIFF/WAVE file");
  let o = 12,
    fmt = null,
    data = null;
  while (o + 8 <= buf.byteLength) {
    const id = str4(dv, o),
      size = dv.getUint32(o + 4, true),
      body = o + 8;
    if (id === "fmt ") {
      let format = dv.getUint16(body, true);
      const ch = dv.getUint16(body + 2, true),
        fs = dv.getUint32(body + 4, true);
      const align = dv.getUint16(body + 12, true),
        bits = dv.getUint16(body + 14, true);
      if (format === 0xfffe && size >= 26)
        format = dv.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE sub-format
      fmt = { format, ch, fs, align, bits };
    } else if (id === "data") {
      data = { o: body, size: Math.min(size, buf.byteLength - body) };
    }
    o = body + size + (size & 1);
  }
  if (!fmt) throw new Error("WAV has no fmt chunk");
  if (!data) throw new Error("WAV has no data chunk");
  const { format, ch, fs, align, bits } = fmt;
  if (!(ch >= 1) || !(fs > 0) || !(align > 0))
    throw new Error("Invalid WAV header");
  const frames = Math.floor(data.size / align),
    B = bits / 8;
  const chans = Array.from({ length: ch }, () => new Float64Array(frames));
  let read;
  if (format === 1 && bits === 8) read = (p) => (dv.getUint8(p) - 128) / 128;
  else if (format === 1 && bits === 16)
    read = (p) => dv.getInt16(p, true) / 32768;
  else if (format === 1 && bits === 24)
    read = (p) => {
      let v =
        dv.getUint8(p) | (dv.getUint8(p + 1) << 8) | (dv.getUint8(p + 2) << 16);
      if (v & 0x800000) v -= 0x1000000;
      return v / 8388608;
    };
  else if (format === 1 && bits === 32)
    read = (p) => dv.getInt32(p, true) / 2147483648;
  else if (format === 3 && bits === 32) read = (p) => dv.getFloat32(p, true);
  else if (format === 3 && bits === 64) read = (p) => dv.getFloat64(p, true);
  else
    throw new Error(
      "Unsupported WAV encoding (format " + format + ", " + bits + " bit)",
    );
  for (let i = 0; i < frames; i++) {
    const base = data.o + i * align;
    for (let c = 0; c < ch; c++) chans[c][i] = read(base + c * B);
  }
  return { fs, channels: chans, bits, format: format === 3 ? "float" : "pcm" };
}

/** Encode mono samples. kind: 'pcm16' (clipped to [-1,1], counted) or 'float32'. */
function encode(x, fs, kind, gain) {
  gain = gain == null ? 1 : gain;
  const float = kind === "float32",
    B = float ? 4 : 2,
    n = x.length;
  const buf = new ArrayBuffer(44 + n * B),
    dv = new DataView(buf);
  const w4 = (o, s) => {
    for (let i = 0; i < 4; i++) dv.setUint8(o + i, s.charCodeAt(i));
  };
  w4(0, "RIFF");
  dv.setUint32(4, 36 + n * B, true);
  w4(8, "WAVE");
  w4(12, "fmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, float ? 3 : 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, fs, true);
  dv.setUint32(28, fs * B, true);
  dv.setUint16(32, B, true);
  dv.setUint16(34, B * 8, true);
  w4(36, "data");
  dv.setUint32(40, n * B, true);
  let clipped = 0;
  for (let i = 0; i < n; i++) {
    const v = x[i] * gain;
    if (float) dv.setFloat32(44 + i * 4, v, true);
    else {
      if (v > 1 || v < -1) clipped++;
      // same scale as the decoder (q / 32768); +1.0 saturates at 32767
      dv.setInt16(
        44 + i * 2,
        Math.max(-32768, Math.min(32767, Math.round(v * 32768))),
        true,
      );
    }
  }
  return { buffer: buf, clipped };
}
export { parse, encode };
