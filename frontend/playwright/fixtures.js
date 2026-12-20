/**
 * Shared Playwright fixtures for the SPA suite.
 *
 * Drop-in replacement for `require('@playwright/test')`: re-exports everything
 * from the base module, but with a `test` whose `page` prefers reduced motion.
 *
 * Why: the page background's theme gradient drifts slowly (web/css/app.css,
 * "Background Container"), and headless CI composites every frame of it in
 * software, on every page of every test. Under prefers-reduced-motion the
 * gradient holds still, which is all these specs need. Until 2026-12 this
 * fixture kept the three.js WebGL earth, then the default background, from
 * software-rendering through SwiftShader for the same reason.
 */
const base = require('@playwright/test');

const test = base.test.extend({
    page: async ({ page }, use) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await use(page);
    },
});

module.exports = { ...base, test, expect: base.expect };
