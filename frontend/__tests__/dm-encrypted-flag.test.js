/**
 * The Messages screen never sends plaintext into an encrypted conversation
 * because its flag was stale or unknown (txwtf DM3c point 6, the SPA's part):
 *
 * - a conversation the list hasn't cached is read before it's shown or sent;
 * - the flag is set again on social.dm_conversation_encrypted, on an encrypted
 *   message, and on a DM notification for the open conversation;
 * - a 409 E2EEConversationEncrypted keeps the draft and offers to seal it;
 * - encrypted messages have no reaction controls (the reactions routes take
 *   plaintext message ids).
 *
 * app.js isn't a module, so the real functions are cut out of it and run
 * with stubs for the network and the UI (as app-route-contract.test.js does).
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

const DM_FUNCTIONS = [
    '_dmConvIsEncrypted',
    '_dmSetEncrypted',
    '_dmFetchConversation',
    'handleDMConversationEncrypted',
    '_dmOnMessageNotification',
    '_dmIsEncryptedRefusal',
    '_dmOnEncryptedRefusal',
    'selectConversation',
    'sendDMMessage',
    'handleDMMessageReceived',
    'handleNotificationEvent',
];

/** The conversation list as TX.WTF pages it: newest first, limit/offset. */
function serverList(rows) {
    return jest.fn(async (limit, offset) => rows.slice(offset, offset + limit));
}

function setup({ conversations = [], selected = null, server = [] } = {}) {
    document.body.innerHTML = `
        <div id="dm-conversations-container"></div>
        <div id="dm-no-conversation-selected"></div>
        <div id="dm-messages-container" class="is-hidden"></div>
        <div id="dm-messages-list"><div id="dm-messages-content"></div></div>
        <textarea id="dm-message-input"></textarea>`;
    const dmState = {
        conversations,
        selectedConversationId: selected ? selected.id : null,
        selectedConversation: selected,
        messages: [],
        pendingFiles: [],
        existingAttachmentIds: [],
        lockPriceScrip: null,
        expireInSeconds: null,
    };
    const spies = {
        api: {
            getConversations: serverList(server),
            sendDirectMessage: jest.fn(async () => ({ id: 1, sender_id: 7 })),
            markConversationRead: jest.fn(async () => null),
            url: (p) => p,
            token: 't',
        },
        state: { user: { id: 7 }, currentScreen: 'messages' },
        loadConversationMessages: jest.fn(async () => undefined),
        _loadEncryptedConversationMessages: jest.fn(async () => undefined),
        _sendEncryptedDMMessage: jest.fn(async () => undefined),
        _updateDMEncryptionToggle: jest.fn(),
        confirm: jest.fn(() => true),
        showLoading: jest.fn(),
        hideLoading: jest.fn(),
        showError: jest.fn(),
        showInfo: jest.fn(),
        showNotification: jest.fn(),
        handleApiError: jest.fn(),
        updateNotificationBadge: jest.fn(),
        loadConversations: jest.fn(),
        renderDMMessage: jest.fn(() => '<article></article>'),
        clearDMAttachments: jest.fn(),
        _resetDMLockToggle: jest.fn(),
        _resetDMDisappearToggle: jest.fn(),
    };
    const globals = { dmState, DM_FETCH_PAGE: 2, DM_FETCH_PAGES: 3, ...spies };
    const fns = loadAppFunctions(DM_FUNCTIONS, globals);
    return { dmState, ...spies, ...fns };
}

const draft = (text) => {
    document.getElementById('dm-message-input').value = text;
};

describe('the conversation as the server has it (_dmFetchConversation)', () => {
    test('pages the list until it finds it, and records it encrypted', async () => {
        const row = { id: 9, is_encrypted: false };
        const t = setup({
            conversations: [row],
            selected: row,
            server: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 9, is_encrypted: true }],
        });
        const got = await t._dmFetchConversation(9);
        expect(got).toEqual({ id: 9, is_encrypted: true });
        expect(t.api.getConversations.mock.calls).toEqual([
            [2, 0],
            [2, 2],
        ]);
        expect(row.is_encrypted).toBe(true);
        expect(t._updateDMEncryptionToggle).toHaveBeenCalledWith(row);
    });

    test('is null past the list, or past the pages it reads', async () => {
        let t = setup({ server: [{ id: 1 }, { id: 2 }, { id: 3 }] });
        expect(await t._dmFetchConversation(9)).toBeNull();
        expect(t.api.getConversations).toHaveBeenCalledTimes(2);
        t = setup({ server: [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({ id })) });
        expect(await t._dmFetchConversation(8)).toBeNull();
        expect(t.api.getConversations).toHaveBeenCalledTimes(3);
    });
});

