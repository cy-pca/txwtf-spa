/**
 * Tests for the `videos` SPA background mode (web/js/background-manager.js).
 *
 * Cycle off: ONE random video from the list of social-file attachment IDs
 * loops, muted, for the page load. Cycle on: the clips play one after another
 * in two <video> layers that take turns (VideoCycle), so the screen is never
 * blank between clips: the next clip preloads while the current one plays,
 * the ended clip keeps its last frame until the next is playing, and the next
 * fades in over it. The video URL is `/social/files/<id>/content`.
 *
 * background-manager.js is an ES module and this lane has no Babel transform,
 * so the real file is evaluated with its `export` lines cut off. jsdom has no
 * media playback, so play()/pause()/load(), `paused` and `readyState` are
 * stubbed and the media events are dispatched by hand.
 */

const fs = require('fs');
const path = require('path');

const SOURCE = fs
    .readFileSync(path.join(__dirname, '..', '..', 'web', 'js', 'background-manager.js'), 'utf8')
    .replace(/^export .*$/gm, '');

function loadModule() {
    return new Function(`${SOURCE}\nreturn { BackgroundManager, VideoCycle };`)();
}

const FADE_MS = 800;

let playSpy;
let pauseSpy;
let loadSpy;
let managers = [];

beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const proto = window.HTMLMediaElement.prototype;
    playSpy = jest.spyOn(proto, 'play').mockImplementation(function () {
        this._playing = true;
        return Promise.resolve();
    });
    pauseSpy = jest.spyOn(proto, 'pause').mockImplementation(function () {
        this._playing = false;
    });
    loadSpy = jest.spyOn(proto, 'load').mockImplementation(function () {
        this._playing = false;
        this._readyState = 0;
    });
    Object.defineProperty(proto, 'paused', {
        configurable: true,
        get() { return !this._playing; },
    });
    Object.defineProperty(proto, 'readyState', {
        configurable: true,
        get() { return this._readyState || 0; },
    });
    setHidden(false);
});

afterEach(() => {
    managers.forEach(m => m.destroy());
    managers = [];
    jest.useRealTimers();
    jest.restoreAllMocks();
    delete window.HTMLMediaElement.prototype.paused;
    delete window.HTMLMediaElement.prototype.readyState;
    document.body.innerHTML = '';
});

function setHidden(hidden) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
}

function fire(video, type, readyState) {
    if (readyState !== undefined) video._readyState = readyState;
    if (type === 'ended') video._playing = false;
    video.dispatchEvent(new Event(type));
}

function idOf(video) {
    const m = /\/social\/files\/(\d+)\/content$/.exec(video.getAttribute('src') || '');
    return m ? Number(m[1]) : null;
}

async function start(videos) {
    const { BackgroundManager } = loadModule();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const manager = new BackgroundManager();
    managers.push(manager);
    await manager.init(container, { mode: 'videos', videos });
    return { manager, container };
}

function layers(manager) {
    return manager.videoCycle ? manager.videoCycle.layers() : [];
}

function visible(container) {
    return [...container.querySelectorAll('video.is-visible')];
}

describe('videos background mode: random pick', () => {
    test('Math.random=0 selects the first id', async () => {
        jest.spyOn(Math, 'random').mockReturnValue(0);
        const { container } = await start({ ids: [2, 3, 4], fit: 'cover' });
        const video = container.querySelector('video');
        expect(video.getAttribute('src')).toBe('/social/files/2/content');
    });

    test('Math.random=0.999 selects the last id', async () => {
        jest.spyOn(Math, 'random').mockReturnValue(0.999);
        const { container } = await start({ ids: [2, 3, 4], fit: 'cover' });
        expect(container.querySelector('video').getAttribute('src')).toBe('/social/files/4/content');
    });

    test('one random video per page load: a single layer, looped', async () => {
        jest.spyOn(Math, 'random').mockReturnValue(0.5);
        const { container } = await start({ ids: [2, 3, 4], cycle: false });
        const videos = container.querySelectorAll('video');
        expect(videos).toHaveLength(1);
        expect(videos[0].getAttribute('src')).toBe('/social/files/3/content');
        expect(videos[0].loop).toBe(true);
        expect(playSpy).toHaveBeenCalledTimes(1);
    });
});

