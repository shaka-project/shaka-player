/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.HlsInterstitialParser');

goog.require('shaka.ads.PresentationSelector');
goog.require('shaka.ads.SvtaInterstitialParser');
goog.require('shaka.ads.Utils');
goog.require('shaka.net.NetworkingEngine');
goog.require('shaka.util.NumberUtils');
goog.require('shaka.util.URL');


/**
 * Interprets HLS interstitial metadata without playing media. The static
 * methods are pure; an instance holds the state of the current asset (the
 * playback session ID and the Date Ranges already seen).
 */
shaka.ads.HlsInterstitialParser = class {
  constructor() {
    /** @private {?string} */
    this.sessionId_ = null;
    /** @private {!Set<string>} */
    this.metadataIds_ = new Set();
  }

  /**
   * Converts a metadata frame into what the interstitial manager must
   * schedule or update. Insertion (HLS interstitials) and measurement (SVTA)
   * can be enabled independently.
   *
   * @param {shaka.extern.HLSMetadata} metadata
   * @param {boolean} isLive
   * @param {!shaka.net.NetworkingEngine} networkingEngine
   * @param {boolean} insertion Whether HLS interstitials are enabled.
   * @param {boolean} measurement Whether SVTA signaling is enabled.
   * @return {!shaka.ads.HlsInterstitialParser.Result}
   */
  parse(metadata, isLive, networkingEngine, insertion, measurement) {
    const Parser = shaka.ads.HlsInterstitialParser;
    const SvtaParser = shaka.ads.SvtaInterstitialParser;
    /** @type {!shaka.ads.HlsInterstitialParser.Result} */
    const result = {
      interstitials: [],
      deferred: [],
      pods: [],
      playoutLimitUpdate: null,
      preloadHint: null,
    };
    const svta = measurement && SvtaParser.isValidMetadata(metadata);
    const parseSvta = () => {
      const parsed = SvtaParser.parseMetadata(metadata, networkingEngine);
      result.interstitials = parsed.interstitials;
      result.deferred = parsed.deferred;
      result.pods = parsed.pods;
      return result;
    };
    if (metadata.type == 'com.apple.hls.preload') {
      // RFC 8216bis Appendix F: the target's resources may be resolved from
      // the start of this Date Range on.
      const targetId = Parser.getMetadataValue_(metadata, 'X-TARGET-ID');
      if (insertion && targetId) {
        result.preloadHint = {targetId, startTime: metadata.startTime};
      }
      return result;
    }
    if (!insertion || !Parser.isInterstitialMetadata(metadata)) {
      // Embedded measurement is independent of disabling insertions.
      return svta ? parseSvta() : result;
    }
    const concurrent = metadata.type == Parser.CONCURRENT_CLASS_;
    if (concurrent && !measurement) {
      // A concurrent presentation is described by its SVTA signaling.
      return result;
    }
    const id = Parser.getMetadataValue_(metadata, 'ID');
    // A subsequent EXT-X-DATERANGE with the same ID augments the existing
    // Date Range with additional attributes (RFC 8216bis Section 4.4.5.1).
    const limit = parseFloat(
        Parser.getMetadataValue_(metadata, 'X-PLAYOUT-LIMIT') || '');
    if (id && Number.isFinite(limit)) {
      result.playoutLimitUpdate = {id, playoutLimit: limit};
    }
    if (id && this.metadataIds_.has(id)) {
      return result;
    }
    const parsed = Parser.parseMetadata(metadata, isLive);
    if (!parsed.interstitials.length && !parsed.assetList) {
      // Native HLS groups date-range attributes under its legacy metadata
      // type, including SVTA slots already embedded in the stream.
      return svta ? parseSvta() : result;
    }
    if (id) {
      this.metadataIds_.add(id);
    }
    if (!this.sessionId_) {
      this.sessionId_ = window.crypto.randomUUID();
    }
    const sessionId = this.sessionId_;
    const signaling = svta ? SvtaParser.decodeMetadata(metadata) : null;
    for (const interstitial of parsed.interstitials) {
      interstitial.uri = Parser.getUriWithParams_(
          interstitial.uri || '', sessionId);
      SvtaParser.decorateInterstitial(interstitial, signaling);
    }
    result.interstitials = parsed.interstitials;
    if (parsed.assetList) {
      result.deferred.push(concurrent ?
          Parser.createDeferredConcurrentInterstitial_(
              parsed.assetList, networkingEngine) :
          Parser.createDeferredInterstitial_(
              parsed.assetList, networkingEngine, sessionId));
    }
    return result;
  }

  /**
   * @param {shaka.extern.HLSMetadata} metadata
   * @return {boolean}
   */
  static isInterstitialMetadata(metadata) {
    const Parser = shaka.ads.HlsInterstitialParser;
    const hasAsset =
        Parser.getMetadataValue_(metadata, 'X-ASSET-URI') != null ||
        Parser.getMetadataValue_(metadata, 'X-ASSET-LIST') != null;
    return metadata.type == 'com.apple.hls.interstitial' ||
        metadata.type == 'com.apple.quicktime.HLS' ||
        metadata.type == Parser.CONCURRENT_CLASS_ ||
        (hasAsset &&
        shaka.ads.SvtaInterstitialParser.isValidMetadata(metadata));
  }

  /**
   * @param {shaka.extern.HLSMetadata} hlsMetadata
   * @param {boolean} isLive
   * @return {!shaka.ads.HlsInterstitialParser.ParsedMetadata_}
   */
  static parseMetadata(hlsMetadata, isLive) {
    const Parser = shaka.ads.HlsInterstitialParser;
    const NumberUtils = shaka.util.NumberUtils;

    const interstitialsAd = [];
    const result = {interstitials: interstitialsAd, assetList: null};
    if (!hlsMetadata) {
      return result;
    }
    // A concurrent interstitial is signaled with an ASSET-LIST only
    // (SVTA2053-3, 6.6.1).
    const concurrent = hlsMetadata.type == Parser.CONCURRENT_CLASS_;
    const assetUri = concurrent ? null :
        Parser.getMetadataValue_(hlsMetadata, 'X-ASSET-URI');
    const assetList = Parser.getMetadataValue_(hlsMetadata, 'X-ASSET-LIST');
    if (!assetUri && !assetList) {
      return result;
    }
    const id = Parser.getMetadataValue_(hlsMetadata, 'ID');
    const {startTime, endTime} = Parser.getInterstitialTimes_(hlsMetadata, id);
    const restrict = Parser.getMetadataValue_(hlsMetadata, 'X-RESTRICT');
    let isSkippable = true;
    let canJump = true;
    if (restrict != null) {
      isSkippable = !restrict.includes('SKIP');
      canJump = !restrict.includes('JUMP');
    }
    let skipOffset = isSkippable ? 0 : null;
    const skipControlOffset =
        Parser.getMetadataValue_(hlsMetadata, 'X-SKIP-CONTROL-OFFSET');
    if (skipControlOffset != null) {
      skipOffset = parseFloat(skipControlOffset);
      if (isNaN(skipOffset)) {
        skipOffset = isSkippable ? 0 : null;
      }
    }
    let skipFor = null;
    const skipControlDuration =
        Parser.getMetadataValue_(hlsMetadata, 'X-SKIP-CONTROL-DURATION');
    if (skipControlDuration != null) {
      skipFor = parseFloat(skipControlDuration);
      if (isNaN(skipFor)) {
        skipFor = null;
      }
    }
    let resumeOffset = null;
    const resume = Parser.getMetadataValue_(hlsMetadata, 'X-RESUME-OFFSET');
    if (resume != null) {
      resumeOffset = parseFloat(resume);
      if (isNaN(resumeOffset)) {
        resumeOffset = null;
      }
    }
    if (concurrent) {
      // Nothing is interrupted, so the content is not resumed.
      resumeOffset = null;
    }
    if (resumeOffset != null && resumeOffset != 0 && endTime &&
        endTime != Infinity &&
        NumberUtils.isFloatEqual(startTime + resumeOffset, endTime)) {
      resumeOffset = null;
    }
    let playoutLimit = null;
    const playout = Parser.getMetadataValue_(hlsMetadata, 'X-PLAYOUT-LIMIT');
    if (playout != null) {
      playoutLimit = parseFloat(playout);
      if (isNaN(playoutLimit)) {
        playoutLimit = null;
      }
    }
    const {once, pre, post} = concurrent ?
        {once: false, pre: false, post: false} :
        Parser.parseCue_(hlsMetadata);
    let timelineRange = false;
    const timelineOccupies =
        Parser.getMetadataValue_(hlsMetadata, 'X-TIMELINE-OCCUPIES');
    if (concurrent) {
      // The timeline of the content does not change.
      timelineRange = false;
    } else if (timelineOccupies != null) {
      timelineRange = timelineOccupies.includes('RANGE');
    } else if (resume == null && isLive) {
      timelineRange = !pre && !post;
    }
    if (assetUri != null) {
      if (!assetUri) {
        return result;
      }
      interstitialsAd.push(shaka.ads.Utils.createInterstitial({
        id,
        startTime,
        endTime,
        uri: assetUri,
        isSkippable,
        skipOffset,
        skipFor,
        canJump,
        resumeOffset,
        playoutLimit,
        once,
        pre,
        post,
        timelineRange,
      }));
    } else if (assetList != null) {
      if (!assetList) {
        return result;
      }
      /** @type {shaka.ads.HlsInterstitialParser.AssetListDescriptor_} */
      const descriptor = {
        id,
        groupId: null,
        startTime,
        endTime,
        assetListUri: assetList,
        isSkippable,
        skipOffset,
        skipFor,
        canJump,
        resumeOffset,
        playoutLimit,
        once,
        pre,
        post,
        timelineRange,
        resolving: false,
        resolved: false,
      };
      result.assetList = descriptor;
    }
    return result;
  }

  /**
   * Parses a fetched asset list without performing requests. URI resolution
   * uses the response URI, including redirects. Assets skipped on a live
   * start retain their original indexes and offsets.
   *
   * @param {!shaka.ads.HlsInterstitialParser.AssetsList_} data
   * @param {!shaka.ads.HlsInterstitialParser.AssetListDescriptor_} descriptor
   * @param {string} responseUri
   * @param {number=} startOffset
   * @return {!Array<shaka.ads.Interstitial>}
   */
  static parseAssetList(data, descriptor, responseUri, startOffset = 0) {
    const Parser = shaka.ads.HlsInterstitialParser;
    const SvtaParser = shaka.ads.SvtaInterstitialParser;
    // The assets and their signaling are read first, so that an invalid
    // asset rejects the whole ASSET-LIST.
    const assets = Parser.readAssets_(data);
    const control = data['SKIP-CONTROL'] || {};
    const skipOffset = Number.isFinite(control['OFFSET']) ?
        control['OFFSET'] : descriptor.skipOffset;
    const skipFor = Number.isFinite(control['DURATION']) ?
        control['DURATION'] : descriptor.skipFor;
    const pod = SvtaParser.parseAssetList(
        data, descriptor.startTime, descriptor.id || '');
    const slots = new Map(pod.slots.map((slot) => [slot.index, slot]));
    const interstitials = [];
    for (const asset of assets) {
      if (!asset.uri || (asset.duration > 0 &&
          asset.offset + asset.duration <= startOffset)) {
        continue;
      }
      const interstitial = shaka.ads.Utils.createInterstitial({
        id: descriptor.id + '_shaka_asset_' + asset.index,
        groupId: descriptor.id,
        startTime: descriptor.startTime,
        endTime: descriptor.endTime,
        uri: shaka.util.URL.resolve(responseUri, asset.uri),
        isSkippable: descriptor.isSkippable,
        skipOffset,
        skipFor,
        canJump: descriptor.canJump,
        resumeOffset: descriptor.resumeOffset,
        playoutLimit: descriptor.playoutLimit,
        once: descriptor.once,
        pre: descriptor.pre,
        post: descriptor.post,
        timelineRange: descriptor.timelineRange,
      });
      const slot = slots.get(asset.index);
      if (slot) {
        SvtaParser.decorateWithParsedSlot(interstitial, slot, pod);
      }
      // Playback offsets are execution context, separate from the slot's
      // offset in its pod. The manager uses this to start within an asset.
      if (startOffset > asset.offset) {
        interstitial.startOffset = startOffset - asset.offset;
      }
      interstitials.push(interstitial);
    }
    return interstitials;
  }

  /**
   * Validates the assets of an ASSET-LIST and places them back to back.
   *
   * @param {!shaka.ads.HlsInterstitialParser.AssetsList_} data
   * @return {!Array<!shaka.ads.HlsInterstitialParser.AssetEntry_>}
   * @private
   */
  static readAssets_(data) {
    if (!data || !Array.isArray(data['ASSETS'])) {
      throw new Error('Invalid HLS asset list');
    }
    /** @type {!Array<shaka.ads.HlsInterstitialParser.Asset_>} */
    const assets = data['ASSETS'];
    let offset = 0;
    return assets.map((asset, index) => {
      if (!asset || typeof asset['URI'] != 'string' ||
          asset['DURATION'] < 0) {
        throw new Error('Invalid HLS asset description');
      }
      const duration = parseFloat(asset['DURATION']) || 0;
      const entry = {
        index,
        uri: asset['URI'],
        duration,
        offset,
      };
      offset += duration;
      return entry;
    });
  }

  /**
   * Creates a deferred resolver for an HLS asset list. Parsing remains pure;
   * only invoking resolve performs the request. The common manager controls
   * when to invoke it and can abort it without knowing the resource format.
   *
   * @param {!shaka.ads.HlsInterstitialParser.AssetListDescriptor_} descriptor
   * @param {!shaka.net.NetworkingEngine} networkingEngine
   * @param {string} sessionId
   * @return {!shaka.ads.DeferredInterstitial}
   * @private
   */
  static createDeferredInterstitial_(descriptor, networkingEngine, sessionId) {
    const Parser = shaka.ads.HlsInterstitialParser;
    // The resource holds all the descriptor attributes, including updates
    // of its playout limit received while it is unresolved.
    return shaka.ads.Utils.createDeferredInterstitial(descriptor,
        networkingEngine,
        (offset) => Parser.getUriWithParams_(
            descriptor.assetListUri, sessionId, offset),
        (data, uri, offset, resource) => {
          const interstitials = Parser.parseAssetList(
              /** @type {!shaka.ads.HlsInterstitialParser.AssetsList_} */ (
                data),
              /** @type {?} */ (resource), uri, offset);
          for (const interstitial of interstitials) {
            interstitial.uri = Parser.getUriWithParams_(
                interstitial.uri || '', sessionId);
          }
          return interstitials;
        }, {
          type: shaka.net.NetworkingEngine.AdvancedRequestType
              .INTERSTITIAL_ASSET_LIST,
        });
  }

  /**
   * Parses the ASSET-LIST of a concurrent interstitial (SVTA2053-3, 6.6).
   * Its assets are presented one after the other from the start of the
   * range, each over the primary content, which keeps playing: with its
   * layout options, or else with its URI as a linear default. An asset with
   * nothing the device can present is skipped, and with the default
   * skipTiming, "collapse", the assets after it start where it would have
   * started.
   *
   * @param {!Object} data The ASSET-LIST.
   * @param {!shaka.ads.HlsInterstitialParser.AssetListDescriptor_} descriptor
   * @param {string} responseUri
   * @param {?shaka.ads.PresentationSelector.Capabilities=} capabilities
   *   What the device can present. Without them, no asset is skipped for
   *   what it presents.
   * @return {!Array<shaka.ads.Interstitial>}
   */
  static parseConcurrentAssetList(data, descriptor, responseUri,
      capabilities = null) {
    const PresentationSelector = shaka.ads.PresentationSelector;
    const SvtaParser = shaka.ads.SvtaInterstitialParser;
    if (!data || !Array.isArray(data['ASSETS'])) {
      throw new Error('Invalid HLS asset list');
    }
    const assets = /** @type {!Array<?Object>} */ (data['ASSETS']);
    const preserve = data['skipTiming'] == 'preserve';
    // X-PLAYOUT-LIMIT limits the playout of the whole range.
    const end = descriptor.playoutLimit != null ?
        descriptor.startTime + descriptor.playoutLimit : Infinity;
    const id = descriptor.id || 'hls_' + descriptor.startTime;
    const interstitials = [];
    let offset = 0;
    for (let index = 0; index < assets.length; index++) {
      const asset = assets[index];
      if (!asset) {
        throw new Error('Invalid HLS asset description');
      }
      // An asset without URI exists only in this class (SVTA2053-3, 6.6.5).
      const uri = typeof asset['URI'] == 'string' && asset['URI'] ?
          shaka.util.URL.resolve(responseUri, asset['URI']) : null;
      const duration = Number(asset['DURATION']);
      const assetDuration = Number.isFinite(duration) && duration > 0 ?
          duration : 0;
      const startTime = descriptor.startTime + offset;
      const interstitial = startTime < end ? SvtaParser.parseConcurrentAsset(
          asset['X-AD-CREATIVE-SIGNALING'], uri, startTime, assetDuration,
          id + '_shaka_asset_' + index, id, responseUri) : null;
      const presentable = !!interstitial && (!capabilities ||
          !!PresentationSelector.select(
              PresentationSelector.fromInterstitial(interstitial),
              capabilities));
      if (presentable) {
        if (interstitial.endTime != null && interstitial.endTime > end) {
          interstitial.playoutLimit = end - interstitial.startTime;
          if (interstitial.resumeOffset != null) {
            interstitial.resumeOffset = interstitial.playoutLimit;
          }
          interstitial.endTime = end;
        }
        interstitials.push(interstitial);
      }
      if (presentable || preserve) {
        offset += assetDuration;
      }
    }
    for (let i = 0; i < interstitials.length; i++) {
      interstitials[i].podSize = interstitials.length;
      interstitials[i].podPosition = i + 1;
    }
    return interstitials;
  }

  /**
   * Creates a deferred resolver for the ASSET-LIST of a concurrent
   * interstitial, which is requested with the capabilities of the device
   * (SVTA2053-3, 5.3.3).
   *
   * @param {!shaka.ads.HlsInterstitialParser.AssetListDescriptor_} descriptor
   * @param {!shaka.net.NetworkingEngine} networkingEngine
   * @return {!shaka.ads.DeferredInterstitial}
   * @private
   */
  static createDeferredConcurrentInterstitial_(descriptor, networkingEngine) {
    return shaka.ads.Utils.createDeferredInterstitial(descriptor,
        networkingEngine,
        (offset, capabilities) =>
          shaka.ads.SvtaInterstitialParser.withCapabilities(
              descriptor.assetListUri, capabilities),
        (data, uri, offset, resource, capabilities) =>
          shaka.ads.HlsInterstitialParser.parseConcurrentAssetList(
              /** @type {!Object} */ (data),
              /** @type {?} */ (resource), uri, capabilities), {
          type: shaka.net.NetworkingEngine.AdvancedRequestType
              .INTERSTITIAL_ASSET_LIST,
        });
  }

  /**
   * @param {string} uri
   * @param {string} sessionId
   * @param {number=} offset
   * @return {string}
   * @private
   */
  static getUriWithParams_(uri, sessionId, offset = 0) {
    if (uri.startsWith('data:')) {
      return uri;
    }
    const params = new Map();
    params.set('_HLS_primary_id', sessionId);
    if (offset > 0) {
      params.set('_HLS_start_offset',
          String(Math.round(offset * 1000) / 1000));
    }
    return shaka.util.URL.appendParams(uri, params);
  }

  /**
   * Returns the string data of the HLS metadata frame with the given key, or
   * null if there is no such frame.
   *
   * @param {shaka.extern.HLSMetadata} hlsMetadata
   * @param {string} key
   * @return {?string}
   * @private
   */
  static getMetadataValue_(hlsMetadata, key) {
    const frame = hlsMetadata.values.find((v) => v.key == key);
    return frame ? /** @type {string} */ (frame.data) : null;
  }

  /**
   * Computes the start/end times of an interstitial from its HLS metadata. When
   * the Date Range has no ID, the times are floored to a tenth of a second.
   *
   * @param {shaka.extern.HLSMetadata} hlsMetadata
   * @param {?string} id
   * @return {{startTime: number, endTime: ?number}}
   * @private
   */
  static getInterstitialTimes_(hlsMetadata, id) {
    const startTime = id == null ?
        Math.floor(hlsMetadata.startTime * 10) / 10 :
        hlsMetadata.startTime;
    let endTime = hlsMetadata.endTime;
    if (hlsMetadata.endTime && hlsMetadata.endTime != Infinity &&
        typeof(hlsMetadata.endTime) == 'number') {
      endTime = id == null ?
          Math.floor(hlsMetadata.endTime * 10) / 10 :
          hlsMetadata.endTime;
    }
    return {startTime, endTime};
  }

  /**
   * Parses the CUE attribute (ONCE/PRE/POST) from HLS metadata. X-CUE was
   * the provisional name and is supported as a fallback for compatibility.
   *
   * @param {shaka.extern.HLSMetadata} hlsMetadata
   * @return {{once: boolean, pre: boolean, post: boolean}}
   * @private
   */
  static parseCue_(hlsMetadata) {
    const Parser = shaka.ads.HlsInterstitialParser;
    const cue = Parser.getMetadataValue_(hlsMetadata, 'CUE') ||
        Parser.getMetadataValue_(hlsMetadata, 'X-CUE');
    return {
      once: cue != null && cue.includes('ONCE'),
      pre: cue != null && cue.includes('PRE'),
      post: cue != null && cue.includes('POST'),
    };
  }
};


