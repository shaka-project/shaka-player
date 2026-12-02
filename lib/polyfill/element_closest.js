/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

goog.provide('shaka.polyfill.ElementClosest');

goog.require('shaka.log');
goog.require('shaka.polyfill');


/**
 * @summary A polyfill for Element.closest() and Element.matches() on old
 * browsers, such as webOS 3 TVs (Chromium 38) and Safari before 9.
 * @export
 */
shaka.polyfill.ElementClosest = class {
  /**
   * Install the polyfill if needed.
   * @export
   */
  static install() {
    // eslint-disable-next-line no-restricted-syntax
    const proto = Element.prototype;
    if (!proto.matches && proto.webkitMatchesSelector) {
      shaka.log.debug('ElementClosest.install: matches');
      proto.matches = proto.webkitMatchesSelector;
    }
    if (!proto.closest && proto.matches) {
      shaka.log.debug('ElementClosest.install: closest');
      proto.closest = shaka.polyfill.ElementClosest.closest_;
    }
  }

  /**
   * @param {string} selectors
   * @return {Element}
   * @this {!Element}
   * @private
   */
  static closest_(selectors) {
    /** @type {Element} */
    let element = this;
    while (element) {
      if (element.matches(selectors)) {
        return element;
      }
      element = element.parentElement;
    }
    return null;
  }
};


shaka.polyfill.register(shaka.polyfill.ElementClosest.install);
