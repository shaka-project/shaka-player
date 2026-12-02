/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.ImagePreloadTask');

goog.require('shaka.util.EventManager');
goog.require('shaka.util.IReleasable');


/**
 * Preloads an image of an interstitial into an image element that is not in
 * the document, so that it is drawn without waiting when it is presented.
 *
 * The element can be taken to be presented, so the image is not requested
 * again. When the image is used in another way, such as the background of an
 * element, the task is kept until it is presented, which keeps the image in
 * the memory cache of the browser, shared by image elements and CSS.
 *
 * @implements {shaka.util.IReleasable}
 */
shaka.ads.ImagePreloadTask = class {
  /**
   * @param {string} uri
   */
  constructor(uri) {
    /** @private {string} */
    this.uri_ = uri;

    /** @private {?HTMLImageElement} */
    this.image_ = /** @type {!HTMLImageElement} */ (
      document.createElement('img'));

    /** @private {!shaka.util.EventManager} */
    this.eventManager_ = new shaka.util.EventManager();

    /** @private {boolean} */
    this.failed_ = false;

    /**
     * Resolved with whether the image loaded, once it is known.
     * @private {!Promise.PromiseWithResolvers<boolean>}
     */
    this.loaded_ = Promise.withResolvers();

    const image = this.image_;
    this.eventManager_.listenOnce(image, 'load', () => {
      this.eventManager_.removeAll();
      // Decoding ahead of time, where it is supported, also saves the time
      // to decode the image when it is drawn. An image that loads but cannot
      // be decoded ahead of time is still drawn.
      if (image.decode) {
        image.decode().then(() => this.loaded_.resolve(true),
            () => this.loaded_.resolve(true));
      } else {
        this.loaded_.resolve(true);
      }
    });
    this.eventManager_.listenOnce(image, 'error', () => {
      this.eventManager_.removeAll();
      this.failed_ = true;
      this.loaded_.resolve(false);
    });
    image.src = uri;
  }

  /**
   * @return {string} The URI of the image.
   */
  getUri() {
    return this.uri_;
  }

  /**
   * Resolves with whether the image loaded, once it is known.
   *
   * @return {!Promise<boolean>}
   */
  isLoaded() {
    return this.loaded_.promise;
  }

  /**
   * Whether the image failed to load.
   *
   * @return {boolean}
   */
  hasFailed() {
    return this.failed_;
  }

  /**
   * Takes the image element, whether its image has loaded yet or not, to be
   * presented. Once taken, the element belongs to the caller, and the task no
   * longer has it.
   *
   * @return {?HTMLImageElement} Null if the element was already taken or the
   *   task was released.
   */
  takeElement() {
    const image = this.image_;
    this.image_ = null;
    return image;
  }

  /** @override */
  release() {
    this.eventManager_.release();
    if (this.image_) {
      // Stops the request, if it is still in progress.
      this.image_.removeAttribute('src');
      this.image_ = null;
    }
    this.loaded_.resolve(false);
  }
};
