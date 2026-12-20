/**
 * Background Manager
 *
 * Manages the page background in #background-container. Supports three modes:
 * - theme: the default, a CSS gradient drawn from the theme's colours
 *   (web/css/app.css, "Background Container")
 * - attachment: an image (or a video URL) from a social media attachment
 * - videos: a video from a list of attachments, one per page load or cycling
 *
 * The gradient is the container's own background, so it is also the base
 * layer under images and videos: they fade in over it once they have a frame
 * to show, and it is what shows if they never load.
 *
 * Any other mode, such as the 'webgl' an older server or browser may still
 * have stored, is drawn as the gradient.
 */

const MODES = ['theme', 'attachment', 'videos'];

// Attachment fit modes
const FIT_MODES = {
    fill: { backgroundSize: '100% 100%', backgroundRepeat: 'no-repeat' },
    cover: { backgroundSize: 'cover', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' },
    contain: { backgroundSize: 'contain', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' },
    tile: { backgroundSize: 'auto', backgroundRepeat: 'repeat' }
};

// How long a video clip takes to fade in over the previous one. Keep in step
// with the .background-media transition in app.css.
const VIDEO_FADE_MS = 800;

/**
 * The mode to draw for a stored mode: itself if it is one we have, else the
 * gradient.
 */
function normalizeMode(mode) {
    return MODES.includes(mode) ? mode : 'theme';
}

/**
 * Plays one or more background clips in a pair of <video> layers, so that
 * there is never a blank frame between two clips.
 *
 * - One clip loops in a single layer.
 * - With more, the layers take turns. While the front one plays, the back one
 *   loads the next clip (preload="auto"). When the front clip ends it keeps
 *   its last frame on screen; the back clip starts, and fades in over it once
 *   it is actually playing. Each pass through the pool is a fresh random
 *   order that does not repeat the clip just played.
 * - A clip that fails to load is dropped from the pool for this visit. With
 *   one clip left it loops; with none, the gradient shows.
 * - A hidden tab pauses the clip on screen, and showing the tab resumes it.
 */
class VideoCycle {
    /**
     * @param {HTMLElement} container
     * @param {string[]} urls - the pool; one URL means a looped clip
     * @param {string} fit - 'fill' | 'contain' | 'cover'
     * @param {Object} [opts]
     * @param {Function} [opts.onVisible] - called when a clip first shows
     */
    constructor(container, urls, fit, opts = {}) {
        this.container = container;
        this.urls = urls.slice();
        this.fit = fit;
        this.onVisible = opts.onVisible || null;
        this.queue = [];
        this.lastTaken = null;
        this.front = null;
        this.back = null;
        this.frontUrl = null;
        this.backUrl = null;
        this.frontShown = false;
        this.waiting = false;   // the front clip ended; the back one is starting
        this.fading = false;    // a cross-fade is under way
        this.fadeTimer = null;
        this.pausedForHidden = false;
        this.stopped = false;

        this._onEvent = (event) => this._handle(event);
        this._onVisibility = () => this._visibilityChanged();
    }

    start() {
        this.front = this._createLayer();
        if (this.urls.length > 1) {
            this.back = this._createLayer();
        }
        document.addEventListener('visibilitychange', this._onVisibility);

        this.frontUrl = this._take();
        this.front.loop = this.urls.length === 1;
        this._load(this.front, this.frontUrl);
        this._play(this.front);
    }

    stop() {
        this.stopped = true;
        clearTimeout(this.fadeTimer);
        document.removeEventListener('visibilitychange', this._onVisibility);
        for (const video of [this.front, this.back]) {
            if (!video) continue;
            for (const type of VideoCycle.EVENTS) {
                video.removeEventListener(type, this._onEvent);
            }
            video.pause();
            // Dropping the source stops any download still running.
            video.removeAttribute('src');
            video.load();
            if (video.parentNode) video.parentNode.removeChild(video);
        }
        this.front = this.back = null;
    }

    /** The <video> elements, front first. */
    layers() {
        return [this.front, this.back].filter(Boolean);
    }

    _createLayer() {
        const video = document.createElement('video');
        video.className = 'background-media background-video';
        video.muted = true;
        video.defaultMuted = true;
        video.setAttribute('muted', '');
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.setAttribute('aria-hidden', 'true');
        video.disablePictureInPicture = true;
        video.preload = 'auto';
        video.style.objectFit = this.fit === 'fill' || this.fit === 'contain' ? this.fit : 'cover';
        for (const type of VideoCycle.EVENTS) {
            video.addEventListener(type, this._onEvent);
        }
        this.container.appendChild(video);
        return video;
    }

    _load(video, url) {
        video.src = url;
        video.load();
    }

    _play(video) {
        const result = video.play();
        if (result && typeof result.catch === 'function') {
            result.catch(err => {
                // Autoplay can be refused (power saving, browser policy); the
                // gradient stays until something plays.
                if (!this.stopped) console.warn('Background video play failed:', err);
            });
        }
    }

    /**
     * The next clip for the back layer: the rest of this pass, then a new
     * shuffled pass that does not start with the clip taken last.
     */
    _take() {
        if (!this.queue.length) {
            const next = shuffled(this.urls);
            if (next.length > 1 && next[0] === this.lastTaken) {
                [next[0], next[1]] = [next[1], next[0]];
            }
            this.queue = next;
        }
        this.lastTaken = this.queue.shift();
        return this.lastTaken;
    }

    _drop(url) {
        this.urls = this.urls.filter(u => u !== url);
        this.queue = this.queue.filter(u => u !== url);
    }

    _handle(event) {
        if (this.stopped) return;
        const video = event.target;
        const isFront = video === this.front;
        switch (event.type) {
            case 'playing':
                if (isFront) {
                    if (!this.frontShown) this._show(video);
                    if (video.readyState >= 4) this._preloadNext();
                } else if (this.waiting) {
                    this._swap();
                }
                break;
            case 'canplaythrough':
                // The front clip can play to its end without stalling, so the
                // next one may now share the connection.
                if (isFront) this._preloadNext();
                break;
            case 'ended':
                if (isFront) this._frontEnded();
                break;
            case 'error':
                if (isFront) this._frontFailed();
                else this._backFailed();
                break;
        }
    }

    _show(video) {
        this.frontShown = true;
        video.classList.add('is-visible', 'is-front');
        if (this.onVisible) this.onVisible();
    }

    /**
     * Load the next clip into the back layer, unless it already has one. The
     * clip on screen is in the pool too, so that takes two clips, or one when
     * the clip on screen failed and is waiting for a replacement.
     */
    _preloadNext() {
        if (!this.back || this.backUrl || this.fading) return;
        if (this.urls.length < (this.waiting ? 1 : 2)) return;
        this.backUrl = this._take();
        if (this.backUrl === this.frontUrl && this.urls.length > 1) {
            this.backUrl = this._take();
        }
        this._load(this.back, this.backUrl);
        if (this.waiting) this._play(this.back);
    }

    _frontEnded() {
        if (!this.back || this.urls.length < 2) {
            // Nothing else to play: start this one again.
            this.front.loop = true;
            this._play(this.front);
            return;
        }
        // The ended clip keeps its last frame on screen until the next one
        // is playing.
        this.waiting = true;
        if (this.backUrl) this._play(this.back);
        else this._preloadNext();
    }

    _frontFailed() {
        console.warn('Background video failed, skipping it:', this.frontUrl);
        this._drop(this.frontUrl);
        this.front.classList.remove('is-visible', 'is-front');
        this.frontShown = false;
        if (!this.urls.length || !this.back) {
            this.urls = [];
            return; // the gradient shows
        }
        this.waiting = true;
        if (this.backUrl) this._play(this.back);
        else this._preloadNext();
    }

    _backFailed() {
        console.warn('Background video failed, skipping it:', this.backUrl);
        this._drop(this.backUrl);
        this.backUrl = null;
        if (this.urls.length < 2 && this.urls.includes(this.frontUrl)) {
            // Only the clip on screen is left: loop it.
            this.front.loop = true;
            if (this.waiting) {
                this.waiting = false;
                this._play(this.front);
            }
            return;
        }
        this._preloadNext();
    }

    /** The back clip is playing: fade it in over the front one. */
    _swap() {
        const incoming = this.back;
        const outgoing = this.front;
        this.waiting = false;
        this.fading = true;
        this.front = incoming;
        this.back = outgoing;
        this.frontUrl = this.backUrl;
        this.backUrl = null;

        outgoing.classList.remove('is-front');
        this._show(incoming);

        // Once the new clip is opaque, fade the old one out behind it (it
        // shows only in a 'contain' fit's margins), then load the clip after
        // this one into it.
        this.fadeTimer = setTimeout(() => {
            if (this.stopped) return;
            outgoing.classList.remove('is-visible');
            this.fadeTimer = setTimeout(() => {
                if (this.stopped) return;
                this.fading = false;
                outgoing.pause();
                if (this.urls.length < 2 && !this.waiting) {
                    this.front.loop = true;
                    return;
                }
                // Also starts the next clip if this one ended or failed
                // during the fade.
                this._preloadNext();
            }, VIDEO_FADE_MS);
        }, VIDEO_FADE_MS);
    }

    _visibilityChanged() {
        if (this.stopped || !this.front) return;
        if (document.hidden) {
            if (!this.front.paused) {
                this.front.pause();
                this.pausedForHidden = true;
            }
        } else if (this.pausedForHidden) {
            this.pausedForHidden = false;
            this._play(this.waiting && this.backUrl ? this.back : this.front);
        }
    }
}

VideoCycle.EVENTS = ['playing', 'canplaythrough', 'ended', 'error'];

/**
 * Return a shuffled copy of an array (Fisher-Yates).
 */
function shuffled(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

/**
 * BackgroundManager class
 */
class BackgroundManager {
    constructor() {
        this.container = null;
        this.currentMode = 'theme';
        this.attachmentElement = null;
        this.videoCycle = null;
        this.settings = {
            mode: 'theme',
            attachment: { id: null, fit: 'cover', url: null },
            videos: { ids: [], fit: 'cover', shuffle: true, cycle: false }
        };
        this.initialized = false;
    }

    /**
     * Initialize the background manager
     * @param {HTMLElement} container - The background container element
     * @param {Object} settings - Initial settings
     */
    async init(container, settings = null) {
        this.container = container;

        if (settings) {
            this._merge(settings);
        }

        // Apply initial background
        await this.applyBackground();
        this.initialized = true;

        console.log('BackgroundManager initialized with mode:', this.settings.mode);
    }

    _merge(settings) {
        const { webgl, ...rest } = settings || {};
        this.settings = { ...this.settings, ...rest };
        this.settings.mode = normalizeMode(this.settings.mode);
    }

    /**
     * Update settings and apply background
     * @param {Object} settings - New settings
     */
    async updateSettings(settings) {
        const old = JSON.stringify(this.settings);
        this._merge(settings);

        // Only re-apply if something changed, so a clip that is playing
        // keeps playing.
        if (this.initialized && JSON.stringify(this.settings) !== old) {
            await this.applyBackground();
        }
    }

    /**
     * Apply the current background based on settings
     */
    async applyBackground() {
        // Clean up current background first
        this.cleanup();

        switch (this.settings.mode) {
            case 'attachment':
                this.applyAttachmentBackground();
                break;
            case 'videos':
                this.applyVideosBackground();
                break;
            case 'theme':
            default:
                this.applyThemeBackground();
                break;
        }

        this.currentMode = this.settings.mode;
    }

    /**
     * Apply attachment (image/video) background
     */
    applyAttachmentBackground() {
        const { id, fit, url } = this.settings.attachment || {};

        if (!url && !id) {
            console.warn('No attachment URL or ID provided, falling back to theme');
            this.applyThemeBackground();
            return;
        }

        // Use provided URL or construct from attachment ID
        const attachmentUrl = url || `/social/files/${id}/content`;

        this.container.classList.remove('theme-active');
        this.container.classList.add('attachment-active');

        if (this.isVideoUrl(attachmentUrl)) {
            this._startVideos([attachmentUrl], fit);
        } else {
            this._applyImageLayer(attachmentUrl, fit);
        }

        console.log(`Attachment background applied: ${attachmentUrl}`);
    }

    /**
     * An image layer over the gradient, shown once the image has loaded.
     */
    _applyImageLayer(url, fit) {
        const layer = document.createElement('div');
        layer.className = 'background-media background-image';
        layer.setAttribute('aria-hidden', 'true');
        layer.style.backgroundImage = `url("${String(url).replace(/["\\\n\r]/g, encodeURIComponent)}")`;
        Object.assign(layer.style, FIT_MODES[fit] || FIT_MODES.cover);
        this.container.appendChild(layer);
        this.attachmentElement = layer;

        const probe = new Image();
        probe.onload = () => {
            if (this.attachmentElement !== layer) return;
            layer.classList.add('is-visible');
            this._mediaVisible();
        };
        probe.onerror = () => {
            console.warn('Background image failed to load:', url);
        };
        probe.src = url;
    }

    /**
     * Apply videos background from a list of attachment IDs.
     *
     * Two modes, controlled by the admin `cycle` setting:
     *  - cycle off (default): pick ONE random video for this page load and loop
     *    it (original behavior).
     *  - cycle on: play through the pool, advancing to the next video when the
     *    current one ends, reshuffling for a fresh random order each full pass.
     *    A single-video pool just loops.
     */
    applyVideosBackground() {
        const { ids, fit, cycle } = this.settings.videos || {};

        if (!ids || !ids.length) {
            console.warn('No video IDs provided, falling back to theme');
            this.applyThemeBackground();
            return;
        }

        this.container.classList.remove('theme-active');
        this.container.classList.add('attachment-active');

        const urls = ids.map(id => `/social/files/${id}/content`);
        if (cycle && urls.length > 1) {
            this._startVideos(urls, fit);
            console.log(`Videos background applied (cycling ${urls.length})`);
        } else {
            const url = urls[Math.floor(Math.random() * urls.length)];
            this._startVideos([url], fit);
            console.log(`Videos background applied: ${url}`);
        }
    }

    _startVideos(urls, fit) {
        this.videoCycle = new VideoCycle(this.container, urls, fit || 'cover', {
            onVisible: () => this._mediaVisible(),
        });
        this.videoCycle.start();
    }

    _mediaVisible() {
        if (this.container) this.container.classList.add('media-visible');
    }

    /**
     * Apply theme-based CSS background
     */
    applyThemeBackground() {
        this.container.style.cssText = '';
        this.container.classList.remove('attachment-active', 'media-visible');
        this.container.classList.add('theme-active');

        console.log('Theme background applied');
    }

    /**
     * Set background mode
     * @param {string} mode - 'theme', 'attachment' or 'videos'; anything else
     *   draws the theme gradient
     */
    async setMode(mode) {
        if (!MODES.includes(mode)) {
            console.warn(`Unknown background mode ${mode}, using theme`);
        }
        await this.updateSettings({ mode: normalizeMode(mode) });
    }

    /**
     * Set attachment background
     * @param {number} attachmentId - UserFile ID
     * @param {string} fit - Fit mode: 'fill', 'cover', 'contain', 'tile'
     * @param {string} url - Optional direct URL
     */
    async setAttachment(attachmentId, fit = 'cover', url = null) {
        await this.updateSettings({
            mode: 'attachment',
            attachment: { id: attachmentId, fit, url }
        });
    }

    /**
     * Set attachment fit mode
     * @param {string} fit - Fit mode
     */
    async setAttachmentFit(fit) {
        await this.updateSettings({
            attachment: { ...this.settings.attachment, fit }
        });
    }

    /**
     * Set videos background.
     * @param {number[]} ids - List of UserFile IDs
     * @param {string} fit - Fit mode: 'fill', 'cover', 'contain', 'tile'
     * @param {boolean} [cycle] - if provided, override the cycle setting (cycle
     *   through the pool in-session vs. one random per page load)
     */
    async setVideos(ids, fit = 'cover', cycle = undefined) {
        const videos = { ...this.settings.videos, ids: ids || [], fit };
        if (cycle !== undefined) videos.cycle = !!cycle;
        await this.updateSettings({ mode: 'videos', videos });
    }

    /**
     * Get current settings
     */
    getSettings() {
        return { ...this.settings };
    }

    /**
     * Get available fit modes
     */
    getFitModes() {
        return Object.keys(FIT_MODES);
    }

    /**
     * Check if URL is a video
     */
    isVideoUrl(url) {
        const videoExtensions = ['.mp4', '.webm', '.ogg', '.mov'];
        const lowerUrl = url.toLowerCase();
        return videoExtensions.some(ext => lowerUrl.includes(ext));
    }

    /**
     * Cleanup current background
     */
    cleanup() {
        if (this.videoCycle) {
            this.videoCycle.stop();
            this.videoCycle = null;
        }

        // Remove the image layer
        if (this.attachmentElement) {
            if (this.attachmentElement.parentNode) {
                this.attachmentElement.parentNode.removeChild(this.attachmentElement);
            }
            this.attachmentElement = null;
        }

        // Reset container classes
        if (this.container) {
            this.container.classList.remove('attachment-active', 'theme-active', 'media-visible');
        }
    }

    /**
     * Destroy the background manager
     */
    destroy() {
        this.cleanup();
        this.container = null;
        this.initialized = false;
        console.log('BackgroundManager destroyed');
    }
}

// Create singleton instance
const backgroundManager = new BackgroundManager();

// Export both the class and singleton
export { BackgroundManager, VideoCycle, backgroundManager, normalizeMode };
export default backgroundManager;
