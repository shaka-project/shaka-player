/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.AdManager');

goog.require('goog.asserts');
goog.require('shaka.Deprecate');
goog.require('shaka.Player');
goog.require('shaka.ads.AdsStats');
goog.require('shaka.ads.ClientSideAdManager');
goog.require('shaka.ads.DashInterstitialParser');
goog.require('shaka.ads.HlsInterstitialParser');
goog.require('shaka.ads.InterstitialAdManager');
goog.require('shaka.ads.MediaTailorAdManager');
goog.require('shaka.ads.PublicInterstitial');
goog.require('shaka.ads.ServerSideAdManager');
goog.require('shaka.ads.SvtaInterstitialParser');
goog.require('shaka.ads.SvtaInterstitialTracker');
goog.require('shaka.ads.Utils');
goog.require('shaka.log');
goog.require('shaka.media.ManifestParser');
goog.require('shaka.util.Error');
goog.require('shaka.util.FakeEvent');
goog.require('shaka.util.FakeEventTarget');
goog.require('shaka.util.IReleasable');

goog.requireType('shaka.net.NetworkingEngine');


/**
 * @event shaka.ads.AdManager.AdsLoadedEvent
 * @description Fired when a sequence of ads has been loaded.
 * @property {string} type
 *   'ads-loaded'
 * @property {number} loadTime
 *    The time it takes to load ads.
 * @exportDoc
 */