describe('the flag set again', () => {
    test('social.dm_conversation_encrypted reloads the open conversation sealed', () => {
        const open = { id: 4, is_encrypted: false };
        const other = { id: 5, is_encrypted: false };
        const t = setup({ conversations: [open, other], selected: open });
        t.handleDMConversationEncrypted({ conversation_id: 5 });
        expect(other.is_encrypted).toBe(true);
        expect(t.loadConversationMessages).not.toHaveBeenCalled();
        t.handleDMConversationEncrypted({ conversation_id: 4 });
        expect(open.is_encrypted).toBe(true);
        expect(t.loadConversationMessages).toHaveBeenCalledTimes(1);
        t.handleDMConversationEncrypted({ conversation_id: 4 });
        expect(t.loadConversationMessages).toHaveBeenCalledTimes(1);
    });

    test('the open conversation fetched apart from the list is updated too', () => {
        const row = { id: 4, is_encrypted: false };
        const fetched = { id: 4, is_encrypted: false };
        const t = setup({ conversations: [row], selected: fetched });
        expect(t._dmSetEncrypted(4)).toBe(true);
        expect(row.is_encrypted).toBe(true);
        expect(fetched.is_encrypted).toBe(true);
    });

    test('an encrypted message marks its conversation, open or not', () => {
        const open = { id: 4, is_encrypted: false };
        const other = { id: 5, is_encrypted: false };
        const t = setup({ conversations: [open, other], selected: open });
        t.handleDMMessageReceived({
            data: { conversation_id: 5, message: { id: 1, sender_id: 8, is_encrypted: true } },
        });
        expect(other.is_encrypted).toBe(true);
        t.handleDMMessageReceived({
            data: { conversation_id: 4, message: { id: 2, sender_id: 8, is_encrypted: true } },
        });
        expect(open.is_encrypted).toBe(true);
        expect(t._loadEncryptedConversationMessages).toHaveBeenCalledWith(open);
    });

    test("a DM notification for the open conversation reads its flag again", async () => {
        const open = { id: 4, is_encrypted: false };
        const t = setup({ conversations: [open], selected: open, server: [{ id: 4, is_encrypted: true }] });
        t.handleNotificationEvent({
            metadata: { event_subtype: 'notification.created' },
            data: { message: 'New message', notification_type: 'direct_message', related_id: 4 },
        });
        await new Promise((r) => setTimeout(r, 0));
        expect(t.api.getConversations).toHaveBeenCalled();
        expect(open.is_encrypted).toBe(true);
        expect(t.loadConversationMessages).toHaveBeenCalledTimes(1);
    });

    test('one for another conversation, or a still-plaintext one, reloads nothing', async () => {
        const open = { id: 4, is_encrypted: false };
        let t = setup({ conversations: [open], selected: open, server: [{ id: 4, is_encrypted: false }] });
        await t._dmOnMessageNotification(5);
        expect(t.api.getConversations).not.toHaveBeenCalled();
        await t._dmOnMessageNotification(4);
        expect(t.api.getConversations).toHaveBeenCalled();
        expect(t.loadConversationMessages).not.toHaveBeenCalled();
        const sealed = { id: 4, is_encrypted: true };
        t = setup({ conversations: [sealed], selected: sealed });
        await t._dmOnMessageNotification(4);
        expect(t.api.getConversations).not.toHaveBeenCalled();
    });
});

describe('opening a conversation the list has not cached (selectConversation)', () => {
    test('reads it first, so an encrypted one opens sealed', async () => {
        const t = setup({ server: [{ id: 3 }, { id: 9, is_encrypted: true }] });
        await t.selectConversation(9);
        expect(t.dmState.selectedConversation).toEqual({ id: 9, is_encrypted: true });
        expect(t.loadConversationMessages).toHaveBeenCalled();
    });

    test("says so when it can't be read, and loads nothing", async () => {
        const t = setup({ server: [] });
        await t.selectConversation(9);
        expect(t.dmState.selectedConversation).toBeNull();
        expect(t.loadConversationMessages).not.toHaveBeenCalled();
        expect(document.getElementById('dm-messages-content').textContent).toContain(
            "couldn't be loaded"
        );
    });
});

