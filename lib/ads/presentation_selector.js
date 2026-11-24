/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.PresentationSelector');

goog.require('shaka.ads.Utils');


/**
 * Chooses how an interstitial is presented from what the device can present.
 * It only reads the options it is given and the capabilities, so the choice
 * does not depend on the state of the player.
 */
shaka.ads.PresentationSelector = class {
  /**
   * The choice an interstitial offers: presented with the primary content if
   * it is non-linear, or in place of it if it is linear. A linear image or
   * HTML document offers nothing, since it has no media to replace the
   * primary content with.
   *
   * @param {shaka.extern.AdInterstitial} interstitial
   * @return {!shaka.ads.PresentationSelector.Choice}
   */
  static fromInterstitial(interstitial) {
    const Utils = shaka.ads.Utils;
    const Kind = shaka.ads.PresentationSelector.Kind;
    const isStatic = Utils.isStatic(interstitial);
    if (Utils.isLinear(interstitial)) {
      return {
        options: [],
        linearDefault: isStatic ? null : {
          interstitial,
          kind: Kind.LINEAR,
        },
      };
    }
    return {
      options: [{
        interstitial,
        kind: isStatic ? Kind.CONCURRENT_ASSET : Kind.CONCURRENT_MEDIA,
      }],
      linearDefault: null,
    };
  }

  /**
   * Selects the first option that can be presented, then the linear default,
   * or null when the interstitial is skipped.
   *
   * @param {!shaka.ads.PresentationSelector.Choice} choice
   * @param {shaka.ads.PresentationSelector.Capabilities} capabilities
   * @return {?shaka.ads.PresentationSelector.Option}
   */
  static select(choice, capabilities) {
    const PresentationSelector = shaka.ads.PresentationSelector;
    for (const option of choice.options) {
      if (PresentationSelector.canPresent(option, capabilities)) {
        return option;
      }
    }
    return choice.linearDefault;
  }

  /**
   * Whether the option can be presented with the given capabilities.
   *
   * @param {shaka.ads.PresentationSelector.Option} option
   * @param {shaka.ads.PresentationSelector.Capabilities} capabilities
   * @return {boolean}
   */
  static canPresent(option, capabilities) {
    const Kind = shaka.ads.PresentationSelector.Kind;
    switch (option.kind) {
      case Kind.CONCURRENT_ASSET:
        return capabilities.concurrentImage;
      case Kind.CONCURRENT_MEDIA:
        // The media of the interstitial is decoded besides the primary
        // content.
        return capabilities.concurrentVideo > 1;
      default:
        // A linear interstitial is decoded in place of the primary content.
        return true;
    }
  }
};


/**
 * How an option is presented.
 *
 * @enum {number}
 */
shaka.ads.PresentationSelector.Kind = {
  // In place of the primary content.
  LINEAR: 0,
  // An image or an HTML document drawn over the primary content.
  CONCURRENT_ASSET: 1,
  // Media played in a media element of its own, with the primary content.
  CONCURRENT_MEDIA: 2,
};


/**
 * @typedef {{
 *   concurrentVideo: number,
 *   concurrentImage: boolean,
 * }}
 *
 * @property {number} concurrentVideo
 *   The number of videos that can be decoded and composed at the same time,
 *   the primary content included.
 * @property {boolean} concurrentImage
 *   Whether an image or an HTML document can be composed over the video.
 */
shaka.ads.PresentationSelector.Capabilities;


/**
 * @typedef {{
 *   interstitial: shaka.extern.AdInterstitial,
 *   kind: shaka.ads.PresentationSelector.Kind,
 * }}
 *
 * @property {shaka.extern.AdInterstitial} interstitial
 *   The interstitial presented.
 * @property {shaka.ads.PresentationSelector.Kind} kind
 *   How it is presented.
 */
shaka.ads.PresentationSelector.Option;


/**
 * @typedef {{
 *   options: !Array<shaka.ads.PresentationSelector.Option>,
 *   linearDefault: ?shaka.ads.PresentationSelector.Option,
 * }}
 *
 * @property {!Array<shaka.ads.PresentationSelector.Option>} options
 *   The options presented with the primary content, in order of preference.
 * @property {?shaka.ads.PresentationSelector.Option} linearDefault
 *   The option presented in place of the primary content when no other
 *   option can be presented, if any.
 */
shaka.ads.PresentationSelector.Choice;
