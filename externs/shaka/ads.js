/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


/**
 * @externs
 */

/**
 * @typedef {{
 *   loadTimes: !Array<number>,
 *   averageLoadTime: number,
 *   started: number,
 *   overlayAds: number,
 *   playedCompletely: number,
 *   skipped: number,
 *   errors: number
 * }}
 *
 * @description
 * Contains statistics and information about the current state of the player.
 *
 * @property {number} loadTimes
 *   The set of amounts of time it took to get the final manifest.
 * @property {number} averageLoadTime
 *   The average time it took to get the final manifest.
 * @property {number} started
 *   The number of ads started (linear and overlays ads).
 * @property {number} overlayAds
 *   The number of overlay ads started.
 * @property {number} playedCompletely
 *   The number of ads played completely.
 * @property {number} skipped
 *   The number of ads skipped.
 * @property {number} errors
 *   The number of ads with errors.
 * @exportDoc
 */
shaka.extern.AdsStats;


/**
 * @typedef {{
 *   start: number,
 *   end: ?number
 * }}
 *
 * @description
 * Contains the times of a range of an Ad.
 *
 * @property {number} start
 *   The start time of the range, in milliseconds.
 * @property {number} end
 *   The end time of the range, in milliseconds.
 * @exportDoc
 */
shaka.extern.AdCuePoint;