describe('sending (sendDMMessage)', () => {
    test('an unknown conversation is read first, and an encrypted one sealed', async () => {
        const t = setup({ server: [{ id: 9, is_encrypted: true }] });
        t.dmState.selectedConversationId = 9;
        draft('hello');
        await t.sendDMMessage();
        expect(t._sendEncryptedDMMessage).toHaveBeenCalledWith(
            { id: 9, is_encrypted: true },
            'hello'
        );
        expect(t.api.sendDirectMessage).not.toHaveBeenCalled();
    });

    test("nothing is sent when it can't be read, and the draft stays", async () => {
        const t = setup({ server: [] });
        t.dmState.selectedConversationId = 9;
        draft('hello');
        await t.sendDMMessage();
        expect(t.api.sendDirectMessage).not.toHaveBeenCalled();
        expect(t._sendEncryptedDMMessage).not.toHaveBeenCalled();
        expect(t.showError).toHaveBeenCalled();
        expect(document.getElementById('dm-message-input').value).toBe('hello');
    });

    function refusal() {
        const e = new Error(
            'This conversation is end-to-end encrypted (E2EEConversationEncrypted)'
        );
        e.status = 409;
        return e;
    }

    test('a 409 E2EEConversationEncrypted keeps the draft and offers to seal it', async () => {
        const conv = { id: 4, is_encrypted: false };
        const t = setup({ conversations: [conv], selected: conv });
        t.api.sendDirectMessage.mockRejectedValueOnce(refusal());
        draft('hello');
        await t.sendDMMessage();
        expect(conv.is_encrypted).toBe(true);
        expect(t.loadConversationMessages).toHaveBeenCalled();
        expect(t.confirm).toHaveBeenCalled();
        expect(t._sendEncryptedDMMessage).toHaveBeenCalledWith(conv, 'hello');
        expect(t.handleApiError).not.toHaveBeenCalled();
    });

    test('declining keeps the draft and sends nothing', async () => {
        const conv = { id: 4, is_encrypted: false };
        const t = setup({ conversations: [conv], selected: conv });
        t.api.sendDirectMessage.mockRejectedValueOnce(refusal());
        t.confirm.mockReturnValueOnce(false);
        draft('hello');
        await t.sendDMMessage();
        expect(t._sendEncryptedDMMessage).not.toHaveBeenCalled();
        expect(document.getElementById('dm-message-input').value).toBe('hello');
    });

    test('only that refusal: another 409 is an ordinary error', () => {
        const t = setup();
        const bridged = new Error('… (E2EEConversationBridged)');
        bridged.status = 409;
        expect(t._dmIsEncryptedRefusal(refusal())).toBe(true);
        expect(t._dmIsEncryptedRefusal(bridged)).toBe(false);
        expect(t._dmIsEncryptedRefusal({ status: 400, message: '(E2EEConversationEncrypted)' })).toBe(false);
    });
});

describe('reactions on encrypted messages', () => {
    const fns = loadAppFunctions(['escapeHtml', '_renderDMReactions', 'renderDMMessage', '_applyDMReactions'], {
        state: { user: { id: 7 } },
        dmState: { otherUser: null },
        formatRelativeTime: () => 'now',
        _fmtScrip: (n) => String(n),
        _fmtDuration: (n) => String(n),
    });

    test('an encrypted bubble has no reaction controls; a plaintext one has', () => {
        const base = { id: 3, sender_id: 8, content_html: 'hi', created_at: '2026-12-14T00:00:00Z', attachments: [] };
        expect(fns.renderDMMessage(base)).toContain('dm-reactions');
        const sealed = fns.renderDMMessage({ ...base, _encrypted: true });
        expect(sealed).not.toContain('dm-reactions');
        expect(sealed).toContain('data-encrypted="1"');
    });

    test("a reaction event doesn't add them to an encrypted bubble", () => {
        const base = { id: 3, sender_id: 8, content_html: 'hi', created_at: '2026-12-14T00:00:00Z', attachments: [] };
        document.body.innerHTML = `<div id="dm-messages-content">${fns.renderDMMessage({ ...base, _encrypted: true })}</div>`;
        fns._applyDMReactions(3, [{ emoji: 'heart', unicode: '❤', count: 1 }]);
        expect(document.querySelector('.dm-reactions')).toBeNull();
    });

    test("the socket handles the new event, under the backend's name once it has one", () => {
        expect(APP_JS).toContain("api.ws.on('social.dm_conversation_encrypted'");
        // events.json comes from the backend (tests/test_events_fixture.py),
        // which names this event once TX.WTF emits it.
        const events = JSON.parse(
            fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'events.json'), 'utf8')
        );
        const name = events.event_types.DM_CONVERSATION_ENCRYPTED;
        if (name) expect(name).toBe('social.dm_conversation_encrypted');
    });
});