describe('videos background mode: the <video> layer', () => {
    test('muted, inline, preloading, decorative, with no controls', async () => {
        const { container } = await start({ ids: [7], fit: 'cover' });
        const video = container.querySelector('video.background-video');
        expect(video.muted).toBe(true);
        expect(video.hasAttribute('muted')).toBe(true);
        expect(video.playsInline).toBe(true);
        expect(video.preload).toBe('auto');
        expect(video.getAttribute('aria-hidden')).toBe('true');
        expect(video.hasAttribute('controls')).toBe(false);
        expect(video.hasAttribute('autoplay')).toBe(false);
        expect(container.classList.contains('attachment-active')).toBe(true);
    });

    test('fit maps to video.style.objectFit; unknown or tile is cover', async () => {
        for (const [fit, expected] of [['cover', 'cover'], ['contain', 'contain'], ['fill', 'fill'],
                                       ['tile', 'cover'], [undefined, 'cover']]) {
            const { container } = await start({ ids: [1], fit });
            expect(container.querySelector('video').style.objectFit).toBe(expected);
        }
    });

    test('stays transparent over the gradient until it is playing', async () => {
        const { container } = await start({ ids: [1] });
        const video = container.querySelector('video');
        expect(video.classList.contains('is-visible')).toBe(false);
        expect(container.classList.contains('media-visible')).toBe(false);
        fire(video, 'playing', 4);
        expect(video.classList.contains('is-visible')).toBe(true);
        expect(container.classList.contains('media-visible')).toBe(true);
    });

    test('a clip that fails leaves the gradient', async () => {
        const { container } = await start({ ids: [1] });
        const video = container.querySelector('video');
        fire(video, 'error');
        expect(visible(container)).toHaveLength(0);
        expect(container.classList.contains('media-visible')).toBe(false);
    });
});

describe('videos background mode: empty list + cleanup', () => {
    test('empty ids injects no video and falls back to theme', async () => {
        const { container } = await start({ ids: [], fit: 'cover' });
        expect(container.querySelector('video')).toBeNull();
        expect(container.classList.contains('theme-active')).toBe(true);
        expect(container.classList.contains('attachment-active')).toBe(false);
    });

    test('cleanup removes the layers and stops their downloads', async () => {
        const { manager, container } = await start({ ids: [2, 3], cycle: true });
        const [front, back] = layers(manager);
        fire(front, 'canplaythrough', 4);
        expect(back.getAttribute('src')).toBeTruthy();
        manager.cleanup();
        expect(container.querySelector('video')).toBeNull();
        expect(front.hasAttribute('src')).toBe(false);
        expect(back.hasAttribute('src')).toBe(false);
        expect(container.classList.contains('attachment-active')).toBe(false);
        // Late events from the old layers change nothing.
        playSpy.mockClear();
        fire(front, 'ended');
        jest.advanceTimersByTime(5 * FADE_MS);
        expect(playSpy).not.toHaveBeenCalled();
    });

    test('the same settings again keep the clip that is playing', async () => {
        const videos = { ids: [2, 3], fit: 'cover', shuffle: true, cycle: true };
        const { manager, container } = await start(videos);
        const before = container.querySelector('video');
        await manager.updateSettings({ mode: 'videos', videos: { ...videos } });
        expect(container.querySelector('video')).toBe(before);
        await manager.updateSettings({ mode: 'videos', videos: { ...videos, fit: 'contain' } });
        expect(container.querySelector('video')).not.toBe(before);
    });
});