/**
 * The class of the EXT-X-DATERANGE of a concurrent interstitial (SVTA2053-3,
 * 6.6.1).
 *
 * @const {string}
 * @private
 */
shaka.ads.HlsInterstitialParser.CONCURRENT_CLASS_ =
    'com.svta.hls.concurrentInterstitial';


/**
 * @typedef {{
 *   interstitials: !Array<shaka.ads.Interstitial>,
 *   assetList: ?shaka.ads.HlsInterstitialParser.AssetListDescriptor_,
 * }}
 * @private
 */
shaka.ads.HlsInterstitialParser.ParsedMetadata_;


/**
 * @typedef {{
 *   interstitials: !Array<shaka.ads.Interstitial>,
 *   deferred: !Array<!shaka.ads.DeferredInterstitial>,
 *   pods: !Array<!shaka.ads.SvtaInterstitialParser.StandalonePod>,
 *   playoutLimitUpdate: ?{id: string, playoutLimit: number},
 *   preloadHint: ?{targetId: string, startTime: number},
 * }}
 *
 * @property {!Array<shaka.ads.Interstitial>} interstitials
 *   Interstitials ready to be scheduled.
 * @property {!Array<!shaka.ads.DeferredInterstitial>} deferred
 *   Resources (asset lists, remote pods) to be resolved before scheduling.
 * @property {!Array<!shaka.ads.SvtaInterstitialParser.StandalonePod>} pods
 *   SVTA pods whose slots are carried separately.
 * @property {?{id: string, playoutLimit: number}} playoutLimitUpdate
 *   A playout limit for an interstitial or resource that may already exist.
 * @property {?{targetId: string, startTime: number}} preloadHint
 *   The time from which the target's resources may be resolved.
 */