/**
 * @typedef {{
 *   id: ?string,
 *   groupId: ?string,
 *   startTime: number,
 *   endTime: ?number,
 *   uri: ?string,
 *   playbackMode: (string|undefined),
 *   adCreativeSignaling: (?shaka.extern.AdCreativeSignaling.Slot|undefined),
 *   pod: (?shaka.extern.AdCreativeSignaling.Pod|undefined),
 *   podOffset: (number|undefined),
 *   startOffset: (number|undefined),
 *   podSize: (number|undefined),
 *   podPosition: (number|undefined),
 *   mimeType: ?string,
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
 *   loop: boolean,
 *   overlay: ?shaka.extern.AdPositionInfo,
 *   displayOnBackground: boolean,
 *   currentVideo: ?shaka.extern.AdPositionInfo,
 *   background: ?string,
 *   clickThroughUrl: ?string,
 *   tracking: ?shaka.extern.AdTrackingEvent,
 * }}
 *
 * @description
 * Contains the ad interstitial info.
 * <br>
 * Deprecated, and to be removed in v6: use <code>shaka.extern.AdBreak</code>
 * and <code>shaka.extern.Ad</code> instead.
 * <code>shaka.extern.IAdManager.addCustomAdBreak</code> takes the place of
 * <code>addCustomInterstitial</code>, and the events give the
 * <code>adBreak</code> property in place of <code>interstitial</code>.
 * <code>groupId</code> is the <code>id</code> of the ad break, and the timing
 * fields (<code>startTime</code>, <code>pre</code>, <code>post</code>,
 * <code>endTime</code>, <code>once</code>, <code>canJump</code>,
 * <code>timelineRange</code>, <code>resumeOffset</code>,
 * <code>playoutLimit</code> and <code>resolutionTimeOffset</code>) are fields
 * of the ad break. The others are fields of its ad.
 *
 * @property {?string} id
 *   The id of the interstitial.
 * @property {?string} groupId
 *   The group id of the interstitial.
 * @property {number} startTime
 *   The start time of the interstitial.
 * @property {?number} endTime
 *   The end time of the interstitial.
 * @property {?string} uri
 *   The external media URI. May be null for embedded interstitials.
 * @property {(string|undefined)} playbackMode
 *   Either "external" (the default) or "embedded". Embedded interstitials
 *   describe media already present in the current content timeline.
 *   Deprecated, with no replacement.
 * @property {(?shaka.extern.AdCreativeSignaling.Slot|
 *   undefined)} adCreativeSignaling
 *   Validated SVTA2053 slot metadata.
 *   Deprecated. Use the <code>layouts</code>, <code>tracking</code>,
 *   <code>skipOffset</code> and <code>clickThroughUrl</code> of
 *   <code>shaka.extern.Ad</code> instead.
 * @property {(?shaka.extern.AdCreativeSignaling.Pod|undefined)} pod
 *   The containing SVTA pod, if any.
 *   Deprecated, with no replacement.
 * @property {(number|undefined)} podOffset
 *   The slot start relative to its pod.
 *   Deprecated, with no replacement.
 * @property {(number|undefined)} startOffset
 *   The initial seek offset within an external asset.
 *   Deprecated, with no replacement.
 * @property {(number|undefined)} podSize
 *   The number of slots in the pod.
 *   Deprecated. Use <code>shaka.extern.IAd.getSequenceLength</code>
 *   instead.
 * @property {(number|undefined)} podPosition
 *   The one-based position of the slot in the pod.
 *   Deprecated. Use <code>shaka.extern.IAd.getPositionInSequence</code>
 *   instead.
 * @property {?string} mimeType
 *   The mimeType of the interstitial if known.
 * @property {boolean} isSkippable
 *   Indicate if the interstitial is skippable.
 * @property {?number} skipOffset
 *   Time value that identifies when skip controls are made available to the
 *   end user.
 * @property {?number} skipFor
 *   The amount of time in seconds a skip button should be displayed for.
 *   Note that this value should be >= 0.
 * @property {boolean} canJump
 *   Indicate if the interstitial is jumpable.
 * @property {?number} resumeOffset
 *   Indicates where the primary playback will resume after the interstitial
 *   plays. It is expressed as a time lag from when interstitial playback was
 *   scheduled on the primary player's timeline. For live ad replacement it
 *   must be null.
 * @property {?number} playoutLimit
 *   Indicate a limit for the playout time of the entire interstitial.
 * @property {boolean} once
 *   Indicates that the interstitial should only be played once.
 * @property {boolean} pre
 *   Indicates that an action is to be triggered before playback of the
 *   primary asset begins, regardless of where playback begins in the primary
 *   asset.
 * @property {boolean} post
 *   Indicates that an action is to be triggered after the primary asset has
 *   been played to its end without error.
 * @property {boolean} timelineRange
 *   Indicates whether the  interstitial should be presented in a timeline UI
 *   as a single point or as a range.
 * @property {(number|undefined)} resolutionTimeOffset
 *   The offset, in seconds before <code>startTime</code>, at which the
 *   interstitial's resources (e.g. an HLS X-ASSET-LIST) may be resolved and
 *   preloaded. This maps to the DASH <code>earliestResolutionTimeOffset</code>
 *   attribute and to the HLS <code>com.apple.hls.preload</code> EXT-X-DATERANGE
 *   mechanism (RFC 8216bis Appendix F). When it is <code>undefined</code> or
 *   <code>0</code>, the <code>interstitialPreloadAheadTime</code> configuration
 *   value is used instead.
 * @property {boolean} loop
 *   Indicates that the interstitials should play in loop.
 *   Only applies if the interstitials is an overlay.
 *   Only supported when using multiple video elements for interstitials.
 *   Deprecated. Use <code>shaka.extern.Ad.loop</code> instead.
 * @property {?shaka.extern.AdPositionInfo} overlay
 *   Indicates the characteristics of the overlay
 *   Only supported when using multiple video elements for interstitials.
 *   Deprecated. Use <code>shaka.extern.Ad.layouts</code> instead.
 * @property {boolean} displayOnBackground
 *   Indicates if we should display on background, shrinking the current video.
 *   Deprecated. Use the <code>zDepth</code> of the primary content and the
 *   assets of <code>shaka.extern.Ad.layouts</code> instead.
 * @property {?shaka.extern.AdPositionInfo} currentVideo
 *   Indicates the characteristics of the current video.
 *   Only set if any feature changes.
 *   Deprecated. Use the primary content of
 *   <code>shaka.extern.Ad.layouts</code> instead.
 * @property {?string} background
 *   Specifies the background, the value can be any value of the CSS background
 *   property.
 *   Deprecated. Use an image asset of <code>shaka.extern.Ad.layouts</code>
 *   below the primary content instead.
 * @property {?string} clickThroughUrl
 *   Indicate the URL when the ad is clicked.
 * @property {?shaka.extern.AdTrackingEvent} tracking
 *   Contains the tracking events that should be sent.
 *   Deprecated. Use <code>shaka.extern.Ad.tracking</code> instead.
 * @deprecated Use shaka.extern.AdBreak and shaka.extern.Ad instead.
 * @exportDoc
 */