describe('videos background mode: cycling without a blank frame', () => {
    test('two layers; the next clip preloads, unplayed, once the first can play through', async () => {
        jest.spyOn(Math, 'random').mockReturnValue(0);
        const { manager } = await start({ ids: [1, 2, 3], cycle: true });
        const [front, back] = layers(manager);
        expect(front.loop).toBe(false);
        expect(idOf(front)).not.toBeNull();
        // Nothing competes with the first clip for the connection yet.
        expect(back.hasAttribute('src')).toBe(false);

        fire(front, 'playing', 3);
        expect(back.hasAttribute('src')).toBe(false);
        fire(front, 'canplaythrough', 4);
        expect(back.preload).toBe('auto');
        expect(idOf(back)).not.toBeNull();
        expect(idOf(back)).not.toBe(idOf(front));
        expect(back._playing).toBeFalsy();
        expect(back.classList.contains('is-visible')).toBe(false);
    });

    test('at the end the old clip holds its last frame until the next is playing, then cross-fades', async () => {
        const { manager, container } = await start({ ids: [1, 2, 3], cycle: true });
        const [first, second] = layers(manager);
        fire(first, 'playing', 4);
        fire(second, 'canplay', 4);

        fire(first, 'ended');
        // The next clip is started, but nothing changes on screen yet.
        expect(second._playing).toBe(true);
        expect(first.classList.contains('is-visible')).toBe(true);
        expect(second.classList.contains('is-visible')).toBe(false);
        jest.advanceTimersByTime(10 * FADE_MS);
        expect(visible(container)).toEqual([first]);

        // The next clip is playing: it fades in over the old one.
        fire(second, 'playing', 4);
        expect(second.classList.contains('is-visible')).toBe(true);
        expect(second.classList.contains('is-front')).toBe(true);
        expect(first.classList.contains('is-front')).toBe(false);
        expect(first.classList.contains('is-visible')).toBe(true);

        // Once it is opaque the old one fades out behind it...
        jest.advanceTimersByTime(FADE_MS);
        expect(first.classList.contains('is-visible')).toBe(false);
        const playingId = idOf(second);
        expect(idOf(first)).not.toBe(playingId);

        // ...and then loads the clip after this one, unplayed.
        const loadsBefore = loadSpy.mock.calls.length;
        jest.advanceTimersByTime(FADE_MS);
        expect(loadSpy.mock.calls.length).toBe(loadsBefore + 1);
        expect(idOf(first)).not.toBe(playingId);
        expect(first._playing).toBeFalsy();
        expect(manager.videoCycle.front).toBe(second);
    });

    test('a slow next clip: the old frame stays until it plays, however long that takes', async () => {
        const { manager, container } = await start({ ids: [1, 2], cycle: true });
        const [first, second] = layers(manager);
        fire(first, 'playing', 4);
        fire(first, 'ended');
        jest.advanceTimersByTime(30000);
        expect(visible(container)).toEqual([first]);
        fire(second, 'playing', 4);
        expect(visible(container)).toEqual([first, second]);
    });

    test('the first clip ends before the next started loading: it loads, plays, then swaps', async () => {
        const { manager } = await start({ ids: [1, 2], cycle: true });
        const [first, second] = layers(manager);
        fire(first, 'playing', 3); // never reached canplaythrough
        expect(second.hasAttribute('src')).toBe(false);
        fire(first, 'ended');
        expect(second.hasAttribute('src')).toBe(true);
        expect(second._playing).toBe(true);
        fire(second, 'playing', 4);
        expect(manager.videoCycle.front).toBe(second);
    });

    test('a pass plays every clip once; the next pass does not repeat the last clip first', async () => {
        const ids = [1, 2, 3, 4];
        const { manager, container } = await start({ ids, cycle: true });
        const played = [];
        let front = manager.videoCycle.front;
        fire(front, 'playing', 4);
        for (let i = 0; i < 12; i++) {
            front = manager.videoCycle.front;
            const back = manager.videoCycle.back;
            played.push(idOf(front));
            fire(front, 'ended');
            fire(back, 'playing', 4);
            // Never a frame without a visible layer.
            expect(visible(container).length).toBeGreaterThan(0);
            jest.advanceTimersByTime(2 * FADE_MS);
            fire(manager.videoCycle.front, 'canplaythrough', 4);
        }
        for (let pass = 0; pass < 3; pass++) {
            expect([...played.slice(pass * 4, pass * 4 + 4)].sort()).toEqual(ids);
        }
        for (let i = 1; i < played.length; i++) {
            expect(played[i]).not.toBe(played[i - 1]);
        }
    });

    test('a pool of one just loops in one layer', async () => {
        const { container } = await start({ ids: [7], cycle: true });
        const videos = container.querySelectorAll('video');
        expect(videos).toHaveLength(1);
        expect(videos[0].loop).toBe(true);
    });
});