/**
 * @event shaka.ads.AdManager.AdStartedEvent
 * @description Fired when an ad has started playing.
 * @property {string} type
 *   'ad-started'
 * @property {!shaka.extern.IAd} ad
 *    The ad that has started playing.
 * @property {Object} sdkAdObject
 *    The ad object in the SDK format, if there is one.
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @property {(shaka.extern.AdBreak|undefined)} adBreak
 *    The ad break that describes the ad, with that ad alone, if it is an
 *    interstitial ad.
 * @property {(shaka.extern.AdInterstitial|undefined)} interstitial
 *    The interstitial that describes the ad, if it is an interstitial ad.
 *    Deprecated, and to be removed in v6. Use <code>adBreak</code> instead.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdPlayingEvent
 * @description Fired when an ad actually starts playback.
 *   This event is triggered when the ad's media element enters the
 *   'playing' state, indicating that the ad is truly rendering and
 *   its playhead is advancing.
 *
 *   Unlike AdStartedEvent, which signals the intent to start an ad,
 *   this event guarantees that playback has begun successfully.
 *
 * @property {string} type
 *   'ad-playing'
 * @property {!shaka.extern.IAd} ad
 *   The ad that is now playing.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdCompleteEvent
 * @description Fired when an ad has played through.
 * @property {string} type
 *   'ad-complete'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdSkippedEvent
 * @description Fired when an ad has been skipped.
 * @property {string} type
 *   'ad-skipped'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdFirstQuartileEvent
 * @description Fired when an ad has played through the first 1/4.
 * @property {string} type
 *   'ad-first-quartile'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdMidpointEvent
 * @description Fired when an ad has played through its midpoint.
 * @property {string} type
 *   'ad-midpoint'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdThirdQuartileEvent
 * @description Fired when an ad has played through the third quartile.
 * @property {string} type
 *   'ad-third-quartile'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdStoppedEvent
 * @description Fired when an ad has stopped playing, was skipped,
 *   or was unable to proceed due to an error.
 * @property {string} type
 *   'ad-stopped'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdVolumeChangedEvent
 * @description Fired when an ad's volume changed.
 * @property {string} type
 *   'ad-volume-changed'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdMutedEvent
 * @description Fired when an ad was muted.
 * @property {string} type
 *   'ad-muted'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdPausedEvent
 * @description Fired when an ad was paused.
 * @property {string} type
 *   'ad-paused'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdResumedEvent
 * @description Fired when an ad was resumed after a pause.
 * @property {string} type
 *   'ad-resumed'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdSkipStateChangedEvent
 * @description Fired when an ad's skip state changes (for example, when
 *  it becomes possible to skip the ad).
 * @property {string} type
 *   'ad-skip-state-changed'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdCuePointsChangedEvent
 * @description Fired when the ad cue points change, signalling ad breaks
 *  change.
 * @property {string} type
 *   'ad-cue-points-changed'
 * @property {!Array<!shaka.extern.AdCuePoint>} cuepoints
 *    The ad cue points, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdProgressEvent
 * @description Fired when there is an update to the current ad's progress.
 * @property {string} type
 *   'ad-progress'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdBufferingEvent
 * @description Fired when the ad has stalled playback to buffer.
 * @property {string} type
 *   'ad-buffering'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdImpressionEvent
 * @description Fired when the impression URL has been pinged.
 * @property {string} type
 *   'ad-impression'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdClickEvent
 * @description Fired when the ad was clicked.
 * @property {string} type
 *   'ad-clicked'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdDurationChangedEvent
 * @description Fired when the ad's duration changes.
 * @property {string} type
 *   'ad-duration-changed'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdClosedEvent
 * @description Fired when the ad was closed by the user.
 * @property {string} type
 *   'ad-closed'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdLoadedEvent
 * @description Fired when the ad data becomes available.
 * @property {string} type
 *   'ad-loaded'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AllAdsCompletedEvent
 * @description Fired when the ads manager is done playing all the ads.
 * @property {string} type
 *   'all-ads-completed'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdLinearChangedEvent
 * @description Fired when the displayed ad changes from
 *   linear to nonlinear, or vice versa.
 * @property {string} type
 *   'ad-linear-changed'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdMetadataEvent
 * @description Fired when the ad's metadata becomes available.
 * @property {string} type
 *   'ad-metadata'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager#AdBreakReadyEvent
 * @description Fired when the client-side SDK is ready to play a
 *   VPAID ad or an ad rule.
 * @property {string} type
 *   'ad-break-ready'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager#AdBreakStartedEvent
 * @description Fired when ad manager starts an ad break.
 * @property {string} type
 *   'ad-break-started'
 * @property {number} timeOffset
 *    The time offset for the ad break.
 * @property {number} startedAt
 *    Indicate at what position in the original content the break has started.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager#AdBreakEndedEvent
 * @description Fired when ad manager ends an ad break.
 * @property {string} type
 *   'ad-break-ended'
 * @property {number} timeOffset
 *    The time offset for the ad break.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager#AdInterstitialPreloadEvent
 * @description Fired when the ad manager starts the preload of an interstitial.
 * @property {string} type
 *   'ad-interstitial-preload'
 * @property {shaka.extern.AdBreak} adBreak
 *    The ad break to preload, with a single ad.
 * @property {shaka.extern.AdInterstitial} interstitial
 *    The interstitial to preload.
 *    Deprecated, and to be removed in v6. Use <code>adBreak</code> instead.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager#AdInterstitialPreloadedEvent
 * @description Fired when the ad manager finish the preload of an interstitial.
 * @property {string} type
 *   'ad-interstitial-preloaded'
 * @property {shaka.extern.AdBreak} adBreak
 *    The ad break preloaded, with a single ad.
 * @property {shaka.extern.AdInterstitial} interstitial
 *    The interstitial preloaded.
 *    Deprecated, and to be removed in v6. Use <code>adBreak</code> instead.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdRecoverableErrorEvent
 * @description Fired when the a non-fatal error was encountered.
 *   The presentation will continue with the same or next ad playback
 *   depending on the error situation.
 * @property {string} type
 *   'ad-recoverable-error'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.Utils.AD_ERROR
 * @description Fired when a fatal error is encountered.
 * @property {string} type
 *   'ad-error'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdInteractionEvent
 * @description Fired when an ad triggers the interaction callback.
 * @property {string} type
 *   'ad-interaction'
 * @property {Object} originalEvent
 *    The native SDK event, if available.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager#ImaAdManagerLoadedEvent
 * @description Fired when the native IMA ad manager becomes available.
 * @property {string} type
 *   'ima-ad-manager-loaded'
 * @property {!Object} imaAdManager
 *    The native IMA ad manager.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager#ImaStreamManagerLoadedEvent
 * @description Fired when the native IMA stream manager becomes available.
 * @property {string} type
 *   'ima-stream-manager-loaded'
 * @property {!Object} imaStreamManager
 *    The native IMA stream manager.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdClickedEvent
 * @description Fired when the ad was clicked.
 * @property {string} type
 *   'ad-clicked'
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdContentPauseRequestedEvent
 * @description Fired when the ad requires the main content to be paused.
 *   Fired when the platform does not support multiple media elements.
 * @property {string} type
 *   'ad-content-pause-requested'
 * @property {?boolean} saveLivePosition
 *    Indicates whether the live position has to be saved or not.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdContentResumeRequestedEvent
 * @description Fired when the ad requires the main content to be resumed.
 *   Fired when the platform does not support multiple media elements.
 * @property {string} type
 *   'ad-content-resume-requested'
 * @property {?number} offset
 *   Indicates the offset that should be applied to the previously saved time.
 * @exportDoc
 */


