/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

filterDescribe('SessionLocator', isBigIntSupported, () => {
  const SessionLocator = shaka.drm.SessionLocator;
  // cspell:disable
  const widevineEntitledPssh = shaka.util.Uint8ArrayUtils.fromBase64(
      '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' +
      'vGBdYr4PRlVJXdoGTAAAA==');
  // cspell:enable

  it('parses Widevine Entitled Key PSSH', () => {
    const session = createMockSession();
    session.keyStatuses.get.and.returnValue('usable');

    const actual = SessionLocator.defaultSessionLocator(
        'cenc', widevineEntitledPssh, [session]);
    expect(actual).toBe(session);
    expect(session.keyStatuses.get).toHaveBeenCalledWith(
        shaka.util.Uint8ArrayUtils.fromHex(
            '017c26b4292d54d8b11fd7e57da091ab'));
  });

  it('ignores unusable keys', () => {
    const session = createMockSession();
    session.keyStatuses.get.and.returnValue('internal-error');

    const actual = SessionLocator.defaultSessionLocator(
        'cenc', widevineEntitledPssh, [session]);
    expect(actual).toBe(null);
    expect(session.keyStatuses.get).toHaveBeenCalledWith(
        shaka.util.Uint8ArrayUtils.fromHex(
            '017c26b4292d54d8b11fd7e57da091ab'));
  });

  function createMockSession() {
    const session = {
      expiration: NaN,
      closed: Promise.resolve(),
      keyStatuses: {
        get: jasmine.createSpy('get'),
      },
      generateRequest: jasmine.createSpy('generateRequest'),
      load: jasmine.createSpy('load'),
      update: jasmine.createSpy('update'),
      close: jasmine.createSpy('close'),
      remove: jasmine.createSpy('remove'),
      addEventListener: jasmine.createSpy('addEventListener'),
      removeEventListener: jasmine.createSpy('removeEventListener'),
      dispatchEvent: jasmine.createSpy('dispatchEvent'),
      on: {},  // event listeners
    };
    session.generateRequest.and.returnValue(Promise.resolve());
    session.close.and.returnValue(Promise.resolve());
    session.update.and.returnValue(Promise.resolve());
    session.addEventListener.and.callFake((name, callback) => {
      session.on[name] = callback;
    });
    return session;
  }
});