shaka.extern.AdInterstitial;


/**
 * @typedef {{
 *   id: (string|undefined),
 *   startTime: number,
 *   endTime: (number|undefined),
 *   once: (boolean|undefined),
 *   canJump: (boolean|undefined),
 *   timelineRange: (boolean|undefined),
 *   resumeOffset: (?number|undefined),
 *   playoutLimit: (?number|undefined),
 *   resolutionTimeOffset: (number|undefined),
 *   ads: !Array<shaka.extern.Ad>,
 * }}
 *
 * @description
 * An ad break added by the application: ads played one after the other at
 * the same time of the content. Only <code>startTime</code> and
 * <code>ads</code> are required.
 *
 * @property {(string|undefined)} id
 *   The id of the break.
 * @property {number} startTime
 *   The time of the content at which the break is played, in seconds.
 *   <code>0</code> is a pre-roll, played before playback starts wherever it
 *   starts, and <code>Infinity</code> a post-roll, played once the content
 *   has been played to its end.
 * @property {(number|undefined)} endTime
 *   The end of the range of the content the break replaces, in seconds, if
 *   any.
 * @property {(boolean|undefined)} once
 *   Whether the break is only played once. Defaults to <code>false</code>.
 * @property {(boolean|undefined)} canJump
 *   Whether the user can seek past the break without playing it. Defaults to
 *   <code>true</code>.
 * @property {(boolean|undefined)} timelineRange
 *   Whether the break is shown in a timeline UI as a range rather than as a
 *   point. Defaults to <code>false</code>.
 * @property {(?number|undefined)} resumeOffset
 *   Where the content resumes after the break, in seconds from
 *   <code>startTime</code>. If not given, the content resumes where it would
 *   be if the break had not been played; for live ad replacement it must not
 *   be given.
 * @property {(?number|undefined)} playoutLimit
 *   The longest time each ad of the break is played, in seconds.
 * @property {(number|undefined)} resolutionTimeOffset
 *   How long before <code>startTime</code> the break may be preloaded, in
 *   seconds. If not given, the <code>interstitialPreloadAheadTime</code>
 *   configuration value is used.
 * @property {!Array<shaka.extern.Ad>} ads
 *   The ads of the break, in the order they are played.
 * @exportDoc
 */
shaka.extern.AdBreak;