shaka.ads.HlsInterstitialParser.Result;


/**
 * Holds the parsed metadata of an HLS X-ASSET-LIST interstitial whose
 * resolution has been deferred until playback approaches it.
 *
 * @typedef {{
 *   id: ?string,
 *   groupId: ?string,
 *   startTime: number,
 *   endTime: ?number,
 *   assetListUri: string,
 *   isSkippable: boolean,
 *   skipOffset: ?number,
 *   skipFor: ?number,
 *   canJump: boolean,
 *   resumeOffset: ?number,
 *   playoutLimit: ?number,
 *   once: boolean,
 *   pre: boolean,
 *   post: boolean,
 *   timelineRange: boolean,
 *   resolutionTimeOffset: (number|undefined),
 *   resolving: boolean,
 *   resolved: boolean,
 * }}
 *
 * @property {?string} id
 * @property {?string} groupId
 * @property {number} startTime
 * @property {?number} endTime
 * @property {string} assetListUri
 * @property {boolean} isSkippable
 * @property {?number} skipOffset
 * @property {?number} skipFor
 * @property {boolean} canJump
 * @property {?number} resumeOffset
 * @property {?number} playoutLimit
 * @property {boolean} once
 * @property {boolean} pre
 * @property {boolean} post
 * @property {boolean} timelineRange
 * @property {(number|undefined)} resolutionTimeOffset
 *   The offset in seconds before startTime at which the asset list may be
 *   resolved. Undefined or 0 means use the interstitialPreloadAheadTime
 *   default.
 * @property {boolean} resolving
 *   Whether a deferred resolution request is already in flight.
 * @property {boolean} resolved
 *   Whether the asset list has already been resolved. Retained (only for live
 *   streams that allow starting mid-interstitial) so that seeking back into the
 *   break can re-request the asset list with an updated _HLS_start_offset.
 * @private
 */
