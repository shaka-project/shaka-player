/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


/**
 * @fileoverview
 */

goog.provide('ShakaDemoAssetInfo');


/**
 * @param {string} key
 * @return {boolean}
 * @private
 */
function shakaDemoIsBlockedKey_(key) {
  return key == '__proto__' || key == 'constructor' || key == 'prototype';
}


/**
 * An object that contains information about an asset.
 */
const ShakaDemoAssetInfo = class {
  /**
   * @param {string} name
   * @param {string} iconUri
   * @param {string} manifestUri
   * @param {shakaAssets.Source} source
   */
  constructor(name, iconUri, manifestUri, source) {
    // Required members.
    /** @type {string} */
    this.name = name;
    /** @type {string} */
    this.shortName = '';
    /** @type {string} */
    this.iconUri = iconUri;
    /** @type {string} */
    this.manifestUri = manifestUri;
    /** @type {!shakaAssets.Source} */
    this.source = source;

    // Optional members.
    /** @type {boolean} */
    this.focus = false;
    /** @type {boolean} */
    this.disabled = false;
    /** @type {!Array<!shaka.extern.ExtraText>} */
    this.extraText = [];
    /** @type {!Array<string>} */
    this.extraThumbnail = [];
    /** @type {!Array<!shaka.extern.ExtraChapter>} */
    this.extraChapter = [];
    /** @type {?string} */
    this.certificateUri = null;
    /** @type {!Map<string, string>} */
    this.certificates = new Map();
    /**
     * Preserves DRM blocks configuration for custom assets.
     * @type {?Array<{
     *   licenseServerUri: string,
     *   certificateUri: string,
     *   drmSystem: string
     * }>}
     */
    this.drmInfos = null;
    /** @type {?string} */
    this.description = null;
    /** @type {boolean} */
    this.isFeatured = false;
    /** @type {!Array<!shakaAssets.KeySystem>} */
    this.drm = [shakaAssets.KeySystem.CLEAR];
    /** @type {!Array<!shakaAssets.Feature>} */
    this.features = [shakaAssets.Feature.VOD];
    /** @type {!Map<string, string>} */
    this.licenseServers = new Map();
    /** @type {!Map<string, string>} */
    this.offlineLicenseServers = new Map();
    /** @type {!Map<string, string>} */
    this.licenseRequestHeaders = new Map();
    /** @type {?shaka.extern.RequestFilter} */
    this.requestFilter = null;
    /** @type {?shaka.extern.ResponseFilter} */
    this.responseFilter = null;
    /** @type {!Map<string, string>} */
    this.clearKeys = new Map(); // TODO: Setter method?
    /** @type {?Object} */
    this.extraConfig = null;
    /** @type {?Object} */
    this.extraUiConfig = null;
    /** @type {?Array<string>} */
    this.msfNamespaces = null;
    /** @type {?string} */
    this.msfCatalogTrackName = null;
    /** @type {?string} */
    this.adTagUri = null;
    /** @type {?string} */
    this.imaVideoId = null;
    /** @type {?string} */
    this.imaAssetKey = null;
    /** @type {?string} */
    this.imaContentSrcId = null;
    /** @type {?string} */
    this.imaManifestType = null;
    /** @type {?string} */
    this.mediaTailorUrl = null;
    /** @type {?Object} */
    this.mediaTailorAdsParams = null;
    /** @type {boolean} */
    this.useIMA = true;
    /** @type {?string} */
    this.mimeType = null;
    /**
     * When true, |manifestUri| points to an M3U/M3U8 playlist file
     * rather than a single-stream manifest.  The demo will call
     * QueueManager.loadFromM3uPlaylist() instead of the normal load path,
     * and will play the first item in the playlist automatically.
     * @type {boolean}
     */
    this.isPlaylist = false;


    // Preload values.
    /** @type {?shaka.media.PreloadManager} */
    this.preloadManager;
    this.preloaded = false;
    this.preloadFailed = false;


    // Offline storage values.
    /** @type {?function()} */
    this.storeCallback;
    /** @type {?function()} */
    this.unstoreCallback;
    /** @type {?function()} */
    this.pauseCallback;
    /** @type {?function()} */
    this.resumeCallback;
    /**
     * The offline URI of the content while it is being downloaded, once it is
     * known.
     * @type {?string}
     */
    this.downloadingOfflineUri = null;
    /** @type {?shaka.extern.StoredContent} */
    this.storedContent;
    /** @type {number} */
    this.storedProgress = 1;
  }

  /**
   * @param {string} description
   * @return {!ShakaDemoAssetInfo}
   */
  addDescription(description) {
    this.description = description;
    return this;
  }

  /**
   * A sort comparator for comparing two messages, ignoring case.
   * @param {string} a
   * @param {string} b
   * @return {number}
   * @private
   */
  static caseLessAlphaComparator_(a, b) {
    if (a.toLowerCase() < b.toLowerCase()) {
      return -1;
    }
    if (a.toLowerCase() > b.toLowerCase()) {
      return 1;
    }
    return 0;
  }

  /**
   * @param {shakaAssets.Feature} feature
   * @return {!ShakaDemoAssetInfo}
   */
  addFeature(feature) {
    const Feature = shakaAssets.Feature;
    if (feature == Feature.LIVE) {
      // Unmark this feature as being VOD.
      this.features = this.features.filter((feature) => feature != Feature.VOD);
    }
    this.features.push(feature);
    // Sort the features list, so that features are in a predictable order.
    this.features.sort(ShakaDemoAssetInfo.caseLessAlphaComparator_);
    return this;
  }

  /**
   * @param {shakaAssets.Feature} feature
   * @return {!ShakaDemoAssetInfo}
   */
  removeFeature(feature) {
    this.features = this.features.filter((f) => f != feature);
    // Sort the features list, so that features are in a predictable order.
    this.features.sort(ShakaDemoAssetInfo.caseLessAlphaComparator_);
    return this;
  }

  /**
   * @private
   */
  checkAdFeature_() {
    let isAd = false;
    if (this.adTagUri || (this.imaVideoId && this.imaContentSrcId) ||
      this.imaAssetKey || this.mediaTailorUrl) {
      isAd = true;
    }
    if (isAd) {
      if (!this.features.includes(shakaAssets.Feature.ADS)) {
        this.addFeature(shakaAssets.Feature.ADS);
      }
    } else {
      if (this.features.includes(shakaAssets.Feature.ADS)) {
        this.removeFeature(shakaAssets.Feature.ADS);
      }
    }
  }

  /**
   * @private
   */
  checkChaptersFeature_() {
    if (this.extraChapter.length) {
      if (!this.features.includes(shakaAssets.Feature.CHAPTERS)) {
        this.addFeature(shakaAssets.Feature.CHAPTERS);
      }
    } else {
      if (this.features.includes(shakaAssets.Feature.CHAPTERS)) {
        this.removeFeature(shakaAssets.Feature.CHAPTERS);
      }
    }
  }

  /**
   * @private
   */
  checkThumbnailsFeature_() {
    if (this.extraThumbnail.length) {
      if (!this.features.includes(shakaAssets.Feature.THUMBNAILS)) {
        this.addFeature(shakaAssets.Feature.THUMBNAILS);
      }
    } else {
      if (this.features.includes(shakaAssets.Feature.THUMBNAILS)) {
        this.removeFeature(shakaAssets.Feature.THUMBNAILS);
      }
    }
  }

  /**
   * @param {shakaAssets.KeySystem} keySystem
   * @return {!ShakaDemoAssetInfo}
   */
  addKeySystem(keySystem) {
    if (this.isClear()) {
      // Once an asset has an actual key system, it's no longer a CLEAR asset.
      this.drm = [];
    }
    this.drm.push(keySystem);
    // Sort the drm list, so that key systems are in a predictable order.
    this.drm.sort(ShakaDemoAssetInfo.caseLessAlphaComparator_);
    return this;
  }

  /** @return {boolean} */
  isClear() {
    return this.drm.length == 1 && this.drm[0] == shakaAssets.KeySystem.CLEAR;
  }

  /** @return {boolean} */
  isAes128() {
    return this.drm.length == 1 && this.drm[0] == shakaAssets.KeySystem.AES128;
  }

  /**
   * Get why the browser cannot play the asset's manifest and media, if it
   * cannot.  Key systems are not checked here.
   *
   * @param {shaka.extern.SupportType} support
   * @return {?string} Null if the manifest and media are supported.
   */
  getMediaUnsupportedReason(support) {
    const Feature = shakaAssets.Feature;

    // Does the browser support the asset's manifest type?
    if (this.features.includes(Feature.DASH) &&
        !support.manifest['application/dash+xml']) {
      return 'Your browser does not support MPEG-DASH manifests.';
    }
    if (this.features.includes(Feature.HLS) &&
        !support.manifest['application/x-mpegurl']) {
      return 'Your browser does not support HLS manifests.';
    }
    if (this.features.includes(Feature.MKV) &&
        !support.manifest['video/x-matroska']) {
      return 'Your browser does not support MKV files.';
    }

    // Does the asset contain a playable container?
    const containers = [];
    if (this.features.includes(Feature.WEBM)) {
      containers.push('video/webm');
    }
    if (this.features.includes(Feature.MP4)) {
      containers.push('video/mp4');
    }
    if (this.features.includes(Feature.MP2TS)) {
      containers.push('video/mp2t');
    }
    if (this.features.includes(Feature.MKV)) {
      // The MKV files are repackaged to MP4 (or to WebM, for VP8 and Vorbis).
      containers.push('video/mp4');
      containers.push('video/webm');
    }
    if (this.features.includes(Feature.CONTAINERLESS)) {
      containers.push('audio/aac');
    }
    // Without MSE, Apple browsers play MP4 and TS natively.
    const nativeApple = !(window.ManagedMediaSource || window.MediaSource) &&
        !!navigator.vendor && navigator.vendor.includes('Apple');
    const isContainerSupported = (type) => !!support.media[type] ||
        (nativeApple && (type == 'video/mp4' || type == 'video/mp2t'));
    if (containers.length && !containers.some(isContainerSupported)) {
      return 'Your browser does not support the required video format.';
    }

    // Each codec feature is a requirement of its own, met by any one of its
    // codec strings: an asset with DD (AC-3) audio is unplayable without AC-3
    // support, however playable its video is.
    /** @type {!Array<{feature: shakaAssets.Feature, types: !Array<string>}>} */
    const codecs = [
      {
        feature: Feature.DOLBY_VISION_P5,
        types: [
          'video/mp4; codecs="dvh1.05.01"',
        ],
      },
      {
        feature: Feature.DOLBY_VISION_P8_1,
        types: [
          'video/mp4; codecs="hvc1.2.4.L120.b0"',
          'video/mp4; codecs="dvh1.08.01"',
        ],
      },
      {
        feature: Feature.DOLBY_VISION_P8_4,
        types: [
          'video/mp4; codecs="hvc1.2.4.L123.b0"',
          'video/mp4; codecs="dvh1.08.01"',
        ],
      },
      {
        feature: Feature.DOLBY_VISION_P10,
        types: [
          'video/mp4; codecs="dav1.10.01"',
        ],
      },
      {
        feature: Feature.DOLBY_VISION_P10_1,
        types: [
          'video/mp4; codecs="av01.0.31M.10.0.111.09.16.09.0"',
          'video/mp4; codecs="dav1.10.01"',
        ],
      },
      {
        feature: Feature.DOLBY_VISION_P10_4,
        types: [
          'video/mp4; codecs="av01.0.31M.10.0.112.09.18.09.0"',
          'video/mp4; codecs="dav1.10.01"',
        ],
      },
      {
        feature: Feature.DOLBY_VISION_3D,
        types: [
          'video/mp4; codecs="dvh1.20.01"',
        ],
      },
      {
        feature: Feature.AV1,
        types: [
          'video/mp4; codecs="av01.0.01M.08"',
        ],
      },
      {
        feature: Feature.HEVC,
        types: [
          'video/mp4; codecs="hvc1.1.6.L93.90"',
          'video/mp4; codecs="hev1.1.6.L93.90"',
        ],
      },
      {
        feature: Feature.MV_HEVC,
        types: [
          'video/mp4; codecs="hvc1.2.20000000.L153.B0"',
        ],
      },
      {
        feature: Feature.APAC,
        types: [
          'audio/mp4; codecs="apac.31.00"',
        ],
      },
      {
        feature: Feature.DOLBY_DIGITAL,
        types: [
          'audio/mp4; codecs="ac-3"',
        ],
      },
      {
        feature: Feature.DOLBY_DIGITAL_PLUS,
        types: [
          'audio/mp4; codecs="ec-3"',
        ],
      },
      {
        feature: Feature.AC_4,
        types: [
          'audio/mp4; codecs="ac-4.02.01.03"',
        ],
      },
    ];
    for (const {feature, types} of codecs) {
      if (this.features.includes(feature) &&
          !types.some((type) => support.media[type])) {
        return 'Your browser does not support the required codecs (' +
            feature + ').';
      }
    }

    return null;
  }

  /**
   * @param {!Object} extraConfig
   * @return {!ShakaDemoAssetInfo}
   */
  setExtraConfig(extraConfig) {
    this.extraConfig = extraConfig;
    return this;
  }

  /**
   * @param {!Object} extraUiConfig
   * @return {!ShakaDemoAssetInfo}
   */
  setExtraUiConfig(extraUiConfig) {
    this.extraUiConfig = extraUiConfig;
    return this;
  }

  /**
   * @param {string} mimeType
   * @return {!ShakaDemoAssetInfo}
   */
  setMimeType(mimeType) {
    this.mimeType = mimeType;
    return this;
  }

  /**
   * @param {!shaka.extern.RequestFilter} requestFilter
   * @return {!ShakaDemoAssetInfo}
   */
  setRequestFilter(requestFilter) {
    this.requestFilter = requestFilter;
    return this;
  }

  /**
   * @param {!shaka.extern.ResponseFilter} responseFilter
   * @return {!ShakaDemoAssetInfo}
   */
  setResponseFilter(responseFilter) {
    this.responseFilter = responseFilter;
    return this;
  }

  /**
   * @param {string} keySystem
   * @param {string} licenseServer
   * @return {!ShakaDemoAssetInfo}
   */
  addLicenseServer(keySystem, licenseServer) {
    this.licenseServers.set(keySystem, licenseServer);
    return this;
  }

  /**
   * @return {!Map<string, string>}
   */
  getLicenseServers() {
    return this.licenseServers;
  }

  /**
   * @param {string} keySystem
   * @param {string} certificate
   * @return {!ShakaDemoAssetInfo}
   */
  addCertificate(keySystem, certificate) {
    this.certificates.set(keySystem, certificate);
    return this;
  }

  /**
   * @return {!Map<string, string>}
   */
  getCertificates() {
    return this.certificates;
  }

  /**
   * @param {string} keySystem
   * @param {string} licenseServer
   * @return {!ShakaDemoAssetInfo}
   */
  addOfflineLicenseServer(keySystem, licenseServer) {
    this.offlineLicenseServers.set(keySystem, licenseServer);
    return this;
  }

  /**
   * @param {string} uri
   * @return {!ShakaDemoAssetInfo}
   */
  setAdTagUri(uri) {
    this.adTagUri = uri.trim();
    this.checkAdFeature_();
    return this;
  }

  /**
   * @param {string} id
   * @return {!ShakaDemoAssetInfo}
   */
  setIMAContentSourceId(id) {
    this.imaContentSrcId = id.trim();
    this.checkAdFeature_();

    return this;
  }

  /**
   * @param {string} id
   * @return {!ShakaDemoAssetInfo}
   */
  setIMAVideoId(id) {
    this.imaVideoId = id.trim();
    this.checkAdFeature_();

    return this;
  }

  /**
   * @param {string} key
   * @return {!ShakaDemoAssetInfo}
   */
  setIMAAssetKey(key) {
    this.imaAssetKey = key.trim();
    this.checkAdFeature_();

    return this;
  }

  /**
   * @param {string} type
   * @return {!ShakaDemoAssetInfo}
   */
  setIMAManifestType(type) {
    this.imaManifestType = type.trim();
    this.checkAdFeature_();

    return this;
  }

  /**
   * @param {string} url
   * @param {?Object=} adsParams
   * @return {!ShakaDemoAssetInfo}
   */
  setMediaTailor(url, adsParams=null) {
    this.mediaTailorUrl = url.trim();
    this.mediaTailorAdsParams = adsParams;
    this.checkAdFeature_();

    return this;
  }

  /**
   * @return {boolean}
   */
  hasAds() {
    return this.features.includes(shakaAssets.Feature.ADS);
  }

  /**
   * @param {string} headerName
   * @param {string} headerValue
   * @return {!ShakaDemoAssetInfo}
   */
  addLicenseRequestHeader(headerName, headerValue) {
    this.licenseRequestHeaders.set(headerName, headerValue);
    return this;
  }

  /**
   * @param {shaka.extern.ExtraText} extraText
   * @return {!ShakaDemoAssetInfo}
   */
  addExtraText(extraText) {
    this.extraText.push(extraText);
    return this;
  }

  /**
   * @param {string} textUri
   * @return {!ShakaDemoAssetInfo}
   */
  removeExtraText(textUri) {
    this.extraText = this.extraText.filter((extraText) => {
      return extraText.uri != textUri;
    });
    return this;
  }

  /**
   * @param {string} uri
   * @return {!ShakaDemoAssetInfo}
   */
  addExtraThumbnail(uri) {
    this.extraThumbnail.push(uri);
    this.checkThumbnailsFeature_();
    return this;
  }

  /**
   * @param {shaka.extern.ExtraChapter} extraChapter
   * @return {!ShakaDemoAssetInfo}
   */
  addExtraChapter(extraChapter) {
    this.extraChapter.push(extraChapter);
    this.checkChaptersFeature_();
    return this;
  }

  /**
   * @param {string} chapterUri
   * @return {!ShakaDemoAssetInfo}
   */
  removeExtraChapter(chapterUri) {
    this.extraChapter = this.extraChapter.filter((extraChapter) => {
      return extraChapter.uri != chapterUri;
    });
    this.checkChaptersFeature_();
    return this;
  }

  /**
   * If this is called, the asset will be focused on by the integration tests.
   * @return {!ShakaDemoAssetInfo}
   */
  markAsFocused() {
    this.focus = true;
    return this;
  }

  /**
   * If this is called, the asset will appear on the main page of the demo.
   * Also, this allows you to provide a shorter name to be used in the feature
   * card.
   * @param {string=} shortName
   * @return {!ShakaDemoAssetInfo}
   */
  markAsFeatured(shortName) {
    this.isFeatured = true;
    this.shortName = shortName || this.shortName;
    return this;
  }

  /**
   * If this is called, the asset is disabled in tests and in the demo app.
   * @return {!ShakaDemoAssetInfo}
   */
  markAsDisabled() {
    this.disabled = true;
    return this;
  }

  /**
   * @return {!Object}
   * @override
   * @suppress {checkTypes}
   * Suppress checkTypes warnings, so that we can access properties of this
   * object as though it were a struct.
   */
  toJSON() {
    // Construct a generic object with the values of this object, but with the
    // proper formatting.
    const raw = {};
    for (const key of Object.keys(this)) {
      if (shakaDemoIsBlockedKey_(key)) {
        continue;
      }
      if (key.startsWith('preload') || key.startsWith('store') ||
          key.endsWith('Callback')) {
        // These values shouldn't be saved, as they are dynamic.
        continue;
      }
      const value = this[key];
      if (value instanceof Map) {
        // The built-in JSON functions cannot convert Maps; this converts Maps
        // to objects.
        const replacement = {};
        replacement['__type__'] = 'map';
        for (const entry of value.entries()) {
          if (shakaDemoIsBlockedKey_(entry[0])) {
            continue;
          }
          replacement[entry[0]] = entry[1];
        }
        raw[key] = replacement;
      } else {
        raw[key] = value;
      }
    }
    return raw;
  }

  /**
   * @return {!string}
   */
  toBase64() {
    return window.btoa(JSON.stringify(this.toJSON()));
  }

  /**
   * Applies appropriate request or response filters to the player.
   * @param {shaka.net.NetworkingEngine} networkingEngine
   */
  applyFilters(networkingEngine) {
    networkingEngine.clearAllRequestFilters();
    networkingEngine.clearAllResponseFilters();

    if (this.requestFilter) {
      networkingEngine.registerRequestFilter(this.requestFilter);
    }
    if (this.responseFilter) {
      networkingEngine.registerResponseFilter(this.responseFilter);
    }
  }

  /**
   * Gets the configuration object for the asset.
   *
   * @param {boolean=} forStorage
   * @return {!shaka.extern.PlayerConfiguration}
   */
  getConfiguration(forStorage = false) {
    const config = /** @type {shaka.extern.PlayerConfiguration} */(
      {drm: {advanced: {}}, manifest: {dash: {}, hls: {}}, streaming: {}});

    if (this.extraConfig) {
      for (const key of Object.keys(this.extraConfig)) {
        if (shakaDemoIsBlockedKey_(key)) {
          continue;
        }
        config[key] = this.extraConfig[key];
      }
    }

    if (this.msfNamespaces || this.msfCatalogTrackName) {
      // Copy the objects, to avoid modifying the extra config.
      const manifest = /** @type {!Object} */(
        Object.assign({}, config.manifest));
      const msf = /** @type {!Object} */(Object.assign({}, manifest['msf']));
      if (this.msfNamespaces) {
        msf['namespaces'] = this.msfNamespaces;
      }
      if (this.msfCatalogTrackName) {
        msf['catalogTrackName'] = this.msfCatalogTrackName;
      }
      manifest['msf'] = msf;
      config.manifest = /** @type {?} */(manifest);
    }

    let licenseServers = this.licenseServers;
    // PR license servers may require a different URL for offline.
    if (forStorage && this.offlineLicenseServers.size) {
      licenseServers = this.offlineLicenseServers;
    }

    if (licenseServers.size) {
      config.drm.servers = config.drm.servers || {};
      licenseServers.forEach((value, key) => {
        config.drm.servers[key] = value;
        const cert = (this.certificates && this.certificates.get(key)) ||
            this.certificateUri;
        if (cert || this.licenseRequestHeaders.size) {
          if (!config.drm.advanced[key]) {
            config.drm.advanced[key] =
                ShakaDemoAssetInfo.defaultAdvancedDrmConfig();
          }
          if (cert) {
            config.drm.advanced[key].serverCertificateUri = cert;
          }
          if (this.licenseRequestHeaders.size) {
            this.licenseRequestHeaders.forEach((headerValue, headerName) => {
              config.drm.advanced[key].headers[headerName] = headerValue;
            });
          }
        }
      });
    }

    if (this.clearKeys.size) {
      config.drm.clearKeys = config.drm.clearKeys || {};
      this.clearKeys.forEach((value, key) => {
        config.drm.clearKeys[key] = value;
      });
    }

    // Windows Edge only support persistent licenses with
    // `com.microsoft.playready.recommendation` keySystem.
    if (forStorage &&
        navigator.userAgent.match(/Edge?\//) &&
        navigator.platform &&
        navigator.platform.toLowerCase().includes('win32')) {
      config.drm.keySystemsMapping = {
        'com.microsoft.playready': 'com.microsoft.playready.recommendation',
      };
    }

    return config;
  }

  /** @return {boolean} */
  isStored() {
    return this.storedContent != null && !this.storedContent.isIncomplete;
  }

  /**
   * @return {boolean} Whether the asset was partially stored, and its download
   *   can be resumed.
   */
  isPartiallyStored() {
    return this.storedContent != null && this.storedContent.isIncomplete;
  }

  /** @return {!ShakaDemoAssetInfo} */
  static makeBlankAsset() {
    return new ShakaDemoAssetInfo(
        /* name= */ '',
        /* iconUri= */ '',
        /* manifestUri= */ '',
        /* source= */ shakaAssets.Source.CUSTOM);
  }

  /**
   * @param {!Object} raw
   * @return {!ShakaDemoAssetInfo}
   */
  static fromJSON(raw) {
    // This handles the special case for Maps in toJSON.
    const parsed = {};
    for (const key of Object.keys(raw)) {
      if (shakaDemoIsBlockedKey_(key)) {
        continue;
      }
      const value = raw[key];
      if (value && typeof value == 'object' && value['__type__'] == 'map') {
        const replacement = new Map();
        for (const mapKey of Object.keys(value)) {
          if (mapKey != '__type__' && !shakaDemoIsBlockedKey_(mapKey)) {
            replacement.set(mapKey, value[mapKey]);
          }
        }
        parsed[key] = replacement;
      } else {
        parsed[key] = value;
      }
    }
    const asset = ShakaDemoAssetInfo.makeBlankAsset();
    for (const key of Object.keys(parsed)) {
      /** @type {!Object} */(asset)[key] = parsed[key];
    }
    return asset;
  }

  /**
   * @param {!string} raw
   * @return {?ShakaDemoAssetInfo}
   */
  static fromBase64(raw) {
    const data = window.atob(raw);
    try {
      const dataAsJson = /** @type {!Object} */(JSON.parse(data));
      return ShakaDemoAssetInfo.fromJSON(dataAsJson);
    } catch (e) {}
    return null;
  }

  /**
   * @return {!shaka.extern.AdvancedDrmConfiguration}
   */
  static defaultAdvancedDrmConfig() {
    return {
      distinctiveIdentifierRequired: false,
      persistentStateRequired: false,
      videoRobustness: [],
      audioRobustness: [],
      sessionType: '',
      serverCertificate: new Uint8Array(0),
      serverCertificateUri: '',
      individualizationServer: '',
      headers: {},
    };
  }
};
