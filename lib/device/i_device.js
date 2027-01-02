/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

goog.provide('shaka.device.IDevice');

goog.requireType('shaka.util.ManifestParserUtils');


/**
 * @interface
 */
shaka.device.IDevice = class {
  /**
   * Check if the current platform supports media source. We assume that if
   * the current platform supports media source, then we can use media source
   * as per its design.
   *
   * @return {boolean}
   */
  supportsMediaSource() {}

  /**
   * Returns true if the media type is supported natively by the platform.
   *
   * @param {string} mimeType
   * @return {boolean}
   */
  supportsMediaType(mimeType) {}

  /**
   * @return {boolean}
   */
  supportsMediaCapabilities() {}

  /**
   * Version of device or null if unknown.
   * @return {?number}
   */
  getVersion() {}

  /**
   * Friendly device name.
   * @return {string}
   */
  getDeviceName() {}

  /**
   * @return {!shaka.device.IDevice.DeviceType}
   */
  getDeviceType() {}

  /**
   * @return {!shaka.device.IDevice.BrowserEngine}
   */
  getBrowserEngine() {}

  /**
   * Returns true if the platform requires encryption information in all init
   * segments.  For such platforms, MediaSourceEngine will attempt to work
   * around a lack of such info by inserting fake encryption information into
   * initialization segments.
   *
   * @param {?string} keySystem
   * @param {?string} contentType
   * @return {boolean}
   * @see https://github.com/shaka-project/shaka-player/issues/2759
   */
  requiresEncryptionInfoInAllInitSegments(keySystem, contentType) {}

  /**
   * Returns true if the platform requires both clear & encryption information
   * in clear init segments.  For such platforms, MediaSourceEngine will attempt
   * to work around a lack of such info by inserting fake information into
   * initialization segments. It is called only when
   * <code>requiresEncryptionInfoInAllInitSegments()</code> is also true
   * and works as the extension of it.
   *
   * @param {?string} keySystem
   * @return {boolean}
   * @see https://github.com/shaka-project/shaka-player/pull/6719
   */
  requiresClearAndEncryptedInitSegments(keySystem) {}

  /**
   * Indicates should the encryption data be inserted before  or after
   * the clear data in the init segment.
   * @param {?string} keySystem
   * @return {boolean}
   */
  insertEncryptionDataBeforeClear(keySystem) {}

  /**
   * @param {string} contentType
   * @return {boolean}
   */
  requiresTfhdFix(contentType) {}

  /**
   * Returns true if the platform requires AC-3 signalling in init
   * segments to be replaced with EC-3 signalling.
   * For such platforms, MediaSourceEngine will attempt to work
   * around it by inserting fake EC-3 signalling into
   * initialization segments.
   *
   * @return {boolean}
   */
  requiresEC3InitSegments() {}

  /**
   * Returns true if the platform rounds the SourceBuffer's timestampOffset in
   * a way that can push the first frame of a segment just below
   * appendWindowStart, which makes MSE drop everything up to the next
   * keyframe.  For such platforms, MediaSourceEngine nudges negative offsets
   * forward by a millisecond.
   *
   * See https://github.com/shaka-project/shaka-player/issues/1281
   *
   * @return {boolean}
   */
  requiresTimestampOffsetFudge() {}

  /**
   * Returns true if a SourceBuffer can be removed from an open MediaSource
   * during playback while the remaining ones go on playing. Otherwise, a
   * MediaSource with only the remaining SourceBuffers has to be recreated.
   *
   * @return {boolean}
   */
  supportsSourceBufferRemoval() {}

  /**
   * Returns true if the platform needs the media pipeline to be flushed after
   * the buffer has been cleared, in order for new content to replace the old
   * content.  For such platforms, MediaSourceEngine nudges the playhead once
   * the buffer is empty.
   *
   * @return {boolean}
   */
  requiresPlayheadNudgeAfterBufferClear() {}

  /**
   * Returns true if the platform doesn't show the content appended in place of
   * the content being played until its next keyframe.  For such platforms, once
   * the content at the playhead has been replaced, StreamingEngine seeks to
   * where the playhead already is.
   *
   * @param {shaka.util.ManifestParserUtils.ContentType} contentType The type of
   *   content that has been replaced.
   * @return {boolean}
   */
  requiresSeekAfterBufferReplacement(contentType) {}

  /**
   * Returns true if the platform requires the dvvC box content workaround.
   *
   * Dolby box removal is needed on LG devices with HDR10 support that do not
   * support dolby vision. LG has fixes starting with Webos23, which is Chrome
   * version 94.
   * @param {shaka.extern.Stream} stream
   * @return {boolean}
   */
  requiresDvvcWorkaround(stream) {}

  /**
   * Returns true if the platform supports SourceBuffer "sequence mode".
   *
   * @return {boolean}
   */
  supportsSequenceMode() {}

  /**
   * Returns if codec switching SMOOTH is known reliable device support.
   *
   * Some devices are known not to support <code>SourceBuffer.changeType</code>
   * well. These devices should use the reload strategy. If a device
   * reports that it supports <code<changeType</code> but supports it unreliably
   * it should be disallowed in this method.
   *
   * @param {string} keySystem
   * @return {boolean}
   */
  supportsSmoothCodecSwitching(keySystem) {}

  /**
   * On some platforms, the act of seeking can take a significant amount
   * of time, so we need to delay a seek.
   * @return {number}
   */
  seekDelay() {}

  /**
   * Detect the maximum resolution that the platform's hardware can handle.
   *
   * @return {!Promise<shaka.extern.Resolution>}
   */
  detectMaxHardwareResolution() {}

  /**
   * @return {boolean}
   */
  supportsServerCertificate() {}

  /**
   * Adjusts player configuration with device specific tweaks. Changes are done
   * in-place and the same object is returned.
   * @param {shaka.extern.PlayerConfiguration} config
   * @return {shaka.extern.PlayerConfiguration}
   */
  adjustConfig(config) {}

  /**
   * Checks should Dolby Vision codecs be overridden to their H.264 and H.265
   * equivalents.
   * @return {boolean}
   */
  shouldOverrideDolbyVisionCodecs() {}

  /**
   * Indicates whether or not to use window.TextDecoder and window.TextEncoder
   * even if they are available
   * @return {boolean}
   */
  shouldAvoidUseTextDecoderEncoder() {}

  /**
   * Checks does the platform supports offline storage by IDB.
   * @return {boolean}
   */
  supportsOfflineStorage() {}

  /**
   * Lists all codecs that should be rejected by MediaSource.
   * @return {!Array<string>}
   */
  rejectCodecs() {}

  /**
   * Returns false if the platform is known to be unable to play the given
   * stream, even if MediaCapabilities or MediaSource report that it is
   * supported.
   *
   * @param {shaka.extern.Stream} stream
   * @return {boolean}
   */
  isStreamSupported(stream) {}

  /**
   * Check the current HDR level supported by the screen.
   *
   * @param {boolean} preferHLG
   * @return {string}
   */
  getHdrLevel(preferHLG) {}

  /**
   * @return {boolean}
   */
  supportsAirPlay() {}

  /**
   * Returns true on macOS, iOS, iPadOS and visionOS, whatever the browser, so
   * that the keyboard shortcuts can follow the conventions of the platform.
   *
   * @return {boolean}
   */
  isApplePlatform() {}

  /**
   * @return {boolean}
   */
  misreportAC3UsingDrm() {}

  /**
   * @return {boolean}
   */
  returnLittleEndianUsingPlayReady() {}

  /**
   * Whether DrmEngine should announce a shared key's status from one
   * session while another is still pending. Defaults to false.
   * @param {string} keySystem
   * @return {boolean}
   */
  needsKeyStatusFromAnySession(keySystem) {}

  /**
   * @return {boolean}
   */
  supportsEncryptionSchemePolyfill() {}

  /**
   * @return {boolean}
   */
  misreportsSupportForPersistentLicenses() {}

  /**
   * @return {boolean}
   */
  supportStandardVP9Checking() {}

  /**
   * @return {boolean}
   */
  createMediaKeysWhenCheckingSupport() {}

  /**
   * @return {boolean}
   */
  disableHEVCSupport() {}

  /**
   * @return {boolean}
   */
  supportsCbcsWithoutEncryptionSchemeSupport() {}

  /**
   * @return {boolean}
   */
  supportsContainerChangeType() {}

  /**
   * Returns true if the platform needs to wait for the encrypted event in order
   * to initialize CDM correctly.
   * @param {string} keySystem
   * @return {boolean}
   */
  needWaitForEncryptedEvent(keySystem) {}

  /**
   * Returns the RemotePlayback available on the device.
   *
   * @param {HTMLMediaElement} video
   * @return {?RemotePlayback}
   */
  getRemote(video) {}

  /**
   * Returns true if the platform reliably supports running transmuxing
   * operations in a Web Worker. Devices with known Worker instability or
   * broken Worker implementations should return false here.
   *
   * @return {boolean}
   */
  supportsWorkerTransmux() {}

  /**
   * Returns true if ClearKey DRM support is known to work reliably on the
   * current platform.
   *
   * @return {boolean}
   */
  hasWorkingClearKeySupport() {}

  /**
   * Returns true if the platform needs the WebKit MSE polyfills in
   * shaka.polyfill.MediaSource, which are chosen by getVersion() as a Safari
   * version.
   *
   * @return {boolean}
   */
  needWebkitMSEPolyfill() {}
};

/**
 * @enum {string}
 */
shaka.device.IDevice.DeviceType = {
  'DESKTOP': 'DESKTOP',
  'MOBILE': 'MOBILE',
  'TV': 'TV',
  'VR': 'VR',
  'APPLE_VR': 'APPLE_VR',
  'CONSOLE': 'CONSOLE',
  'CAST': 'CAST',
};

/**
 * @enum {string}
 */
shaka.device.IDevice.BrowserEngine = {
  'CHROMIUM': 'CHROMIUM',
  'EDGE': 'EDGE',
  'GECKO': 'GECKO',
  'WEBKIT': 'WEBKIT',
  'UNKNOWN': 'UNKNOWN',
};
