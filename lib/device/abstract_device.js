/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

goog.provide('shaka.device.AbstractDevice');

goog.require('shaka.device.IDevice');
goog.require('shaka.util.Dom');
goog.require('shaka.util.Lazy');
goog.require('shaka.util.ManifestParserUtils');
goog.require('shaka.util.MimeUtils');


/**
 * @abstract
 * @implements {shaka.device.IDevice}
 */
shaka.device.AbstractDevice = class {
  constructor() {
    /** @private {!shaka.util.Lazy<!shaka.device.IDevice.DeviceType>} */
    this.abstractDeviceType_ = new shaka.util.Lazy(() => {
      const ua = navigator.userAgent.toLowerCase();
      const rules = [
        {
          type: shaka.device.IDevice.DeviceType.VR,
          regex: /oculus|quest/,
        },
        {
          type: shaka.device.IDevice.DeviceType.TV,
          regex: /smart[ _]?tv|android ?tv/,
        },
        {
          type: shaka.device.IDevice.DeviceType.MOBILE,
          regex: /iphone|ipad|ipod|android/,
        },
      ];
      for (const rule of rules) {
        if (rule.regex.test(ua)) {
          return rule.type;
        }
      }
      const uaData = navigator.userAgentData;
      const platform = uaData?.platform?.toLowerCase() || '';
      if (uaData) {
        if (uaData.mobile) {
          return shaka.device.IDevice.DeviceType.MOBILE;
        }
        // Android not mobile, possibly Android TV.
        if (platform.includes('android')) {
          return shaka.device.IDevice.DeviceType.TV;
        }
        return shaka.device.IDevice.DeviceType.DESKTOP;
      }
      return shaka.device.IDevice.DeviceType.DESKTOP;
    });

    /** @private {!shaka.util.Lazy<shaka.device.IDevice.BrowserEngine>} */
    this.browserEngine_ = new shaka.util.Lazy(() => {
      const ua = navigator.userAgent;
      if (navigator.vendor.includes('Apple') &&
          (ua.includes('Version/') || ua.includes('OS/'))) {
        return shaka.device.IDevice.BrowserEngine.WEBKIT;
      }
      if (ua.includes('Edge/')) {
        return shaka.device.IDevice.BrowserEngine.EDGE;
      }
      if (ua.includes('Chrome/')) {
        return shaka.device.IDevice.BrowserEngine.CHROMIUM;
      }
      if (ua.includes('Firefox/')) {
        return shaka.device.IDevice.BrowserEngine.GECKO;
      }
      return shaka.device.IDevice.BrowserEngine.UNKNOWN;
    });
  }

  /**
   * @override
   */
  supportsMediaSource() {
    const mediaSource = window.ManagedMediaSource || window.MediaSource;
    // Browsers that lack a media source implementation will have no reference
    // to |window.MediaSource|. Platforms that we see having problematic media
    // source implementations will have this reference removed via a polyfill.
    if (!mediaSource) {
      return false;
    }

    // Some very old MediaSource implementations didn't have isTypeSupported.
    if (!mediaSource.isTypeSupported) {
      return false;
    }

    return true;
  }

  /**
   * @override
   */
  supportsMediaType(mimeType) {
    const video = shaka.util.Dom.anyMediaElement();
    return video.canPlayType(mimeType) != '';
  }

  /**
   * @override
   */
  supportsMediaCapabilities() {
    return !!navigator.mediaCapabilities;
  }

  /**
   * @override
   */
  getDeviceType() {
    return this.abstractDeviceType_.value();
  }

  /**
   * @override
   */
  getBrowserEngine() {
    return this.browserEngine_.value();
  }

  /**
   * @override
   */
  requiresEncryptionInfoInAllInitSegments(keySystem, contentType) {
    return false;
  }

  /**
   * @override
   */
  requiresClearAndEncryptedInitSegments(keySystem) {
    return false;
  }

  /**
   * @override
   */
  insertEncryptionDataBeforeClear(keySystem) {
    return false;
  }

  /**
   * @override
   */
  requiresTfhdFix(contentType) {
    return false;
  }

  /**
   * @override
   */
  requiresEC3InitSegments() {
    return false;
  }

  /**
   * @override
   */
  requiresTimestampOffsetFudge() {
    // Only legacy Edge (EdgeHTML) needs this.  Chromium, Gecko and WebKit have
    // all been measured to place the first frame of a segment exactly on
    // appendWindowStart for a negative timestampOffset, so they keep the
    // keyframe without any nudge.  Note that BrowserEngine.EDGE means EdgeHTML
    // specifically: Chromium-based Edge reports "Edg/" and maps to CHROMIUM.
    return this.getBrowserEngine() === shaka.device.IDevice.BrowserEngine.EDGE;
  }

  /**
   * @override
   */
  supportsSourceBufferRemoval() {
    const BrowserEngine = shaka.device.IDevice.BrowserEngine;
    const browserEngine = this.getBrowserEngine();
    // Gecko freezes the playback clock when the audio SourceBuffer goes away:
    // currentTime stops with readyState HAVE_ENOUGH_DATA, and no seek or
    // pause/play gets it going again.
    // WebKit stalls when the audio or the video SourceBuffer goes away:
    // video.buffered becomes empty and readyState drops to HAVE_METADATA,
    // although the remaining SourceBuffer has content, and a seek doesn't get
    // it going again.  Only appending to the remaining SourceBuffer does.
    return browserEngine !== BrowserEngine.GECKO &&
        browserEngine !== BrowserEngine.WEBKIT;
  }

  /**
   * @override
   */
  requiresPlayheadNudgeAfterBufferClear() {
    return false;
  }

  /**
   * @override
   */
  requiresSeekAfterBufferReplacement(contentType) {
    return false;
  }

  /**
   * Return the chromium browser version
   * @return {?number}
   * @private
   */
  getChromeVersion_() {
    let browserVersion = null;
    const match = navigator.userAgent.match(/Chrome\/(\d+)/);
    if (match) {
      browserVersion = parseInt(match[1], /* base= */ 10);
    }
    return browserVersion;
  }

  /**
   * @override
   */
  requiresDvvcWorkaround(stream) {
    const browserEngine = this.getBrowserEngine();
    if (browserEngine != shaka.device.IDevice.BrowserEngine.CHROMIUM) {
      return false;
    }

    const chromeVersion = this.getChromeVersion_();
    return stream.type === 'video' &&
      chromeVersion != null &&
      chromeVersion < 94 &&
      stream.supplementalCodecs != stream.codecs &&
      (/dvh1|dvhe/).test(stream.supplementalCodecs);
  }

  /**
   * @override
   */
  supportsSequenceMode() {
    return true;
  }

  /**
   * @override
   */
  supportsSmoothCodecSwitching(keySystem) {
    const sourceBuffer = window.ManagedSourceBuffer || window.SourceBuffer;
    return !!sourceBuffer &&
        // eslint-disable-next-line no-restricted-syntax
        !!sourceBuffer.prototype && !!sourceBuffer.prototype.changeType;
  }

  /**
   * @override
   */
  supportsServerCertificate() {
    return true;
  }

  /**
   * @override
   */
  seekDelay() {
    return 0;
  }

  /**
   * @override
   */
  detectMaxHardwareResolution() {
    return Promise.resolve({width: Infinity, height: Infinity});
  }

  /**
   * @override
   */
  shouldOverrideDolbyVisionCodecs() {
    return false;
  }

  /**
   * @override
   */
  shouldAvoidUseTextDecoderEncoder() {
    return false;
  }

  /**
   * @override
   */
  adjustConfig(config) {
    const deviceType = this.getDeviceType();
    if (deviceType === shaka.device.IDevice.DeviceType.TV ||
        deviceType === shaka.device.IDevice.DeviceType.CONSOLE ||
        deviceType === shaka.device.IDevice.DeviceType.CAST) {
      config.ads.customPlayheadTracker = true;
      config.ads.skipPlayDetection = true;
      config.ads.maxConcurrentMediaElements = 1;
    }
    if (deviceType === shaka.device.IDevice.DeviceType.TV) {
      config.textDisplayer.suspendRenderingWhenHidden = false;
    }
    return config;
  }

  /**
   * @override
   */
  supportsOfflineStorage() {
    return !!window.indexedDB;
  }

  /**
   * @override
   */
  rejectCodecs() {
    return [];
  }

  /**
   * @override
   */
  isStreamSupported(stream) {
    return true;
  }

  /**
   * Returns true if the stream is H.264 video above FHD (1920x1080).
   *
   * @param {shaka.extern.Stream} stream
   * @return {boolean}
   * @protected
   */
  static isAvcAboveFhd(stream) {
    return stream.type === shaka.util.ManifestParserUtils.ContentType.VIDEO &&
        shaka.util.MimeUtils.getNormalizedCodec(stream.codecs) === 'avc' &&
        ((stream.width || 0) > 1920 || (stream.height || 0) > 1080);
  }

  /**
   * @override
   */
  getHdrLevel(preferHLG) {
    if (window.matchMedia !== undefined &&
        (window.matchMedia('(color-gamut: p3)').matches ||
        window.matchMedia('(dynamic-range: high)').matches)) {
      return preferHLG ? 'HLG' : 'PQ';
    }
    return 'SDR';
  }

  /**
   * @override
   */
  supportsAirPlay() {
    return false;
  }

  /**
   * @override
   */
  isApplePlatform() {
    return false;
  }

  /**
   * @override
   */
  misreportAC3UsingDrm() {
    return false;
  }

  /**
   * @override
   */
  returnLittleEndianUsingPlayReady() {
    return false;
  }

  /**
   * @override
   */
  needsKeyStatusFromAnySession(keySystem) {
    return false;
  }

  /**
   * @override
   */
  supportsEncryptionSchemePolyfill() {
    return true;
  }

  /**
   * @override
   */
  misreportsSupportForPersistentLicenses() {
    return false;
  }

  /**
   * @override
   */
  supportStandardVP9Checking() {
    return true;
  }

  /**
   * @override
   */
  createMediaKeysWhenCheckingSupport() {
    return true;
  }

  /**
   * @override
   */
  disableHEVCSupport() {
    return false;
  }

  /**
   * @override
   */
  supportsCbcsWithoutEncryptionSchemeSupport() {
    return false;
  }

  /**
   * @override
   */
  needWaitForEncryptedEvent(keySystem) {
    return keySystem === 'com.apple.fps';
  }

  /**
   * @override
   */
  supportsContainerChangeType() {
    return true;
  }

  /**
   * @override
   */
  getRemote(video) {
    const deviceType = this.getDeviceType();
    // Remote operation is possible with the following types of devices.
    // For example, CAST is not included since it doesn't make sense to
    // perform remote operations from a CAST device.
    const validTypes = [
      shaka.device.IDevice.DeviceType.DESKTOP,
      shaka.device.IDevice.DeviceType.MOBILE,
      shaka.device.IDevice.DeviceType.VR,
      shaka.device.IDevice.DeviceType.APPLE_VR,
    ];
    if (validTypes.includes(deviceType)) {
      return video.remote;
    }
    return null;
  }

  /**
   * @override
   */
  supportsWorkerTransmux() {
    return typeof Worker !== 'undefined';
  }

  /**
   * @override
   */
  hasWorkingClearKeySupport() {
    return true;
  }

  /**
   * @override
   */
  needWebkitMSEPolyfill() {
    return false;
  }

  /**
   * @override
   */
  toString() {
    return `Device: ${this.getDeviceName()} v${this.getVersion()}; ` +
        `Type: ${this.getDeviceType()}`;
  }
};
