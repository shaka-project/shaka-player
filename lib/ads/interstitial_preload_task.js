/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.InterstitialPreloadTask');

goog.require('shaka.ads.Utils');
goog.require('shaka.log');
goog.require('shaka.util.Error');
goog.require('shaka.util.IReleasable');
goog.requireType('shaka.Player');
goog.requireType('shaka.ads.InterstitialAdManager');
goog.requireType('shaka.media.PreloadManager');


/**
 * Preloads the media of an interstitial, so that it can be loaded without
 * waiting when it is played.
 *
 * @implements {shaka.util.IReleasable}
 */
shaka.ads.InterstitialPreloadTask = class {
  /**
   * @param {!shaka.Player} player
   * @param {!shaka.extern.AdInterstitial} interstitial
   * @param {?function(string, Map<string, Object>=)=} sendEvent
   * @param {?string=} uri The URI to request, when not the one of the
   *   interstitial.
   * @param {?function(!shaka.media.PreloadManager):
   *     !Array<!shaka.ads.InterstitialAdManager.PresentedAd>=} readSignaling
   *   Reads the ads signaled in the presentation, once its manifest is parsed.
   */
  constructor(player, interstitial, sendEvent = null, uri = null,
      readSignaling = null) {
    /** @private {!shaka.Player} */
    this.player_ = player;

    /**
     * The ads signaled in the presentation, or null if they could not be
     * read.
     * @private {!Promise.PromiseWithResolvers<
     *     ?Array<!shaka.ads.InterstitialAdManager.PresentedAd>>}
     */
    this.presentedAds_ = Promise.withResolvers();

    /** @private {?shaka.media.PreloadManager} */
    this.preloadManager_ = null;

    /** @private {?shaka.util.Error} */
    this.initialError_ = null;

    /** @private {boolean} */
    this.released_ = false;

    /** @private {?function(string, Map<string, Object>=)} */
    this.sendEvent_ = sendEvent;

    this.start_(interstitial, uri || interstitial.uri || '', readSignaling);
  }

  /**
   * @param {!shaka.extern.AdInterstitial} interstitial
   * @param {string} uri
   * @param {?function(!shaka.media.PreloadManager):
   *     !Array<!shaka.ads.InterstitialAdManager.PresentedAd>} readSignaling
   * @private
   */
  async start_(interstitial, uri, readSignaling) {
    /** @type {?Array<!shaka.ads.InterstitialAdManager.PresentedAd>} */
    let presented = null;
    try {
      if (this.sendEvent_) {
        this.sendEvent_(shaka.ads.Utils.AD_INTERSTITIAL_PRELOAD,
            (new Map()).set('interstitial', interstitial));
      }

      const preloadManager = await this.player_.preload(
          uri,
          /* startTime= */ null,
          interstitial.mimeType || undefined);

      if (this.released_) {
        // Preload finished after destroy: clean immediately
        if (preloadManager) {
          try {
            await preloadManager.destroy();
          } catch (err) {
            shaka.log.error('Error destroying preloadManager', err);
          }
        }
        return;
      }

      this.preloadManager_ = preloadManager;
      if (preloadManager && readSignaling) {
        try {
          // The segment indexes, which tell the Periods of a DASH
          // presentation, are only created by the end of the preload.  The
          // load of a preload waits for it anyway.
          await preloadManager.waitForFinish();
          if (this.released_) {
            return;
          }
          presented = readSignaling(preloadManager);
        } catch (e) {
          // A failed preload is reported when the interstitial is loaded.
          shaka.log.debug('Unable to read the interstitial presentation', e);
        }
      }
      if (preloadManager && this.sendEvent_) {
        // Like the assets of an HLS asset list, each ad of the presentation
        // is reported, described by its own signaling.
        const ads = presented ? presented.map((item) => item.interstitial) :
            [interstitial];
        for (const ad of ads) {
          this.sendEvent_(shaka.ads.Utils.AD_INTERSTITIAL_PRELOADED,
              (new Map()).set('interstitial', ad));
        }
      }
    } catch (e) {
      // Store only the initial error
      this.initialError_ =
          e instanceof shaka.util.Error ? e : null;
    } finally {
      this.presentedAds_.resolve(presented);
    }
  }

  /**
   * Resolves with the ads signaled in the presentation once it has been
   * parsed, or with null if they could not be read.
   *
   * @return {!Promise<?Array<!shaka.ads.InterstitialAdManager.PresentedAd>>}
   */
  getPresentedAds() {
    return this.presentedAds_.promise;
  }

  /**
   * Returns the PreloadManager if preload succeeded.
   *
   * @return {?shaka.media.PreloadManager}
   */
  getPreloadManager() {
    return this.preloadManager_;
  }

  /**
   * Returns the initial preload error, if any.
   *
   * @return {?shaka.util.Error}
   */
  getInitialError() {
    return this.initialError_;
  }

  /** @override */
  release() {
    this.released_ = true;
    this.presentedAds_.resolve(null);

    if (this.preloadManager_) {
      this.preloadManager_.destroy();
      this.preloadManager_ = null;
    }
  }
};
