# Frequency-Domain Audio Editor

A browser-based audio editor for exploring how frequency-domain and time–frequency edits affect sound. Built with JavaScript, Canvas 2D and the Web Audio API, with no runtime dependencies or build step.

浏览器端频域音频编辑器：通过 FFT 频段编辑与 STFT 局部时频编辑，观察、聆听并验证信号的变化。

## Features

- **Demo:** compare a synthesized melody with a 1500 Hz interference tone before and after editing.
- **Spectrum editor:** remove, attenuate or amplify frequency bands, using hard or raised-cosine transitions.
- **Spectrogram editor:** edit a selected time–frequency region with configurable windows, hop size and FFT length.
- **A/B listening:** synchronized sources, common playback gain, loops and automatic switching.
- **Analysis:** reconstruction error, conjugate symmetry, energy, spectral peaks and experiment targets.
- **Import/export:** native PCM/float WAV decoding, browser decoding for other supported audio formats, PCM16/float32 WAV and JSON export.
- **Experiments:** component removal, gain modification, localized interference removal and spectral leakage.

## Run locally

Requires Python 3 for a static server. Node.js 22+ is used for development checks only.

```sh
git clone https://github.com/jia050904/frequency-domain-audio-editor.git
cd frequency-domain-audio-editor
python3 -m http.server 8080
```

Open <http://localhost:8080>. Serve the files over HTTP: native ES modules cannot reliably be loaded by double-clicking `index.html` with a `file://` URL. Audio playback starts after a user gesture.

## Project structure

```text
index.html                 Semantic page structure and controls
styles/
  base.css                 Font, design tokens and base styles
  components.css           Buttons, workspace, panels, player and drawers
  pages.css                Demo / Editor / Experiments overrides
assets/fonts/mona.woff      Font extracted from the supplied page
src/
  app.js                   UI orchestration, interactions and page lifecycle
  dsp.js                   FFT, masks, STFT/ISTFT, windows and numerical metrics
  signals.js               Deterministic signals, experiments and analytical theory
  core.js                  Edit sessions, processing pipeline, checks and JSON data
  wav.js                   WAV parsing and encoding
  audio/player.js          Web Audio playback, A/B comparison and transport
  ui/
    state.js               Shared UI session state
    format.js              Number, time and frequency formatting
    canvas.js              Canvas sizing and axis helpers
    spectrum.js            Spectrum rendering and overlays
    spectrogram.js         Spectrogram rendering and edit effects
    waveform.js            Waveform rendering and playback overlays
tests/
  dsp.test.js              Numerical and codec regression tests
  browser/editor.spec.js   Browser integration tests
```

## Architecture

`index.html` loads `src/app.js` as a native ES module. The controller coordinates input, editing and rendering. Rendering factories receive state and callbacks explicitly; the audio player has its own playback state. No runtime library or bundler is required.

`dsp.js`, `signals.js`, `core.js` and `wav.js` are independent of the DOM and can also be imported in Node.js. The same processing functions produce browser results and automated test results. Display decimation and playback resampling do not modify the numerical analysis arrays.

### Numerical conventions

- Forward FFT uses the negative exponential; inverse FFT divides by N.
- Radix-2 FFT handles powers of two; Bluestein's algorithm handles other lengths.
- Frequency masks are mirrored to preserve real-valued reconstruction.
- STFT uses periodic windows and weighted overlap-add, with NOLA validation.
- Zero padding changes bin spacing without improving the underlying frequency resolution.
- STFT edits are evaluated at frame centers; overlap and window transitions can spread changes beyond the selected time range.

## Development and verification

```sh
npm ci
npm run check
npx playwright install chromium
npm run test:e2e
```

`npm run check` runs ESLint, formatting checks and Node tests. The tests compare FFT with a direct DFT, check inverse reconstruction, validate closed-form experiment targets and leakage theory, check STFT reconstruction and localized editing, and round-trip WAV samples. Browser tests cover startup, edit history, tab state, STFT, playback and downloads. GitHub Actions runs these checks on pushes and pull requests.

```sh
npm run format   # Apply consistent formatting
npm run dev      # Start the same static server
```

## Scope and limitations

Processing runs on the main thread; long clips can pause the UI. The analysis segment is limited to 1,048,576 samples. Editing and WAV export use mono audio; imported channels are handled by the existing mono selection/mix controls. WAV decoding preserves the file sample rate; other formats depend on browser decoding support. Numerical accuracy is tested independently from subjective audio quality.

This repository restructures the supplied single-file implementation while preserving its interface and algorithms. The original visual inspiration comments and bundled font are retained. No new license grant is added by this refactor.
