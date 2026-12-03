/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.InterstitialStaticAd');

goog.require('shaka.ads.AbstractAd');
goog.require('shaka.ads.Utils');

/**
 * @export
 */
shaka.ads.InterstitialStaticAd = class extends shaka.ads.AbstractAd {
  /**
   * @param {!Object} interstitial The shaka.ads.Interstitial that describes
   *   the ad. The constructor is part of the generated externs, which cannot
   *   name the internal type.
   * @param {number} sequenceLength
   * @param {number} adPosition
   */
  constructor(interstitial, sequenceLength, adPosition) {
    super();

    /** @private {shaka.ads.Interstitial} */
    this.interstitial_ = /** @type {shaka.ads.Interstitial} */ (interstitial);

    /** @private {number} */
    this.sequenceLength_ = sequenceLength;

    /** @private {number} */
    this.adPosition_ = adPosition;

    /** @private {boolean} */
    this.isLinear_ = shaka.ads.Utils.isLinear(this.interstitial_);
  }

  /**
   * @override
   */
  hasCustomClick() {
    return this.interstitial_.clickThroughUrl != null;
  }

  /**
   * @override
   */
  isLinear() {
    return this.isLinear_;
  }


  /**
   * @override
   */
  getSequenceLength() {
    return this.sequenceLength_;
  }

  /**
   * @override
   */
  getPositionInSequence() {
    return this.adPosition_;
  }

  /**
   * @override
   */
  getAdId() {
    return this.interstitial_.id || '';
  }

  /**
   * @override
   */
  getMediaUrl() {
    return this.interstitial_.uri;
  }

  /**
   * @override
   */
  getTimeOffset() {
    if (this.interstitial_.pre) {
      return 0;
    } else if (this.interstitial_.post) {
      return -1;
    }
    return this.interstitial_.startTime;
  }
};
