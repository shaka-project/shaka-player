/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.InterstitialPreloadTask');

goog.require('shaka.ads.PublicInterstitial');
goog.require('shaka.ads.Utils');
goog.require('shaka.log');
goog.require('shaka.util.Error');
goog.require('shaka.util.EventManager');
goog.require('shaka.util.IReleasable');
goog.requireType('shaka.Player');
goog.requireType('shaka.ads.InterstitialAdManager');
goog.requireType('shaka.media.PreloadManager');


/**
 * Preloads what an interstitial presents, so that it is presented without
 * waiting: its media, or its image, and the image of its background.
 *
 * @implements {shaka.util.IReleasable}
 */
shaka.ads.InterstitialPreloadTask = class {
  /**
   * @param {function():!shaka.Player} getPlayer Gets the player that
   *   preloads the media, only called if the interstitial has media.
   * @param {!shaka.ads.Interstitial} interstitial
   * @param {?function(string, Map<string, Object>=)=} sendEvent
   * @param {?string=} uri The URI to request, when not the one of the
   *   interstitial.
   * @param {?function(!shaka.media.PreloadManager):
   *     !Array<!shaka.ads.InterstitialAdManager.PresentedAd>=} readSignaling
   *   Reads the ads signaled in the presentation, once its manifest is parsed.
   */
  constructor(getPlayer, interstitial, sendEvent = null, uri = null,
      readSignaling = null) {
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

    /**
     * Listens to the images being preloaded.
     * @private {!shaka.util.EventManager}
     */
    this.eventManager_ = new shaka.util.EventManager();

    /**
     * The elements the images of the layouts of the interstitial are
     * preloaded in, by URI, until each is taken to be presented or fails to
     * load.
     * @private {!Map<string, !HTMLImageElement>}
     */
    this.images_ = new Map();

    /**
     * The elements the images of CSS backgrounds are preloaded in, kept until
     * the task is released, which keeps the images in the memory cache of the
     * browser, shared by image elements and CSS.
     * @private {!Array<!HTMLImageElement>}
     */
    this.backgrounds_ = [];

    /**
     * Resolved with whether each image loaded, once it is known.
     * @private {!Array<!Promise.PromiseWithResolvers<boolean>>}
     */
    this.imageLoads_ = [];

    // The images of every layout are preloaded, so that the next layout can
    // be presented without waiting when one cannot.
    for (const layout of interstitial.layouts) {
      for (const asset of layout.assets) {
        const match = asset.background &&
            asset.background.match(/url\(('|")?([^'"()]+)('|")\)?/);
        if (match) {
          this.backgrounds_.push(this.preloadImage_(match[2]));
        } else if (asset.uri && asset.mimeType &&
            asset.mimeType.startsWith('image/')) {
          this.images_.getOrInsertComputed(asset.uri,
              (key) => this.preloadImage_(key));
        }
      }
    }
    const requestUri = uri || interstitial.uri;
    if (requestUri && !shaka.ads.Utils.isStatic(interstitial)) {
      this.start_(getPlayer(), interstitial, requestUri, readSignaling);
    } else {
      // Nothing is signaled without media.
      this.presentedAds_.resolve(null);
    }
  }

  /**
   * Preloads an image into an image element that is not in the document.
   *
   * @param {string} uri
   * @return {!HTMLImageElement}
   * @private
   */
  preloadImage_(uri) {
    const image = /** @type {!HTMLImageElement} */ (
      document.createElement('img'));
    const loaded = Promise.withResolvers();
    this.imageLoads_.push(loaded);
    this.eventManager_.listenOnce(image, 'load', () => {
      // Decoding ahead of time, where it is supported, also saves the time
      // to decode the image when it is drawn.
      if (image.decode) {
        image.decode().catch(() => {});
      }
      loaded.resolve(true);
    });
    this.eventManager_.listenOnce(image, 'error', () => {
      // An image that failed to load is requested again when presented.
      if (this.images_.get(uri) == image) {
        this.images_.delete(uri);
      }
      loaded.resolve(false);
    });
    image.src = uri;
    return image;
  }

  /**
   * @param {!shaka.Player} player
   * @param {!shaka.ads.Interstitial} interstitial
   * @param {string} uri
   * @param {?function(!shaka.media.PreloadManager):
   *     !Array<!shaka.ads.InterstitialAdManager.PresentedAd>} readSignaling
   * @private
   */
  async start_(player, interstitial, uri, readSignaling) {
    /** @type {?Array<!shaka.ads.InterstitialAdManager.PresentedAd>} */
    let presented = null;
    try {
      if (this.sendEvent_) {
        this.sendEvent_(shaka.ads.Utils.AD_INTERSTITIAL_PRELOAD,
            shaka.ads.PublicInterstitial.describe((new Map()), interstitial));
      }

      const preloadManager = await player.preload(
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
              shaka.ads.PublicInterstitial.describe((new Map()), ad));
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

  /**
   * Whether the first requests of what the interstitial presents succeed:
   * its images load, and the manifest of its media loads. Media played from
   * its URL, such as an MP4 file, has nothing to preload, so only its load
   * tells whether it can be played.
   *
   * @return {!Promise<boolean>}
   */
  isLoadable() {
    const media = this.presentedAds_.promise
        .then(() => this.initialError_ ? Promise.reject(this.initialError_) :
            this.preloadManager_?.waitForManifest())
        .then(() => true, () => false);
    return Promise.all([media].concat(
        this.imageLoads_.map((load) => load.promise)))
        .then((results) => results.every((ok) => ok));
  }

  /**
   * Takes the element an image of the interstitial is preloaded in, to be
   * presented. Once taken, the element belongs to the caller.
   *
   * @param {string} uri
   * @return {?HTMLImageElement} Null if the image is not preloaded, if it
   *   failed to load, or if its element was already taken.
   */
  takeImage(uri) {
    const image = this.images_.get(uri) || null;
    this.images_.delete(uri);
    return image;
  }

  /** @override */
  release() {
    this.released_ = true;
    this.presentedAds_.resolve(null);
    this.eventManager_.release();
    for (const load of this.imageLoads_) {
      load.resolve(false);
    }
    // Stops the requests of the images that are still loading.
    for (const image of this.images_.values()) {
      image.removeAttribute('src');
    }
    this.images_.clear();
    for (const image of this.backgrounds_) {
      image.removeAttribute('src');
    }
    this.backgrounds_ = [];

    if (this.preloadManager_) {
      this.preloadManager_.destroy();
      this.preloadManager_ = null;
    }
  }
};
