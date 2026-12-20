/**
 * The page background with `mode: videos` and `videos_cycle: true`
 * (web/js/background-manager.js, VideoCycle), and without WebGL.
 *
 * social.cyberpcangel.com showed the background behind the video (then the
 * WebGL earth) for a moment at every clip change: the one <video> swapped its
 * src at 'ended' and was blank until the next clip's first frame decoded, and
 * the server takes about 2 s to its first byte. Now the next clip preloads in
 * a second <video> and only replaces the ended one, which keeps its last
 * frame, once it is playing.
 *
 * These tests play real (tiny, 2 s, solid-colour WebM) clips served through
 * page.route with a delay before each response, and sample every animation
 * frame: from the first clip on, some visible background video must always
 * have a decoded frame (readyState >= HAVE_CURRENT_DATA).
 */
const fs = require('fs');
const path = require('path');
const { test, expect } = require('./fixtures');

const CLIPS = {
  1: fs.readFileSync(path.join(__dirname, 'media', 'clip-1.webm')),
  2: fs.readFileSync(path.join(__dirname, 'media', 'clip-2.webm')),
  3: fs.readFileSync(path.join(__dirname, 'media', 'clip-3.webm')),
};

function background(overrides) {
  return {
    mode: 'videos',
    attachment_id: null,
    attachment_fit: 'cover',
    attachment_url: null,
    video_ids: [1, 2, 3],
    videos_fit: 'cover',
    videos_cycle: true,
    ...overrides,
  };
}

/**
 * Serve /site/background and the clips. `delayMs` is the wait before each
 * clip's response (the live server's time to first byte); ids in `broken`
 * answer 404. Returns the list of clip ids requested, in order.
 */
async function serve(page, settings, { delayMs = 0, broken = [] } = {}) {
  const requested = [];
  await page.route('**/site/background', route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(settings) }));
  await page.route(/\/social\/files\/(\d+)\/content$/, async route => {
    const id = Number(/\/files\/(\d+)\//.exec(route.request().url())[1]);
    requested.push(id);
    if (delayMs) await new Promise(r => setTimeout(r, delayMs));
    if (broken.includes(id) || !CLIPS[id]) {
      return route.fulfill({ status: 404, contentType: 'application/json', body: '{"detail":"Not Found"}' });
    }
    return route.fulfill({
      status: 200,
      contentType: 'video/webm',
      headers: { 'Cache-Control': 'public, max-age=86400' },
      body: CLIPS[id],
    });
  });
  return requested;
}

/** Watch every frame of the background, from the first clip shown. */
async function watchFrames(page) {
  await page.addInitScript(() => {
    const log = { frames: 0, blank: 0, shown: [], started: false };
    window.__bgWatch = log;
    const tick = () => {
      const container = document.getElementById('background-container');
      const visible = container
        ? [...container.querySelectorAll('video.background-video.is-visible')]
        : [];
      if (visible.length) log.started = true;
      if (log.started) {
        log.frames += 1;
        if (!visible.some(v => v.readyState >= 2)) log.blank += 1;
        const front = container.querySelector('video.background-video.is-front');
        const src = front && front.getAttribute('src');
        if (src && log.shown[log.shown.length - 1] !== src) log.shown.push(src);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function shownIds(log) {
  return log.shown.map(src => Number(/\/files\/(\d+)\//.exec(src)[1]));
}

test.describe('cycling background videos', () => {
  test('clips change without a blank frame, the next one preloaded', async ({ page }) => {
    const requested = await serve(page, background(), { delayMs: 300 });
    await watchFrames(page);
    await page.goto('/app');

    const videos = page.locator('#background-container video.background-video');
    await expect(videos).toHaveCount(2);
    // While the first clip plays, the other layer loads the next one.
    await expect.poll(async () => videos.evaluateAll(vs =>
      vs.filter(v => !v.classList.contains('is-front') && v.getAttribute('src') && v.readyState >= 3).length),
    { timeout: 15000 }).toBe(1);

    // Five clip changes: two passes through the pool, and a bit.
    await expect.poll(() => page.evaluate(() => window.__bgWatch.shown.length),
      { timeout: 60000 }).toBeGreaterThanOrEqual(6);
    const log = await page.evaluate(() => window.__bgWatch);
    expect(log.blank).toBe(0);
    expect(log.frames).toBeGreaterThan(50);
    const ids = shownIds(log);
    expect([...ids.slice(0, 3)].sort()).toEqual([1, 2, 3]);
    for (let i = 1; i < ids.length; i++) expect(ids[i]).not.toBe(ids[i - 1]);
    // Every clip was fetched before it was needed, not at its turn.
    expect(requested.length).toBeGreaterThanOrEqual(ids.length);
  });

  test('a next clip slower than the current one: the last frame holds until it plays', async ({ page }) => {
    // 2.5 s to first byte for 2 s clips, as on the live server.
    await serve(page, background({ video_ids: [1, 2] }), { delayMs: 2500 });
    await watchFrames(page);
    await page.goto('/app');
    await expect.poll(() => page.evaluate(() => window.__bgWatch.shown.length),
      { timeout: 60000 }).toBeGreaterThanOrEqual(3);
    const log = await page.evaluate(() => window.__bgWatch);
    expect(log.blank).toBe(0);
  });

  test('a clip that fails is skipped', async ({ page }) => {
    const requested = await serve(page, background(), { broken: [2] });
    await watchFrames(page);
    await page.goto('/app');
    await expect.poll(() => page.evaluate(() => window.__bgWatch.shown.length),
      { timeout: 60000 }).toBeGreaterThanOrEqual(4);
    const log = await page.evaluate(() => window.__bgWatch);
    expect(log.blank).toBe(0);
    expect(shownIds(log)).not.toContain(2);
    // Tried once, then dropped for the visit.
    expect(requested.filter(id => id === 2).length).toBeLessThanOrEqual(1);
  });
});

test.describe('the default background', () => {
  test("an older server's 'webgl' mode draws the theme gradient and loads no three.js", async ({ page }) => {
    const external = [];
    page.on('request', r => { if (/three|es-module-shims|textures\//.test(r.url())) external.push(r.url()); });
    await page.addInitScript(() => {
      // A visitor who picked the earth before it was removed.
      localStorage.setItem('txwtf_background_mode', 'webgl');
    });
    await serve(page, { ...background({ video_ids: [] }), mode: 'webgl', webgl_type: 'earth' });
    await page.goto('/app');
    const container = page.locator('#background-container');
    await expect(container).toHaveClass(/theme-active/);
    await expect(container.locator('canvas, video')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('txwtf_background_mode'))).toBeNull();
    const image = await container.evaluate(el => getComputedStyle(el).backgroundImage);
    expect(image).toContain('linear-gradient');
    expect(external).toEqual([]);
  });
});