shaka.ads.HlsInterstitialParser.AssetListDescriptor_;


/* eslint-disable @stylistic/max-len */
/**
 * @typedef {{
 *   ASSETS: !Array<shaka.ads.HlsInterstitialParser.Asset_>,
 *   SKIP-CONTROL: (shaka.ads.HlsInterstitialParser.SkipControl_|undefined),
 *   X-AD-CREATIVE-SIGNALING: (shaka.extern.AdCreativeSignaling.CarriageEnvelope|undefined),
 * }}
 *
 * @property {!Array<shaka.ads.HlsInterstitialParser.Asset_>} ASSETS
 * @property {?shaka.ads.HlsInterstitialParser.SkipControl_} SKIP-CONTROL
 * @property {?shaka.extern.AdCreativeSignaling.CarriageEnvelope} X-AD-CREATIVE-SIGNALING
 * @private
 */
shaka.ads.HlsInterstitialParser.AssetsList_;
/* eslint-enable @stylistic/max-len */


/* eslint-disable @stylistic/max-len */
/**
 * @typedef {{
 *   URI: string,
 *   DURATION: number,
 *   X-AD-CREATIVE-SIGNALING: (shaka.extern.AdCreativeSignaling.CarriageEnvelope|undefined),
 * }}
 *
 * @property {string} URI
 * @property {number} DURATION
 * @property {?shaka.extern.AdCreativeSignaling.CarriageEnvelope} X-AD-CREATIVE-SIGNALING
 * @private
 */
shaka.ads.HlsInterstitialParser.Asset_;
/* eslint-enable @stylistic/max-len */


/**
 * @typedef {{
 *   index: number,
 *   uri: string,
 *   duration: number,
 *   offset: number,
 * }}
 *
 * @property {number} index
 *   The position of the asset in the ASSET-LIST.
 * @property {string} uri
 *   The URI of the asset, unresolved. Empty for an asset with nothing to
 *   play.
 * @property {number} duration
 * @property {number} offset
 *   The start of the asset within the interstitial: the duration of the
 *   assets before it.
 * @private
 */
shaka.ads.HlsInterstitialParser.AssetEntry_;


/**
 * @typedef {{
 *   OFFSET: (number|undefined),
 *   DURATION: (number|undefined),
 * }}
 *
 * @property {number} OFFSET
 * @property {number} DURATION
 * @private
 */
shaka.ads.HlsInterstitialParser.SkipControl_;