/**
 * @typedef {{
 *   id: (string|undefined),
 *   uri: (?string|undefined),
 *   mimeType: (?string|undefined),
 *   duration: (number|undefined),
 *   skipOffset: (?number|undefined),
 *   skipFor: (?number|undefined),
 *   loop: (boolean|undefined),
 *   clickThroughUrl: (?string|undefined),
 *   tracking: (!Array<!shaka.extern.AdCreativeSignaling.TrackingEvent>|
 *     undefined),
 *   layouts: (!Array<!shaka.extern.AdCreativeSignaling.LayoutOption>|
 *     undefined),
 * }}
 *
 * @description
 * An ad of a <code>shaka.extern.AdBreak</code>. It is played in place of the
 * content, or presented with the content in one of its layouts, with the
 * vocabulary of SVTA2053 (Ad Creative Signaling).
 *
 * @property {(string|undefined)} id
 *   The id of the ad.
 * @property {(?string|undefined)} uri
 *   The URI of the media played in place of the content: an image, an HTML
 *   document, a progressive file or a manifest. An ad with layouts is only
 *   played in place of the content, with this media, when none of its
 *   layouts can be presented.
 * @property {(?string|undefined)} mimeType
 *   The MIME type of the media, if known.
 * @property {(number|undefined)} duration
 *   For an ad with layouts, how long it is presented with the content, in
 *   seconds.
 * @property {(?number|undefined)} skipOffset
 *   If given, the ad is skippable, and this is the time, in seconds from its
 *   start, at which it can be skipped.
 * @property {(?number|undefined)} skipFor
 *   How long the skip button is displayed for, in seconds.
 * @property {(boolean|undefined)} loop
 *   Whether the media of an ad presented with the content plays in a loop.
 * @property {(?string|undefined)} clickThroughUrl
 *   The URL opened when the ad is clicked.
 * @property {(!Array<!shaka.extern.AdCreativeSignaling.TrackingEvent>|
 *   undefined)} tracking
 *   The tracking events of the ad, with the VAST event names
 *   (e.g. <code>impression</code>, <code>start</code>,
 *   <code>firstQuartile</code>), and for <code>progress</code> events, their
 *   offset in seconds.
 * @property {(!Array<!shaka.extern.AdCreativeSignaling.LayoutOption>|
 *   undefined)} layouts
 *   The layouts the ad can be presented with the content in, in order of
 *   preference, as SVTA2053 layout options. Each asset of a layout carries
 *   its own media. The first one the device can present is used.
 * @exportDoc
 */
shaka.extern.Ad;


/**
 * @typedef {{
 *   viewport: {x: number, y: number},
 *   topLeft: {x: number, y: number},
 *   size: {x: number, y: number}
 * }}
 *
 * @description
 * Contains the coordinates of a position info
 * <br>
 * Deprecated, and to be removed in v6, with
 * <code>shaka.extern.AdInterstitial</code>: use the viewports of
 * <code>shaka.extern.Ad.layouts</code> instead.
 *
 * @property {{x: number, y: number}} viewport
 *   The viewport in pixels.
 * @property {{x: number, y: number}} topLeft
 *   The topLeft in pixels.
 * @property {{x: number, y: number}} size
 *   The size in pixels.
 * @deprecated Use the layouts of shaka.extern.Ad instead.
 * @exportDoc
 */
shaka.extern.AdPositionInfo;


/**
 * @typedef {{
 *   impression: ?Array<string>,
 *   clickTracking: ?Array<string>,
 *   start: ?Array<string>,
 *   firstQuartile: ?Array<string>,
 *   midpoint: ?Array<string>,
 *   thirdQuartile: ?Array<string>,
 *   complete: ?Array<string>,
 *   skip: ?Array<string>,
 *   error: ?Array<string>,
 *   resume: ?Array<string>,
 *   pause: ?Array<string>,
 *   mute: ?Array<string>,
 *   unmute: ?Array<string>,
 * }}
 *
 * @description
 * Contains the Ad tracking events.
 * <br>
 * Deprecated, and to be removed in v6, with
 * <code>shaka.extern.AdInterstitial</code>: use
 * <code>shaka.extern.Ad.tracking</code>, a list of events with the same
 * names, instead.
 *
 * @property {?Array<string>} impression
 *   When the impression of the ad occurs.
 * @property {?Array<string>} clickTracking
 *   When the click through component of an ad is activated.
 * @property {?Array<string>} start
 *   When the start of the ad occurs.
 * @property {?Array<string>} firstQuartile
 *   When 25% of the ad was played.
 * @property {?Array<string>} midpoint
 *   When 50% of the ad was played.
 * @property {?Array<string>} thirdQuartile
 *   When 75% of the ad was played.
 * @property {?Array<string>} complete
 *   When 100% of the ad was played to the end.
 * @property {?Array<string>} skip
 *   When a user action has caused the ad to be skipped.
 * @property {?Array<string>} error
 *  When an error has occurred during the presentation of an ad.
 * @property {?Array<string>} resume
 *  When a user action has caused the ad to begin again after previously being
 *  paused or stopped.
 * @property {?Array<string>} pause
 *  When a user action has caused the ad to be paused.
 * @property {?Array<string>} mute
 *  When a user action has caused the ad to be muted.
 * @property {?Array<string>} unmute
 *  When a user action has caused the ad to be unmuted.
 * @deprecated Use the tracking of shaka.extern.Ad instead.
 * @exportDoc
 */