describe('videos background mode: clips that fail', () => {
    test('a next clip that fails is skipped, and not tried again', async () => {
        jest.spyOn(Math, 'random').mockReturnValue(0);
        const { manager } = await start({ ids: [1, 2, 3], cycle: true });
        const [first, second] = layers(manager);
        fire(first, 'playing', 4);
        const broken = idOf(second);
        fire(second, 'error');
        expect(idOf(second)).not.toBe(broken);
        expect(idOf(second)).not.toBe(idOf(first));
        expect(manager.videoCycle.urls).not.toContain(`/social/files/${broken}/content`);
    });

    test('the first clip fails: the next one loads, plays and is shown', async () => {
        const { manager, container } = await start({ ids: [1, 2], cycle: true });
        const [first, second] = layers(manager);
        fire(first, 'error');
        expect(visible(container)).toHaveLength(0);
        expect(second._playing).toBe(true);
        fire(second, 'playing', 4);
        expect(visible(container)).toEqual([second]);
        jest.advanceTimersByTime(2 * FADE_MS);
        // Only one clip is left, so it loops.
        expect(second.loop).toBe(true);
    });

    test('every other clip fails: the one on screen loops', async () => {
        const { manager } = await start({ ids: [1, 2], cycle: true });
        const [first, second] = layers(manager);
        fire(first, 'playing', 4);
        fire(first, 'ended');
        playSpy.mockClear();
        fire(second, 'error');
        expect(first.loop).toBe(true);
        expect(playSpy.mock.instances).toContain(first);
    });

    test('every clip fails: the gradient shows', async () => {
        const { manager, container } = await start({ ids: [1, 2, 3], cycle: true });
        const [first, second] = layers(manager);
        fire(first, 'error');
        fire(second, 'error');
        fire(second, 'error');
        expect(visible(container)).toHaveLength(0);
        expect(manager.videoCycle.urls).toEqual([]);
    });
});

describe('videos background mode: tab visibility', () => {
    test('a hidden tab pauses the clip on screen; showing it resumes', async () => {
        const { manager } = await start({ ids: [1, 2], cycle: true });
        const front = manager.videoCycle.front;
        fire(front, 'playing', 4);
        setHidden(true);
        document.dispatchEvent(new Event('visibilitychange'));
        expect(pauseSpy.mock.instances).toContain(front);
        expect(front._playing).toBe(false);
        playSpy.mockClear();
        setHidden(false);
        document.dispatchEvent(new Event('visibilitychange'));
        expect(playSpy.mock.instances).toEqual([front]);
    });

    test('after cleanup, visibility changes touch nothing', async () => {
        const { manager } = await start({ ids: [1, 2], cycle: true });
        manager.cleanup();
        pauseSpy.mockClear();
        setHidden(true);
        document.dispatchEvent(new Event('visibilitychange'));
        expect(pauseSpy).not.toHaveBeenCalled();
    });
});
