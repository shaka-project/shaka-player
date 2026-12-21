/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

goog.provide('shaka.drm.SessionLocator');

goog.require('shaka.log');
goog.require('shaka.util.BufferUtils');
goog.require('shaka.util.ProtobufParser');
goog.require('shaka.util.Pssh');
goog.require('shaka.util.Uint8ArrayUtils');


/**
 * @summary A set of DRM session locator utility functions.
 */
shaka.drm.SessionLocator = class {
  /**
   * Returns whether the session locator can run on this platform.  It parses
   * the init data with `shaka.util.ProtobufParser`, which needs `BigInt`.
   *
   * @return {boolean}
   */
  static isSupported() {
    return shaka.util.ProtobufParser.isSupported();
  }

  /**
   * Locates a parent session for Entitlement Licensing by parsing the
   * initialization data.
   *
   * @param {string} initDataType
   * @param {!Uint8Array} initData
   * @param {!Array<MediaKeySession>} sessions
   * @return {?MediaKeySession}
   */
  static defaultSessionLocator(initDataType, initData, sessions) {
    if (initDataType != 'cenc' || !shaka.drm.SessionLocator.isSupported()) {
      return null;
    }

    // The `cenc` init data is just a series of PSSH boxes.
    const SessionLocator = shaka.drm.SessionLocator;
    const pssh = new shaka.util.Pssh(initData);
    for (const data of pssh.data) {
      const systemId = shaka.util.Pssh.getSystemId(data);
      if (shaka.util.BufferUtils.equal(
          systemId, SessionLocator.WIDEVINE_SYSTEM_ID_)) {
        const ret = SessionLocator.widevineSessionLocator_(
            shaka.util.Pssh.getPsshData(data), sessions);
        if (ret) {
          return ret;
        }
      }
    }
    return null;
  }

  /**
   * Parses a Widevine initialization data to find the parent session.  This
   * requires newer Widevine CDM version to query the Entitlement key IDs.
   *
   * @param {!Uint8Array} psshData
   * @param {!Array<MediaKeySession>} sessions
   * @return {?MediaKeySession}
   * @private
   */
  static widevineSessionLocator_(psshData, sessions) {
    const info = shaka.util.ProtobufParser.parseProto(psshData, {
      11: 'enum',    // type
      14: '*bytes',  // entitled_keys
    });
    if (info[11] == 2 && info[14]) {  // ENTITLED_KEY
      shaka.log.debug('Widevine ENTITLED_KEY found');

      // For Entitled keys, search for an associated session with a required
      // entitlement keys.
      const array = /** @type {Array<!Uint8Array>} */ (info[14]);
      for (let i = 0; i < array.length; i++) {
        const key = shaka.util.ProtobufParser.parseProto(array[i], {
          1: 'bytes',  // entitlement_key_id
          2: 'bytes',  // key_id
        });
        if (!key[1]) {
          continue;
        }

        for (const session of sessions) {
          const status = session.keyStatuses.get(
              /** @type {!Uint8Array} */ (key[1]));
          if (status == 'usable') {
            // Assume non-overlapping sessions, so just return the first we
            // find.
            return session;
          }
        }
      }
      shaka.log.debug('Could not find a session for ENTITLED_KEY data');
      return null;
    }

    return null;
  }
};


/**
 * @const {!Uint8Array}
 * @private
 */
shaka.drm.SessionLocator.WIDEVINE_SYSTEM_ID_ =
    shaka.util.Uint8ArrayUtils.fromHex('edef8ba979d64acea3c827dcd51d21ed');
