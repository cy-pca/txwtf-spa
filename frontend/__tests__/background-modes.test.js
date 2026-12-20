/**
 * The SPA's page background without WebGL (web/js/background-manager.js,
 * web/css/app.css "Background Container").
 *
 * - The default is the theme gradient, which is the container's own CSS, so
 *   it is also what shows under an image or video while it loads.
 * - A mode the app does not have, such as the 'webgl' an older server or an
 *   older visit's localStorage may still hold, draws the gradient and never
 *   errors. Old (`webgl_type`) and new /site/background responses both work.
 * - The three.js earth, its textures and import map are gone.
 *
 * background-manager.js is an ES module and app.js isn't one; both are
 * evaluated from source (see background-videos-mode.test.js and
 * dm-can-encrypt.test.js).
 */

const fs = require('fs');
const path = require('path');

const WEB = path.join(__dirname, '..', '..', 'web');
const MANAGER_JS = fs
    .readFileSync(path.join(WEB, 'js', 'background-manager.js'), 'utf8')
    .replace(/^export .*$/gm, '');
const APP_JS = fs.readFileSync(path.join(WEB, 'js', 'app.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
const APP_CSS = fs.readFileSync(path.join(WEB, 'css', 'app.css'), 'utf8');

function loadManager() {
    return new Function(`${MANAGER_JS}\nreturn { BackgroundManager, normalizeMode };`)();
}

function extractFunction(source, name) {
    const re = new RegExp(`^(async )?function ${name}\\(`, 'm');
    const match = re.exec(source);
    if (!match) throw new Error(`function ${name} not found in app.js`);
    const end = source.indexOf('\n}\n', match.index);
    return source.slice(match.index, end + 2);
}

function loadAppFunctions(names, globals = {}, transform = (src) => src) {
    const consts = /^const BACKGROUND_MODES = .*$/m.exec(APP_JS)[0];
    const body = `${consts}\n` +
        transform(names.map((n) => extractFunction(APP_JS, n)).join('\n')) +
        `\nreturn { ${names.join(', ')} };`;
    return new Function(...Object.keys(globals), body)(...Object.values(globals));
}

// /site/background as an older txwtf answers it, and as one without WebGL.
const OLD_SERVER = {
    mode: 'webgl', webgl_type: 'earth', attachment_id: null, attachment_fit: 'cover',
    attachment_url: null, video_ids: [4, 5], videos_fit: 'cover', videos_cycle: true,
};
const NEW_SERVER = {
    mode: 'videos', attachment_id: null, attachment_fit: 'cover', attachment_url: null,
    video_ids: [4, 5], videos_fit: 'contain', videos_cycle: true,
};

let managers = [];

beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    jest.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    jest.spyOn(window.HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    localStorage.clear();
});

afterEach(() => {
    managers.forEach(m => m.destroy());
    managers = [];
    jest.restoreAllMocks();
    document.body.innerHTML = '';
});

async function init(settings) {
    const { BackgroundManager } = loadManager();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const manager = new BackgroundManager();
    managers.push(manager);
    await manager.init(container, settings);
    return { manager, container };
}

describe('the theme gradient is the default', () => {
    test('no settings: theme mode, nothing in the container', async () => {
        const { manager, container } = await init(null);
        expect(manager.getSettings().mode).toBe('theme');
        expect(container.classList.contains('theme-active')).toBe(true);
        expect(container.children).toHaveLength(0);
    });

    test("a stored 'webgl' mode draws the gradient, and drops the webgl settings", async () => {
        const { manager, container } = await init({ mode: 'webgl', webgl: { type: 'earth' } });
        expect(manager.getSettings().mode).toBe('theme');
        expect(manager.getSettings()).not.toHaveProperty('webgl');
        expect(container.classList.contains('theme-active')).toBe(true);
        expect(container.querySelector('canvas')).toBeNull();
    });

    test("setMode('webgl') or any unknown mode is the gradient, not an error", async () => {
        const { manager, container } = await init({ mode: 'videos', videos: { ids: [1] } });
        expect(container.querySelector('video')).not.toBeNull();
        await manager.setMode('webgl');
        expect(manager.getSettings().mode).toBe('theme');
        expect(container.querySelector('video')).toBeNull();
        expect(container.classList.contains('theme-active')).toBe(true);
        await manager.setMode('sparkles');
        expect(manager.getSettings().mode).toBe('theme');
    });

    test('the manager has no WebGL API left', () => {
        const { BackgroundManager } = loadManager();
        const manager = new BackgroundManager();
        for (const name of ['setWebGLType', 'getWebGLTypes', 'applyWebGLBackground']) {
            expect(manager[name]).toBeUndefined();
        }
        expect(BackgroundManager.isWebGLSupported).toBeUndefined();
    });
});

describe('image backgrounds fade in over the gradient', () => {
    let images;

    beforeEach(() => {
        images = [];
        global.Image = class {
            constructor() { images.push(this); }
        };
    });

    test('the layer is added transparent and shown once the image has loaded', async () => {
        const { container } = await init({ mode: 'attachment', attachment: { id: 9, fit: 'contain' } });
        const layer = container.querySelector('.background-image');
        expect(layer).not.toBeNull();
        expect(layer.style.backgroundImage).toBe('url(/social/files/9/content)');
        expect(layer.style.backgroundSize).toBe('contain');
        expect(layer.classList.contains('is-visible')).toBe(false);
        expect(images[0].src).toBe('/social/files/9/content');
        images[0].onload();
        expect(layer.classList.contains('is-visible')).toBe(true);
        expect(container.classList.contains('media-visible')).toBe(true);
    });

    test('an image that fails leaves the gradient', async () => {
        const { container } = await init({ mode: 'attachment', attachment: { url: '/img/x.png' } });
        images[0].onerror();
        expect(container.querySelector('.background-image.is-visible')).toBeNull();
        expect(container.classList.contains('media-visible')).toBe(false);
    });

    test('a late load for a replaced background is ignored', async () => {
        const { manager, container } = await init({ mode: 'attachment', attachment: { id: 1 } });
        await manager.setMode('theme');
        images[0].onload();
        expect(container.classList.contains('media-visible')).toBe(false);
    });

    test('quotes in the URL cannot break out of url()', async () => {
        const { container } = await init({ mode: 'attachment', attachment: { url: '/a").b{x:y}' } });
        const layer = container.querySelector('.background-image');
        expect(layer.style.backgroundImage).not.toContain('")');
    });

    test('a video attachment URL plays as a looped video', async () => {
        const { container } = await init({ mode: 'attachment', attachment: { url: '/media/bg.webm' } });
        const video = container.querySelector('video');
        expect(video.getAttribute('src')).toBe('/media/bg.webm');
        expect(video.loop).toBe(true);
    });
});

describe('app.js: old and new server responses', () => {
    const { normalizeBackgroundMode, backgroundSettingsFromServer } =
        loadAppFunctions(['normalizeBackgroundMode', 'backgroundSettingsFromServer']);

    test('modes', () => {
        expect(normalizeBackgroundMode('theme')).toBe('theme');
        expect(normalizeBackgroundMode('attachment')).toBe('attachment');
        expect(normalizeBackgroundMode('videos')).toBe('videos');
        expect(normalizeBackgroundMode('webgl')).toBe('theme');
        expect(normalizeBackgroundMode(undefined)).toBe('theme');
    });

    test("an older server's webgl mode and webgl_type", () => {
        const settings = backgroundSettingsFromServer(OLD_SERVER);
        expect(settings.mode).toBe('theme');
        expect(settings).not.toHaveProperty('webgl');
        expect(settings.videos).toEqual({ ids: [4, 5], fit: 'cover', shuffle: true, cycle: true });
    });

    test('a server without webgl_type', () => {
        const settings = backgroundSettingsFromServer(NEW_SERVER);
        expect(settings.mode).toBe('videos');
        expect(settings.videos).toEqual({ ids: [4, 5], fit: 'contain', shuffle: true, cycle: true });
        expect(settings.attachment).toEqual({ id: null, url: null, fit: 'cover' });
    });

    test('an empty response is the gradient', () => {
        expect(backgroundSettingsFromServer({}).mode).toBe('theme');
    });

    test("a visitor's stored 'webgl' preference is dropped for the site default", () => {
        const { getUserBackgroundPreference } = loadAppFunctions(['getUserBackgroundPreference']);
        localStorage.setItem('txwtf_background_mode', 'webgl');
        expect(getUserBackgroundPreference()).toBeNull();
        expect(localStorage.getItem('txwtf_background_mode')).toBeNull();
        localStorage.setItem('txwtf_background_mode', 'theme');
        expect(getUserBackgroundPreference()).toBe('theme');
    });

    test.each([['an older server', OLD_SERVER, 'theme'], ['a newer server', NEW_SERVER, 'videos']])(
        'initializeBackgroundManager with %s', async (_, response, mode) => {
            const { BackgroundManager } = loadManager();
            document.body.innerHTML = '<div id="background-container"></div>';
            const win = {};
            // Its import of background-manager.js gets the module loaded here.
            const { initializeBackgroundManager } = loadAppFunctions(
                ['normalizeBackgroundMode', 'backgroundSettingsFromServer',
                 'getUserBackgroundPreference', 'initializeBackgroundManager'],
                {
                    api: { getBackgroundSettings: async () => response },
                    window: win,
                    updateLoginBackgroundDropdown: () => {},
                    backgroundModule: { BackgroundManager },
                },
                (src) => src.replace("await import('./background-manager.js')", 'backgroundModule'),
            );
            await initializeBackgroundManager();
            managers.push(win.backgroundManager);
            const container = document.getElementById('background-container');
            expect(win.backgroundManager.getSettings().mode).toBe(mode);
            expect(container.querySelector('canvas')).toBeNull();
            expect(container.querySelectorAll('video')).toHaveLength(mode === 'videos' ? 2 : 0);
        });
});

describe('nothing WebGL is left in the web app', () => {
    test('no earth renderer or textures', () => {
        expect(fs.existsSync(path.join(WEB, 'js', 'backgrounds'))).toBe(false);
        expect(fs.existsSync(path.join(WEB, 'textures'))).toBe(false);
    });

    test('index.html: no three.js import map, no WebGL options, one background manager', () => {
        expect(INDEX_HTML).not.toMatch(/importmap|three@|es-module-shims/);
        expect(INDEX_HTML).not.toMatch(/value="webgl"|webgl-settings|WebGL/i);
        // app.js's initializeBackgroundManager() is the only one; the inline
        // module that started a second, WebGL-first manager is gone.
        expect(INDEX_HTML).not.toMatch(/<script type="module">/);
        expect(INDEX_HTML).not.toContain('backgroundManagerReady');
    });

    test('app.css: the container draws the gradient from theme tokens, still under reduced motion', () => {
        const container = /#background-container \{[^}]*\}/.exec(APP_CSS)[0];
        expect(container).toContain('var(--theme-bg-primary)');
        expect(container).toContain('var(--theme-bg-secondary)');
        expect(APP_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*#background-container::before \{\s*animation: none;/);
        expect(APP_CSS).not.toMatch(/webgl/i);
    });
});