/**
 * @event shaka.ads.AdManager.AdContentResumeRequestedEvent
 * @description Fired when the ad requires the video of the main content to be
 *   attached.
 * @property {string} type
 *   'ad-content-attach-requested'
 * @exportDoc
 */


/**
 * A class responsible for ad-related interactions.
 * @implements {shaka.extern.IAdManager}
 * @implements {shaka.util.IReleasable}
 * @export
 */
shaka.ads.AdManager = class extends shaka.util.FakeEventTarget {
  /**
   * @param {shaka.Player} player
   */
  constructor(player) {
    super();
    /** @private {?shaka.Player} */
    this.player_ = player;
    /** @private {shaka.ads.InterstitialAdManager} */
    this.interstitialAdManager_ = null;
    /** @private {shaka.ads.ClientSideAdManager} */
    this.csAdManager_ = null;
    /** @private {shaka.ads.MediaTailorAdManager} */
    this.mtAdManager_ = null;
    /** @private {shaka.ads.ServerSideAdManager} */
    this.ssAdManager_ = null;
    /** @private {shaka.ads.AdsStats} */
    this.stats_ = new shaka.ads.AdsStats();
    /** @private {string} locale */
    this.locale_ = navigator.language;
    /** @private {?shaka.extern.AdsConfiguration} */
    this.config_ = null;
    /** @private {?shaka.extern.IAd} */
    this.currentAd_ = null;
    /** @private {?shaka.ads.HlsInterstitialParser} */
    this.hlsParser_ = null;
    /** @private {?shaka.ads.SvtaInterstitialTracker} */
    this.svtaTracker_ = null;
    /** @private {HTMLElement} */
    this.clientSideAdContainer_ = null;
    /** @private {HTMLElement} */
    this.serverSideAdContainer_ = null;
  }

  /**
   * @override
   * @export
   */
  setLocale(locale) {
    this.locale_ = locale;
  }

  /**
   * @override
   * @export
   */
  setContainers(clientSideAdContainer, serverSideAdContainer) {
    this.clientSideAdContainer_ = clientSideAdContainer;
    this.serverSideAdContainer_ = serverSideAdContainer;
  }

  /**
   * @override
   * @export
   */
  configure(config) {
    this.config_ = config;
    if (this.interstitialAdManager_) {
      this.interstitialAdManager_.configure(this.config_);
    }
    if (this.csAdManager_) {
      this.csAdManager_.configure(this.config_);
    }
    if (this.ssAdManager_) {
      this.ssAdManager_.configure(this.config_);
    }
    if (this.mtAdManager_) {
      this.mtAdManager_.configure(this.config_);
    }
  }

  /**
   * @override
   * @export
   */
  release() {
    if (this.csAdManager_) {
      this.csAdManager_.release();
      this.csAdManager_ = null;
    }
    if (this.ssAdManager_) {
      this.ssAdManager_.release();
      this.ssAdManager_ = null;
    }
    if (this.mtAdManager_) {
      this.mtAdManager_.release();
      this.mtAdManager_ = null;
    }
    if (this.interstitialAdManager_) {
      this.interstitialAdManager_.release();
      this.interstitialAdManager_ = null;
    }
    if (this.svtaTracker_) {
      this.svtaTracker_.release();
      this.svtaTracker_ = null;
    }
    super.release();
  }

  /**
   * @override
   * @export
   */
  onAssetUnload() {
    this.hlsParser_ = null;
    if (this.svtaTracker_) {
      this.svtaTracker_.reset();
    }
    // Because of the way IMA SDK works, it is necessary to recreate it when it
    // is necessary to reuse it in another asset.
    if (this.csAdManager_) {
      this.csAdManager_.release();
      this.csAdManager_ = null;
    }
    if (this.ssAdManager_) {
      this.ssAdManager_.stop();
    }
    if (this.mtAdManager_) {
      this.mtAdManager_.stop();
    }
    if (this.interstitialAdManager_) {
      this.interstitialAdManager_.stop();
    }

    if (this.currentAd_) {
      const clientRendering = this.currentAd_.isClientRendering();
      this.processAndDispatchEvent_(
          new shaka.util.FakeEvent(shaka.ads.Utils.AD_STOPPED));
      if (clientRendering) {
        this.processAndDispatchEvent_(new shaka.util.FakeEvent(
            shaka.ads.Utils.AD_CONTENT_ATTACH_REQUESTED));
      }
    }

    this.stats_ = new shaka.ads.AdsStats();
  }

  /**
   * @param {?google.ima.AdsRenderingSettings} adsRenderingSettings
   * @private
   */
  initClientSide_(adsRenderingSettings) {
    // Check that Client Side IMA SDK has been included
    // NOTE: (window['google'] && google.ima) check for any
    // IMA SDK, including SDK for Server Side ads.
    // The 3rd check insures we have the right SDK:
    // {google.ima.AdsLoader} is an object that's part of CS IMA SDK
    // but not SS SDK.
    if (!window['google'] || !google.ima || !google.ima.AdsLoader) {
      throw new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.ADS,
          shaka.util.Error.Code.CS_IMA_SDK_MISSING);
    }

    if (this.csAdManager_) {
      this.csAdManager_.release();
    }

    if (!this.clientSideAdContainer_) {
      throw new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.ADS,
          shaka.util.Error.Code.CS_AD_CONTAINER_MISSING);
    }

    const video = this.player_.getMediaElement();
    goog.asserts.assert(video, 'Video must not be null!');
    this.csAdManager_ = new shaka.ads.ClientSideAdManager(
        this.clientSideAdContainer_, video, this.locale_, adsRenderingSettings,
        (e) => this.processAndDispatchEvent_(e));

    goog.asserts.assert(this.config_, 'Config must not be null!');
    this.csAdManager_.configure(this.config_);
  }

  /**
   * @override
   * @export
   */
  requestClientSideAds(imaRequest, adsRenderingSettings) {
    if (!this.csAdManager_) {
      this.initClientSide_(adsRenderingSettings);
    }

    this.csAdManager_.requestAds(imaRequest);
  }

  /**
   * @override
   * @export
   */
  updateClientSideAdsRenderingSettings(adsRenderingSettings) {
    if (!this.csAdManager_) {
      this.initClientSide_(adsRenderingSettings);
    }

    this.csAdManager_.updateAdsRenderingSettings(adsRenderingSettings);
  }

  /**
   * @private
   */
  initServerSide_() {
    // Check that Client Side IMA SDK has been included
    // NOTE: (window['google'] && google.ima) check for any
    // IMA SDK, including SDK for Server Side ads.
    // The 3rd check insures we have the right SDK:
    // {google.ima.dai} is an object that's part of DAI IMA SDK
    // but not SS SDK.
    if (!window['google'] || !google.ima || !google.ima.dai) {
      throw new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.ADS,
          shaka.util.Error.Code.SS_IMA_SDK_MISSING);
    }

    if (this.ssAdManager_) {
      this.ssAdManager_.release();
    }

    if (!this.serverSideAdContainer_) {
      throw new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.ADS,
          shaka.util.Error.Code.SS_AD_CONTAINER_MISSING);
    }

    const video = this.player_.getMediaElement();
    goog.asserts.assert(video, 'Video must not be null!');
    this.ssAdManager_ = new shaka.ads.ServerSideAdManager(
        this.serverSideAdContainer_, video, this.locale_,
        (e) => this.processAndDispatchEvent_(e));

    goog.asserts.assert(this.config_, 'Config must not be null!');
    this.ssAdManager_.configure(this.config_);
  }

  /**
   * @param {!google.ima.dai.api.StreamRequest} imaRequest
   * @param {string=} backupUrl
   * @return {!Promise<string>}
   * @override
   * @export
   */
  requestServerSideStream(imaRequest, backupUrl = '') {
    if (!this.ssAdManager_) {
      this.initServerSide_();
    }

    if (!imaRequest.adTagParameters) {
      imaRequest.adTagParameters = {};
    }
    const adTagParams = imaRequest.adTagParameters;

    if (adTagParams['mpt'] || adTagParams['mpv']) {
      shaka.log.alwaysWarn('You have attempted to set "mpt" and/or "mpv" ' +
        'parameters of the ad tag. Please note that those parameters are ' +
        'used for Shaka adoption tracking and will be overridden.');
    }

    // Set player and version parameters for tracking
    imaRequest.adTagParameters['mpt'] = 'shaka-player';
    imaRequest.adTagParameters['mpv'] = shaka.Player.version;
    return this.ssAdManager_.streamRequest(imaRequest, backupUrl);
  }

  /**
   * @override
   * @export
   */
  replaceServerSideAdTagParameters(adTagParameters) {
    if (!this.ssAdManager_) {
      this.initServerSide_();
    }

    if (adTagParameters['mpt'] || adTagParameters['mpv']) {
      shaka.log.alwaysWarn('You have attempted to set "mpt" and/or "mpv" ' +
        'parameters of the ad tag. Please note that those parameters are ' +
        'used for Shaka adoption tracking and will be overridden.');
    }

    adTagParameters['mpt'] = 'Shaka Player';
    adTagParameters['mpv'] = shaka.Player.version;

    this.ssAdManager_.replaceAdTagParameters(adTagParameters);
  }

  /**
   * @private
   */
  initMediaTailor_() {
    if (this.mtAdManager_) {
      this.mtAdManager_.release();
    }

    const container = this.serverSideAdContainer_;

    if (!container) {
      shaka.log.warning('Init Media Tailor without a container causes ' +
          'overlays to not be displayed.');
    }

    const video = this.player_.getMediaElement();
    goog.asserts.assert(video, 'Video must not be null!');
    const networkingEngine = this.player_.getNetworkingEngine();
    goog.asserts.assert(networkingEngine, 'There should be a net engine.');
    this.mtAdManager_ = new shaka.ads.MediaTailorAdManager(
        container, networkingEngine, video,
        (e) => this.processAndDispatchEvent_(e),
        (start, end) => this.player_.addSkipRange(start, end));
    goog.asserts.assert(this.config_, 'Config must not be null!');
    this.mtAdManager_.configure(this.config_);
  }

  /**
   * @param {string} url
   * @param {Object} adsParams
   * @param {string=} backupUrl
   * @return {!Promise<string>}
   * @override
   * @export
   */
  requestMediaTailorStream(url, adsParams, backupUrl = '') {
    if (!this.mtAdManager_) {
      this.initMediaTailor_();
    }

    return this.mtAdManager_.streamRequest(url, adsParams, backupUrl);
  }

  /**
   * @param {string} url
   * @override
   * @export
   */
  addMediaTailorTrackingUrl(url) {
    if (!this.mtAdManager_) {
      this.initMediaTailor_();
    }

    this.mtAdManager_.addTrackingUrl(url);
  }

  /**
   * @private
   */
  initInterstitial_() {
    const container = this.clientSideAdContainer_;
    if (!container) {
      shaka.log.info('Initializing interstitials without ad container');
    }
    if (this.interstitialAdManager_) {
      this.interstitialAdManager_.release();
    }
    this.interstitialAdManager_ = new shaka.ads.InterstitialAdManager(
        container, this.player_,
        (e) => this.processAndDispatchEvent_(e),
        (adPlayer, interstitial) => {
          adPlayer.configure('ads.disableHLSInterstitial', true);
          adPlayer.configure('ads.disableDASHInterstitial', true);
          // SVTA signaling is measured by this player, both the one of the
          // interstitial and the one carried in its presentation, which is
          // read before the ad starts. Preloads capture the configuration of
          // the ad player, so it never measures it.
          adPlayer.configure('ads.disableSVTA', true);
        },
        (interstitial, session, sendBeacon, fetch) => {
          return this.getSvtaTracker_().create(
              interstitial, session, sendBeacon, fetch);
        },
        {
          accepts: (interstitial) => !interstitial.adCreativeSignaling,
          parse: (interstitial, regions, manifest) =>
            shaka.ads.AdManager.parsePresentationSignaling(
                interstitial, regions, manifest,
                !(this.config_ && this.config_.disableSVTA)),
        });

    goog.asserts.assert(this.config_, 'Config must not be null!');
    this.interstitialAdManager_.configure(this.config_);
  }

  /**
   * @override
   * @export
   */
  addCustomInterstitial(interstitial) {
    shaka.Deprecate.deprecateFeature(6, 'addCustomInterstitial',
        'Please use addCustomAdBreak instead.');
    if (!this.interstitialAdManager_) {
      this.initInterstitial_();
    }
    this.interstitialAdManager_.addInterstitials(
        [shaka.ads.PublicInterstitial.toInternal(interstitial)]);
  }

  /**
   * @override
   * @export
   */
  addCustomAdBreak(adBreak) {
    if (!this.interstitialAdManager_) {
      this.initInterstitial_();
    }
    this.interstitialAdManager_.addInterstitials(
        shaka.ads.PublicInterstitial.fromAdBreak(adBreak));
  }

  /**
   * @override
   * @export
   */
  addAdUrlInterstitial(url) {
    if (!this.interstitialAdManager_) {
      this.initInterstitial_();
    }
    return this.interstitialAdManager_.addAdUrlInterstitial(url);
  }

  /**
   * @override
   * @export
   */
  getInterstitialPlayer() {
    if (!this.interstitialAdManager_) {
      this.initInterstitial_();
    }
    return this.interstitialAdManager_.getPlayer();
  }

  /**
   * Reads the ads signaled in the presentation of an interstitial: the
   * SVTA2053 signaling carried in an EventStream of a DASH MPD, list MPDs
   * included (SVTA2053 sections 6.1 and 6.5), or in the Date Ranges of an HLS
   * asset playlist (section 6.3).  Without it, each Period of a multi-Period
   * DASH presentation, such as the Linked Periods of a list MPD, is an ad.
   *
   * @param {!shaka.ads.Interstitial} interstitial
   * @param {!Array<shaka.extern.TimelineRegionInfo>} regions
   * @param {?shaka.extern.Manifest} manifest
   * @param {boolean} readSvta
   * @return {!Array<!shaka.ads.InterstitialAdManager.PresentedAd>}
   */
  static parsePresentationSignaling(interstitial, regions, manifest,
      readSvta) {
    const slots = readSvta ?
        shaka.ads.AdManager.parseSvtaSignaling_(interstitial, regions) : [];
    if (slots.length) {
      return slots;
    }
    return shaka.ads.AdManager.getPeriodAds_(interstitial, manifest);
  }

  /**
   * Returns one ad per Period of a multi-Period DASH presentation.  The
   * Periods are not part of the manifest, but the append window of each
   * segment is the one of its Period.
   *
   * @param {!shaka.ads.Interstitial} interstitial
   * @param {?shaka.extern.Manifest} manifest
   * @return {!Array<!shaka.ads.InterstitialAdManager.PresentedAd>}
   * @private
   */
  static getPeriodAds_(interstitial, manifest) {
    if (!manifest || manifest.type != shaka.media.ManifestParser.DASH ||
        manifest.periodCount < 2) {
      return [];
    }
    let segmentIndex = null;
    for (const variant of manifest.variants) {
      for (const stream of [variant.video, variant.audio]) {
        if (!segmentIndex && stream && stream.segmentIndex) {
          segmentIndex = stream.segmentIndex;
        }
      }
    }
    /** @type {!Array<!shaka.ads.InterstitialAdManager.PresentedAd>} */
    const ads = [];
    if (!segmentIndex) {
      return ads;
    }
    segmentIndex.forEachTopLevelReference((reference) => {
      const last = ads[ads.length - 1];
      if (last && last.start == reference.appendWindowStart) {
        return;
      }
      const ad = /** @type {!shaka.ads.Interstitial} */ (
        Object.assign({}, interstitial));
      ads.push({
        interstitial: ad,
        start: reference.appendWindowStart,
        end: reference.appendWindowEnd,
      });
    });
    return ads.length > 1 ? ads : [];
  }

  /**
   * @param {!shaka.ads.Interstitial} interstitial
   * @param {!Array<shaka.extern.TimelineRegionInfo>} regions
   * @return {!Array<!shaka.ads.InterstitialAdManager.PresentedAd>}
   * @private
   */
  static parseSvtaSignaling_(interstitial, regions) {
    const Parser = shaka.ads.SvtaInterstitialParser;
    /** @type {!Array<shaka.ads.Interstitial>} */
    const slots = [];
    /** @type {!Array<!shaka.ads.SvtaInterstitialParser.StandalonePod>} */
    const pods = [];
    for (const region of regions) {
      let result = null;
      if (Parser.isValidRegion(region)) {
        result = Parser.parseRegion(region);
      } else if (region.values) {
        /** @type {shaka.extern.HLSMetadata} */
        const metadata = {
          type: region.schemeIdUri,
          startTime: region.startTime,
          endTime: region.endTime,
          values: region.values,
        };
        if (Parser.isValidMetadata(metadata)) {
          result = Parser.parseMetadata(metadata);
        }
      }
      if (result) {
        slots.push(...result.interstitials);
        pods.push(...result.pods);
      }
    }
    if (pods.length) {
      // The timeline of the presentation is not the one of the content, so
      // its pods are only linked to its own slots.
      const tracker = new shaka.ads.SvtaInterstitialTracker();
      tracker.linkPods(pods, slots);
      tracker.release();
    }
    return slots.map((slot) => {
      const ad = /** @type {!shaka.ads.Interstitial} */ (
        Object.assign({}, interstitial));
      Parser.decorateWithSlot(ad,
          /** @type {!shaka.extern.AdCreativeSignaling.Slot} */ (
            slot.adCreativeSignaling), slot.pod);
      ad.podOffset = slot.podOffset;
      ad.podSize = slot.podSize;
      ad.podPosition = slot.podPosition;
      return {interstitial: ad, start: slot.startTime, end: slot.endTime};
    });
  }

  /**
   * @return {!shaka.ads.SvtaInterstitialTracker}
   * @private
   */
  getSvtaTracker_() {
    if (!this.svtaTracker_) {
      this.svtaTracker_ = new shaka.ads.SvtaInterstitialTracker();
    }
    return this.svtaTracker_;
  }

  /**
   * @param {!shaka.ads.HlsInterstitialParser.Result|
   *         !shaka.ads.SvtaInterstitialParser.Result} result
   * @return {!Promise}
   * @private
   */
  async addInterstitialResult_(result) {
    // Linked before any await, so pods and slots are matched in the order
    // they are signaled.
    if (result.pods.length || result.interstitials.some(
        (interstitial) => interstitial.adCreativeSignaling)) {
      this.getSvtaTracker_().linkPods(result.pods, result.interstitials);
    }
    if (!result.interstitials.length && !result.deferred.length) {
      return;
    }
    if (!this.interstitialAdManager_) {
      this.initInterstitial_();
    }
    const manager = this.interstitialAdManager_;
    await Promise.all(result.deferred.map(
        (deferred) => manager.addDeferredInterstitial(deferred)));
    await manager.addInterstitials(result.interstitials);
  }

  /**
   * @return {!Array<!shaka.extern.AdCuePoint>}
   * @override
   * @export
   */
  getCuePoints() {
    let cuepoints = [];
    if (this.ssAdManager_) {
      cuepoints = cuepoints.concat(this.ssAdManager_.getCuePoints());
    }
    if (this.mtAdManager_) {
      cuepoints = cuepoints.concat(this.mtAdManager_.getCuePoints());
    }
    return cuepoints;
  }

  /**
   * @return {shaka.extern.AdsStats}
   * @override
   * @export
   */
  getStats() {
    return this.stats_.getBlob();
  }

  /**
   * @override
   * @export
   */
  onManifestUpdated(isLive) {
    if (this.mtAdManager_) {
      this.mtAdManager_.onManifestUpdated(isLive);
    }
  }

  /**
   * @override
   * @export
   */
  onHlsTimedMetadata(metadata, timestamp) {
    if (this.ssAdManager_) {
      this.ssAdManager_.onTimedMetadata('ID3', metadata['data'], timestamp);
    }
  }

  /**
   * @override
   * @export
   */
  onCueMetadataChange(value) {
    if (this.ssAdManager_) {
      this.ssAdManager_.onCueMetadataChange(value);
    }
  }

  /**
   * @override
   * @export
   */
  async onHLSMetadata(metadata) {
    if (!this.hlsParser_) {
      this.hlsParser_ = new shaka.ads.HlsInterstitialParser();
    }
    const result = this.hlsParser_.parse(metadata, this.player_.isLive(),
        /** @type {!shaka.net.NetworkingEngine} */ (
          this.player_.getNetworkingEngine()),
        /* insertion= */ !(this.config_ && this.config_.disableHLSInterstitial),
        /* measurement= */ !(this.config_ && this.config_.disableSVTA));
    if (result.playoutLimitUpdate || result.preloadHint) {
      if (!this.interstitialAdManager_) {
        this.initInterstitial_();
      }
      const update = result.playoutLimitUpdate;
      if (update) {
        this.interstitialAdManager_.updateInterstitial(
            update.id, update.playoutLimit);
      }
      const hint = result.preloadHint;
      if (hint) {
        this.interstitialAdManager_.addPreloadHint(
            hint.targetId, hint.startTime);
      }
    }
    await this.addInterstitialResult_(result);
  }


  /**
   * @override
   * @export
   */
  onDASHMetadata(region) {
    const schemeIdUri = region.schemeIdUri;
    if (schemeIdUri == 'urn:google:dai:2018') {
      if (this.ssAdManager_) {
        const type = region.schemeIdUri;
        const data = region.eventNode ?
            region.eventNode.attributes['messageData'] : null;
        const timestamp = region.startTime;
        this.ssAdManager_.onTimedMetadata(type, data, timestamp);
      }
    } else if (shaka.ads.DashInterstitialParser.isInterstitialRegion(region)) {
      if (this.config_ && this.config_.disableDASHInterstitial) {
        return;
      }
      if (!this.interstitialAdManager_) {
        this.initInterstitial_();
      }
      if (this.interstitialAdManager_) {
        const interstitial =
            shaka.ads.DashInterstitialParser.parseRegion(region);
        if (interstitial) {
          this.interstitialAdManager_.addInterstitials([interstitial]);
        }
      }
    } else if (!(this.config_ && this.config_.disableSVTA) &&
        shaka.ads.SvtaInterstitialParser.isValidRegion(region)) {
      this.addInterstitialResult_(shaka.ads.SvtaInterstitialParser.parseRegion(
          region, this.player_.getNetworkingEngine(),
          this.player_.getAssetUri() || ''));
    }
  }

  /**
   * @override
   * @export
   */
  getCurrentAd() {
    return this.currentAd_;
  }

  /**
   * @param {!shaka.util.FakeEvent} event
   * @private
   */
  processAndDispatchEvent_(event) {
    if (event && event.type) {
      switch (event.type) {
        case shaka.ads.Utils.ADS_LOADED: {
          const loadTime = (/** @type {!Object} */ (event))['loadTime'];
          this.stats_.addLoadTime(loadTime);
          break;
        }
        case shaka.ads.Utils.AD_STARTED: {
          this.stats_.incrementStarted();
          this.currentAd_ = (/** @type {!Object} */ (event))['ad'];
          if (this.currentAd_ && !this.currentAd_.isLinear()) {
            this.stats_.incrementOverlayAds();
          }
          break;
        }
        case shaka.ads.Utils.AD_STOPPED:
          this.currentAd_ = null;
          break;
        case shaka.ads.Utils.AD_COMPLETE:
          this.stats_.incrementPlayedCompletely();
          break;
        case shaka.ads.Utils.AD_SKIPPED:
          this.stats_.incrementSkipped();
          break;
        case shaka.ads.Utils.AD_ERROR:
          this.stats_.incrementErrors();
          break;
      }
    }
    this.dispatchEvent(event);
  }
};


/**
 * Set this is a default ad manager for the player.
 * Apps can also set their own ad manager, if they'd like.
 */
shaka.Player.setAdManagerFactory((player) => {
  return new shaka.ads.AdManager(player);
});

