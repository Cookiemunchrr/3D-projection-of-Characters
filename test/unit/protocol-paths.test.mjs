// pet:// paths that must be refused before anything resolves or touches them
// (review-fix round 2, investigation). On Windows, "//server/share" is a UNC
// path: even checking whether it exists opens an SMB connection. The rules are
// checked with Windows semantics (path.win32) on any machine; the real app on
// real Windows has NOT been run by these tests.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, describe, it, mock } from 'node:test';

const require = createRequire(import.meta.url);
const fs = require('node:fs'); // the module object protocol.cjs uses, so disk access can be watched
const { isUnsafeRequestPath, resolveRequest } = require('../../electron/protocol.cjs');

/** What the old code resolved a request to on Windows (before the early check). */
const windowsTarget = (rest) => path.win32.resolve(/^[A-Za-z]:\//.test(rest) ? rest : `/${rest}`);

const REFUSED_ON_WINDOWS = {
    'UNC share': '/server/share/model.png',
    'UNC share with backslashes': '\\\\server\\share\\model.png'.replaceAll('\\', '/').slice(1),
    'device namespace (?)': '/?/C:/Users/me/model.png',
    'device namespace (.)': '/./pipe/secret',
    'long UNC': '/?/UNC/server/share/model.png',
    'empty segment': 'C:/models//server/share/x.png',
    'alternate data stream': 'C:/models/body.png:hidden',
    'drive-relative path': 'C:models/body.png',
    'reserved device name': 'C:/models/con.png',
    'reserved name with spaces and dots': 'C:/models/NUL .png',
    'COM port': 'C:/models/com1',
    'NUL byte': 'C:/models/a\0.png',
};

afterEach(() => mock.restoreAll());

describe('isUnsafeRequestPath (Windows rules)', () => {
    for (const [label, rest] of Object.entries(REFUSED_ON_WINDOWS)) {
        it(`refuses_${label.replaceAll(' ', '_')}`, () => {
            assert.equal(isUnsafeRequestPath(rest, { platform: 'win32' }), true, `${rest} → ${windowsTarget(rest)}`);
        });
    }

    it('theOldResolutionReallyMadeUncAndDevicePaths', () => {
        // the reason for the check: without it these became network or device paths
        assert.equal(windowsTarget('/server/share/x.png'), '\\\\server\\share\\x.png');
        assert.equal(windowsTarget('/?/C:/x'), '\\\\?\\C:\\x');
        assert.equal(windowsTarget('/./pipe/x'), '\\\\.\\pipe\\x');
    });

    it('allows_ordinaryLibraryPaths', () => {
        for (const rest of ['C:/Users/me/AppData/Roaming/pet/models/Wolf/body.png', 'D:/MMD/モデル/顔.png',
            'C:/models/console.png', 'C:/models/my con.png']) {
            assert.equal(isUnsafeRequestPath(rest, { platform: 'win32' }), false, rest);
        }
    });
});

describe('isUnsafeRequestPath (macOS / Linux rules)', () => {
    it('refuses_leadingOrDoubleSlashesAndNul', () => {
        for (const rest of ['/etc/passwd', 'Users/me//x.png', 'Users/me/a\0.png']) {
            assert.equal(isUnsafeRequestPath(rest, { platform: 'darwin' }), true, rest);
        }
    });

    it('allows_ordinaryLibraryPaths', () => {
        for (const rest of ['Users/me/Library/Application Support/pet/models/Wolf/body.png', 'home/me/models/con.png',
            'Users/me/a:b.png']) {
            assert.equal(isUnsafeRequestPath(rest, { platform: 'linux' }), false, rest);
        }
    });
});

describe('resolveRequest', () => {
    const library = {
        resolveServable: () => {
            throw new Error('the library must not be asked about a refused path');
        },
    };

    it('uncShapedRequest_isRefusedWithoutTouchingTheDisk', () => {
        const touched = [];
        for (const name of ['existsSync', 'readdirSync', 'statSync', 'realpathSync']) {
            mock.method(fs, name, (target) => {
                touched.push(`${name} ${target}`);
                throw new Error('no disk access expected');
            });
        }
        for (const url of ['pet://model/_//server/share/x.png', 'pet://model/_/%2F%2Fserver%2Fshare%2Fx.png',
            'pet://model/_//%3F/C:/x.png', 'pet://model/server/share/x.png', 'pet://app//server/share/x.js']) {
            const result = resolveRequest(new URL(url), '/opt/pet/renderer', library);
            assert.ok(result instanceof Response && result.status === 403, url);
        }
        assert.deepEqual(touched, []);
    });
});