shaka.extern.AdTrackingEvent;


/**
 * An object that's responsible for all the ad-related logic
 * in the player.
 *
 * @interface
 * @exportDoc
 */
shaka.extern.IAdManager = class extends EventTarget {
  /**
   * @param {string} locale
   */
  setLocale(locale) {}

  /**
   * @param {!HTMLElement} clientSideAdContainer
   * @param {!HTMLElement} serverSideAdContainer
   */
  setContainers(clientSideAdContainer, serverSideAdContainer) {}

  /**
   * Called by the Player to provide an updated configuration any time it
   * changes.
   * Must be called at least once before init*().
   *
   * @param {shaka.extern.AdsConfiguration} config
   */
  configure(config) {}

  release() {}

  onAssetUnload() {}

  // IMA SDK Client Side

  /**
   * @param {!google.ima.AdsRequest} imaRequest
   * @param {?google.ima.AdsRenderingSettings} adsRenderingSettings
   */
  requestClientSideAds(imaRequest, adsRenderingSettings) {}

  /**
   * @param {!google.ima.AdsRenderingSettings} adsRenderingSettings
   */
  updateClientSideAdsRenderingSettings(adsRenderingSettings) {}

  // IMA DAI SDK Server Side

  /**
   * @param {!google.ima.dai.api.StreamRequest} imaRequest
   * @param {string=} backupUrl
   * @return {!Promise<string>}
   */
  requestServerSideStream(imaRequest, backupUrl) {}

  /**
   * @param {Object} adTagParameters
   */
  replaceServerSideAdTagParameters(adTagParameters) {}


  // Media Tailor

  /**
   * @param {string} url
   * @param {Object} adsParams
   * @param {string=} backupUrl
   * @return {!Promise<string>}
   */
  requestMediaTailorStream(url, adsParams, backupUrl) {}

  /**
   * @param {string} url
   */
  addMediaTailorTrackingUrl(url) {}

  // Interstitials

  /**
   * @param {shaka.extern.AdInterstitial} interstitial
   * @deprecated Use addCustomAdBreak instead.
   */
  addCustomInterstitial(interstitial) {}

  /**
   * Adds an ad break, whose ads are played or presented as interstitials.
   *
   * @param {shaka.extern.AdBreak} adBreak
   */
  addCustomAdBreak(adBreak) {}

  /**
   * @param {string} url
   * @return {!Promise}
   */
  addAdUrlInterstitial(url) {}

  /**
   * @return {shaka.Player}
   */
  getInterstitialPlayer() {}

  // Utils

  /**
   * @return {!Array<!shaka.extern.AdCuePoint>}
   */
  getCuePoints() {}

  /**
   * Get statistics for the current playback session. If the player is not
   * playing content, this will return an empty stats object.
   */
  getStats() {}

  /**
   * Fired when the manifest is updated.
   *
   * @param {boolean} isLive
   */
  onManifestUpdated(isLive) {}

  /**
   * @param {shaka.extern.ID3Metadata} metadata
   * @param {number} timestampOffset
   */
  onHlsTimedMetadata(metadata, timestampOffset) {}

  /**
   * @param {shaka.extern.MetadataFrame} value
   */
  onCueMetadataChange(value) {}

  /**
   * @param {shaka.extern.HLSMetadata} metadata
   * @return {!Promise}
   */
  onHLSMetadata(metadata) {}

  /**
   * @param {shaka.extern.TimelineRegionInfo} region
   */
  onDASHMetadata(region) {}

  /**
   * @return {?shaka.extern.IAd}
   */
  getCurrentAd() {}
};


