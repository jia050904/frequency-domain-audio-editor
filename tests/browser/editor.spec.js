import { test, expect } from "@playwright/test";

test("demo, edits, history, tabs, STFT, playback and exports work after modularization", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.waitForFunction(() => window.__APP__?.ST.s?.fftRes);
  await expect(page.locator("#status")).toContainText("Demo loaded");
  const before = await page.evaluate(
    () => window.__APP__.C.metrics(window.__APP__.ST.s).energyAfter,
  );
  await page.evaluate(() => window.__APP__.demoRemove());
  expect(
    await page.evaluate(
      () => window.__APP__.C.metrics(window.__APP__.ST.s).energyAfter,
    ),
  ).toBeLessThan(before);
  await page.evaluate(() => window.__APP__.undo());
  expect(await page.evaluate(() => window.__APP__.ST.s.fftOps.length)).toBe(0);
  await page.evaluate(() => window.__APP__.redo());
  expect(await page.evaluate(() => window.__APP__.ST.s.fftOps.length)).toBe(1);
  await page.locator('#tabsNav [data-tab="exp"]').click();
  await page.waitForFunction(() => window.__APP__.ST.s?.meta.expId === "E1");
  await page.evaluate(() => window.__APP__.loadExperiment("E3"));
  await page.waitForFunction(() => window.__APP__.ST.s?.stft?.ok);
  await page.evaluate(() => window.__APP__.runPreset("E3"));
  expect(
    await page.evaluate(() => window.__APP__.ST.s.stftOps.length),
  ).toBeGreaterThan(0);
  await page.locator('#tabsNav [data-tab="demo"]').click();
  await page.waitForFunction(() => window.__APP__.ST.tab === "demo");
  expect(await page.evaluate(() => window.__APP__.ST.s.fftOps.length)).toBe(1);
  await page.locator('#demoBar [data-ab="A"]').click();
  await page.waitForFunction(() => window.__APP__.AU.playing);
  await page.locator('#demoBar [data-ab="B"]').click();
  expect(await page.evaluate(() => window.__APP__.AU.which)).toBe("B");
  const wav = page.waitForEvent("download");
  await page.evaluate(() => window.__APP__.exportWav("pcm16"));
  expect((await wav).suggestedFilename()).toMatch(/\.wav$/);
  const json = page.waitForEvent("download");
  await page.evaluate(() => window.__APP__.exportJSON());
  expect((await json).suggestedFilename()).toMatch(/\.json$/);
  await page.locator('#tabsNav [data-tab="editor"]').click();
  await expect(page.locator("#empty")).toBeVisible();
  const { encode } = await import("../../src/wav.js");
  const samples = Float64Array.from(
    { length: 8000 },
    (_, i) => 0.3 * Math.sin((2 * Math.PI * 400 * i) / 8000),
  );
  await page
    .locator("#file")
    .setInputFiles({
      name: "test-tone.wav",
      mimeType: "audio/wav",
      buffer: Buffer.from(encode(samples, 8000, "pcm16").buffer),
    });
  await page.waitForFunction(
    () => window.__APP__.ST.s?.meta.name === "test-tone.wav",
  );
  expect(await page.evaluate(() => window.__APP__.ST.s.fs)).toBe(8000);
  expect(errors).toEqual([]);
});
