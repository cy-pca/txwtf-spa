/**
 * The Messages screen's lock follows TX.WTF's ``can_encrypt`` (cy-pca/txwtf#96):
 * false when the conversation is bridged or has a guest in it. The lock is
 * then shown disabled, with the SPA's own words for a bridged conversation
 * and plain ones otherwise. A server without the field leaves the lock as it
 * was. A refused encrypt (409 E2EEConversationBridged or
 * E2EEConversationHasGuest) disables it from then on.
 *
 * app.js isn't a module, so the real functions are cut out of it and run
 * with stubs (as dm-encrypted-flag.test.js does).
 */

const fs = require('fs');
const path = require('path');

const APP_JS = fs.readFileSync(
    path.join(__dirname, '..', '..', 'web', 'js', 'app.js'),
    'utf8'
);

function extractFunction(source, name) {
    const re = new RegExp(`^(async )?function ${name}\\(`, 'm');
    const match = re.exec(source);
    if (!match) throw new Error(`function ${name} not found in app.js`);
    const end = source.indexOf('\n}\n', match.index);
    if (end < 0) throw new Error(`end of function ${name} not found`);
    return source.slice(match.index, end + 2);
}

function loadAppFunctions(names, globals) {
    const body =
        names.map((n) => extractFunction(APP_JS, n)).join('\n') +
        `\nreturn { ${names.join(', ')} };`;
    const factory = new Function(...Object.keys(globals), body);
    return factory(...Object.values(globals));
}

function setup(conv, enableConversation) {
    document.body.innerHTML = `
        <button id="dm-encryption-toggle-btn" class="is-hidden">
            <i id="dm-encryption-icon" class="fas fa-lock-open"></i>
        </button>`;
    const spies = {
        dmState: { selectedConversation: conv, conversations: [conv] },
        confirm: jest.fn(() => true),
        getMessagingE2EE: jest.fn(async () => ({
            enableConversation: enableConversation || jest.fn(async () => ({})),
        })),
        showLoading: jest.fn(),
        hideLoading: jest.fn(),
        showNotification: jest.fn(),
        handleApiError: jest.fn(),
        loadConversationMessages: jest.fn(async () => undefined),
    };
    const fns = loadAppFunctions(
        [
            '_dmConvIsEncrypted',
            '_dmCantEncrypt',
            '_updateDMEncryptionToggle',
            '_dmIsUnencryptableRefusal',
            'toggleDMEncryption',
        ],
        spies
    );
    return { ...spies, ...fns };
}

const lock = () => {
    const btn = document.getElementById('dm-encryption-toggle-btn');
    const icon = document.getElementById('dm-encryption-icon');
    return { disabled: btn.disabled, hidden: btn.classList.contains('is-hidden'), title: btn.title, icon: icon.className };
};

function refusal(code) {
    const e = new Error(`Refused (${code})`);
    e.status = 409;
    return e;
}

describe('the lock follows can_encrypt', () => {
    test('one that can be encrypted has the open lock, enabled', () => {
        const t = setup({ id: 1, is_encrypted: false, can_encrypt: true });
        t._updateDMEncryptionToggle(t.dmState.selectedConversation);
        expect(lock()).toMatchObject({ disabled: false, hidden: false, icon: 'fas fa-lock-open' });
        expect(lock().title).toContain('Encrypt this conversation');
    });

    test('a server without the field leaves the lock as it was', () => {
        const t = setup({ id: 1, is_encrypted: false });
        t._updateDMEncryptionToggle(t.dmState.selectedConversation);
        expect(lock()).toMatchObject({ disabled: false, icon: 'fas fa-lock-open' });
    });

    test('an encrypted one has the closed lock, as before', () => {
        const t = setup({ id: 1, is_encrypted: true, can_encrypt: false });
        t._updateDMEncryptionToggle(t.dmState.selectedConversation);
        expect(lock()).toMatchObject({ disabled: true, icon: 'fas fa-lock' });
        expect(lock().title).toBe('This conversation is end-to-end encrypted');
    });

    test('a bridged one is disabled, in the SPA\'s words for bridged', () => {
        const t = setup({ id: 1, is_group: true, is_encrypted: false, bridged: true, can_encrypt: false });
        t._updateDMEncryptionToggle(t.dmState.selectedConversation);
        expect(lock()).toMatchObject({ disabled: true, icon: 'fas fa-lock-open' });
        expect(lock().title).toContain('This group reaches a Direct Connect hub');
    });

    test('one that can\'t for another reason is disabled, in plain words', () => {
        const t = setup({ id: 1, is_encrypted: false, bridged: false, can_encrypt: false });
        t._updateDMEncryptionToggle(t.dmState.selectedConversation);
        expect(lock()).toMatchObject({ disabled: true, icon: 'fas fa-lock-open' });
        expect(lock().title).toBe("This conversation can't be end-to-end encrypted");
    });
});

describe('turning encryption on (toggleDMEncryption)', () => {
    test("does nothing for one that can't be encrypted", async () => {
        const t = setup({ id: 1, is_encrypted: false, can_encrypt: false });
        await t.toggleDMEncryption();
        expect(t.confirm).not.toHaveBeenCalled();
        expect(t.getMessagingE2EE).not.toHaveBeenCalled();
    });

    test('a refusal for a guest disables the lock from then on', async () => {
        const conv = { id: 1, is_encrypted: false, can_encrypt: true };
        const t = setup(conv, jest.fn(async () => { throw refusal('E2EEConversationHasGuest'); }));
        await t.toggleDMEncryption();
        expect(conv.can_encrypt).toBe(false);
        expect(conv.is_encrypted).toBe(false);
        expect(lock()).toMatchObject({ disabled: true, title: "This conversation can't be end-to-end encrypted" });
        expect(t.handleApiError).toHaveBeenCalled();
    });

    test('a refusal as bridged says bridged', async () => {
        const conv = { id: 1, is_encrypted: false };
        const t = setup(conv, jest.fn(async () => { throw refusal('E2EEConversationBridged'); }));
        await t.toggleDMEncryption();
        expect(conv).toMatchObject({ can_encrypt: false, bridged: true });
        expect(lock().title).toContain('Direct Connect hub');
    });

    test('any other error leaves the lock alone', async () => {
        const conv = { id: 1, is_encrypted: false, can_encrypt: true };
        const other = new Error('Server error');
        other.status = 500;
        const t = setup(conv, jest.fn(async () => { throw other; }));
        await t.toggleDMEncryption();
        expect(conv.can_encrypt).toBe(true);
        expect(t.handleApiError).toHaveBeenCalledWith(other);
        expect(t._dmIsUnencryptableRefusal(refusal('E2EEConversationEncrypted'))).toBe(false);
    });
});