/**
 * A factory for creating the ad manager.
 *
 * @typedef {function(shaka.Player):!shaka.extern.IAdManager}
 * @exportDoc
 */
shaka.extern.IAdManager.Factory;


/**
 * Interface for Ad objects.
 *
 * @extends {shaka.util.IReleasable}
 * @interface
 * @exportDoc
 */
shaka.extern.IAd = class {
  /**
   * @return {boolean}
   */
  needsSkipUI() {}

  /**
   * @return {boolean}
   */
  isClientRendering() {}

  /**
   * @return {boolean}
   */
  hasCustomClick() {}

  /**
   * @return {boolean}
   */
  isUsingAnotherMediaElement() {}

  /**
   * @return {number}
   */
  getDuration() {}

  /**
   * Gets the minimum suggested duration.  Defaults to being equivalent to
   * getDuration() for server-side ads.
   * @see http://bit.ly/3q3U6hI
   * @return {number}
   */
  getMinSuggestedDuration() {}

  /**
   * @return {number}
   */
  getRemainingTime() {}

  /**
   * @return {number}
   */
  getTimeUntilSkippable() {}

  /**
   * @return {boolean}
   */
  isPaused() {}

  /**
   * @return {boolean}
   */
  isSkippable() {}

  /**
   * @return {boolean}
   */
  canSkipNow() {}

  skip() {}

  play() {}

  pause() {}

  /**
   * @return {number}
   */
  getVolume() {}

  /**
   * @param {number} volume
   */
  setVolume(volume) {}

  /**
   * @return {boolean}
   */
  isMuted() {}

  /**
   * @param {boolean} muted
   */
  setMuted(muted) {}

  /**
   * @return {boolean}
   */
  isLinear() {}

  /**
   * @param {number} width
   * @param {number} height
   */
  resize(width, height) {}

  /**
   * @return {number}
   */
  getSequenceLength() {}

  /**
   * @return {number}
   */
  getPositionInSequence() {}

  /**
   * @return {string}
   */
  getTitle() {}

  /**
   * @return {string}
   */
  getDescription() {}

  /**
   * @return {number}
   */
  getVastMediaBitrate() {}

  /**
   * @return {number}
   */
  getVastMediaHeight() {}

  /**
   * @return {number}
   */
  getVastMediaWidth() {}

  /**
   * @return {string}
   */
  getVastAdId() {}

  /**
   * @return {string}
   */
  getAdId() {}

  /**
   * @return {string}
   */
  getCreativeAdId() {}

  /**
   * @return {string}
   */
  getAdvertiserName() {}

  /**
   * @return {?string}
   */
  getMediaUrl() {}

  /**
   * @return {number}
   */
  getTimeOffset() {}

  /**
   * @return {number}
   */
  getPodIndex() {}
};


/**
 * @typedef {{
 *   id: ?string,
 *   startTime: number,
 *   endTime: ?number,
 *   pre: boolean,
 *   post: boolean,
 *   canJump: boolean,
 *   timelineRange: boolean,
 *   playoutLimit: ?number,
 *   resolutionTimeOffset: (number|undefined),
 *   resolving: boolean,
 *   resolved: boolean,
 *   resolve: function(number):!Promise<!Array<shaka.extern.AdInterstitial>>,
 *   abort: function():!Promise,
 * }}
 */
shaka.extern.DeferredInterstitial;
