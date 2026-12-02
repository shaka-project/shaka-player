/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ui.Utils');

goog.require('goog.asserts');
goog.require('shaka.ui.Enums');
goog.require('shaka.ui.Icon');
goog.require('shaka.util.Dom');
goog.require('shaka.util.Mp4Parser');
goog.requireType('shaka.util.EventManager');


shaka.ui.Utils = class {
  /**
   * @param {!HTMLElement} element
   * @param {string} className
   * @return {!HTMLElement}
   * @private
   */
  static getFirstDescendantWithClassName_(element, className) {
    // TODO: This can be replaced by shaka.util.Dom.getElementByClassName

    const descendant = shaka.ui.Utils.getDescendantIfExists(element, className);
    goog.asserts.assert(descendant != null, 'Should not be null!');

    return descendant;
  }


  /**
   * @param {!HTMLElement} element
   * @param {string} className
   * @return {?HTMLElement}
   */
  static getDescendantIfExists(element, className) {
    const childrenWithClassName = element.getElementsByClassName(className);
    if (childrenWithClassName.length) {
      return /** @type {!HTMLElement} */ (childrenWithClassName[0]);
    }

    return null;
  }


  /**
   * Focuses the button containing the selected item, or the back button
   * when no item is selected.
   *
   * @param {HTMLElement} menu
   */
  static focusOnTheChosenItem(menu) {
    if (!menu) {
      return;
    }
    // Skip the items of hidden nested submenus, e.g. those inside a
    // shaka.ui.MenuGroup.
    const isShownInMenu = (element) => {
      for (let e = element; e && e != menu; e = e.parentElement) {
        if (e.classList.contains('shaka-hidden')) {
          return false;
        }
      }
      return true;
    };
    const chosenItem = Array.from(
        menu.getElementsByClassName('shaka-chosen-item')).find(isShownInMenu);
    // The selected class may be on the button itself or on its label.
    const button = chosenItem ? chosenItem.closest('button') :
        menu.querySelector('.shaka-back-to-overflow-button');
    if (button) {
      /** @type {!HTMLElement} */ (button).focus();
    }
  }


  /**
   * Gives the buttons placed directly in a menu the role of a menu item, so
   * that the menu only contains menu items.  Toggle buttons become menu item
   * checkboxes, which report their state with aria-checked instead of
   * aria-pressed.  Buttons that already have a role keep it.
   *
   * @param {!HTMLElement} menu
   */
  static setMenuItemRoles(menu) {
    for (const node of Array.from(menu.childNodes)) {
      if (node.nodeName != 'BUTTON') {
        continue;
      }
      const child = /** @type {!HTMLElement} */ (node);
      if (child.hasAttribute('role')) {
        continue;
      }
      if (child.hasAttribute('aria-pressed') &&
          !child.hasAttribute('aria-haspopup')) {
        child.setAttribute('role', 'menuitemcheckbox');
        child.setAttribute('aria-checked', child.getAttribute('aria-pressed'));
      } else {
        child.setAttribute('role', 'menuitem');
      }
      // aria-pressed is only allowed on buttons.  A menu item that opens a
      // submenu shows its state in its label instead.
      child.removeAttribute('aria-pressed');
    }
  }


  /**
   * Sets the state of a toggle button, which may be a menu item checkbox.
   * See setMenuItemRoles().
   *
   * @param {!HTMLElement} button
   * @param {boolean} pressed
   */
  static setPressed(button, pressed) {
    switch (button.getAttribute('role')) {
      case 'menuitemcheckbox':
        button.setAttribute('aria-checked', pressed.toString());
        break;
      case 'menuitem':
        break;
      default:
        button.setAttribute('aria-pressed', pressed.toString());
        break;
    }
  }


  /**
   * Clears out a submenu, preserving its "back to overflow menu" button so
   * the submenu can be rebuilt from scratch.
   *
   * @param {!HTMLElement} menu
   */
  static clearMenuKeepingBackButton(menu) {
    // 1. Save the back to menu button.
    const backButton = shaka.ui.Utils.getFirstDescendantWithClassName_(
        menu, 'shaka-back-to-overflow-button');

    // 2. Remove everything.
    shaka.util.Dom.removeAllChildren(menu);

    // 3. Add the back-to-menu button back.
    menu.appendChild(backButton);
  }


  /**
   * @return {!SVGElement}
   */
  static checkmarkIcon() {
    const icon = new shaka.ui.Icon(null,
        shaka.ui.Enums.MaterialDesignSVGIcons['CHECKMARK']);
    const iconElement = icon.getSvgElement();
    iconElement.classList.add('shaka-chosen-item');

    return iconElement;
  }


  /**
   * Whether the browser is in forced colors mode (e.g. Windows high contrast).
   *
   * In that mode the browser drops the background gradients that range
   * elements use to paint their progress, so their containers opt out of
   * forced colors in CSS and must be painted with system colors instead of
   * the configured ones.
   *
   * @return {boolean}
   */
  static isForcedColorsActive() {
    return !!window.matchMedia &&
        window.matchMedia('(forced-colors: active)').matches;
  }


  /**
   * Calls the callback when the browser enters or leaves forced colors mode.
   *
   * @param {!shaka.util.EventManager} eventManager
   * @param {function()} callback
   */
  static onForcedColorsChange(eventManager, callback) {
    if (!window.matchMedia) {
      return;
    }
    const mediaQuery = window.matchMedia('(forced-colors: active)');
    // Old browsers (e.g. Safari < 14) only support the deprecated
    // addListener(), and they don't have a forced colors mode anyway.
    if (!mediaQuery.addEventListener) {
      return;
    }
    eventManager.listen(mediaQuery, 'change', callback);
  }


  /**
   * Depending on the value of display, sets/removes the css class of element to
   * either display it or hide it.
   *
   * @param {Element} element
   * @param {boolean} display
   */
  static setDisplay(element, display) {
    if (!element) {
      return;
    }

    if (display) {
      // Removing a non-existent class doesn't throw, so, even if
      // the element is not hidden, this should be fine.
      element.classList.remove('shaka-hidden');
    } else {
      element.classList.add('shaka-hidden');
    }
  }

  /**
   * @param {!shaka.util.EventManager} eventManager
   * @param {!Element} element
   * @param {function()} onHoverOrFocus
   * @param {function()} onLeaveOrBlur
   */
  static addHoverAndFocusListeners(
      eventManager, element, onHoverOrFocus, onLeaveOrBlur) {
    // A finger does not hover: it enters when it touches and leaves when it
    // is lifted.
    eventManager.listen(element, 'pointerenter', (e) => {
      if (/** @type {!PointerEvent} */ (e).pointerType != 'touch') {
        onHoverOrFocus();
      }
    });
    eventManager.listen(element, 'pointerleave', (e) => {
      if (/** @type {!PointerEvent} */ (e).pointerType != 'touch') {
        onLeaveOrBlur();
      }
    });
    eventManager.listen(element, 'focus', onHoverOrFocus);
    eventManager.listen(element, 'blur', onLeaveOrBlur);
  }


  /**
   * Builds a time string, e.g., 01:04:23, from |displayTime|.
   *
   * @param {number} displayTime (in seconds)
   * @param {boolean} showHour
   * @return {string}
   */
  static buildTimeString(displayTime, showHour) {
    const d = Math.floor(displayTime / 86400);
    const h = Math.floor((displayTime % 86400) / 3600);
    const m = Math.floor((displayTime / 60) % 60);
    let s = Math.floor(displayTime % 60);
    if (s < 10) {
      s = '0' + s;
    }
    let text = m + ':' + s;
    if (showHour) {
      if (m < 10) {
        text = '0' + text;
      }
      text = h + ':' + text;
      if (d > 0) {
        if (h < 10) {
          text = '0' + text;
        }
        text = d + ':' + text;
      }
    }
    return text;
  }


  /**
   * Builds a spoken form of a duration, e.g. "20 minutes, 34 seconds", for
   * assistive technologies.  The browser does all the localization, so this
   * returns null when Intl.DurationFormat is not available.
   *
   * @param {number} seconds
   * @param {!Array<string>} locales
   * @return {?string}
   */
  static buildAccessibleTimeString(seconds, locales) {
    if (!window.Intl || !('DurationFormat' in Intl)) {
      return null;
    }
    // Intl.DurationFormat only takes whole numbers and does not carry
    // seconds over into larger units, so break the duration down here.
    const total = Math.max(0, Math.floor(seconds));
    try {
      const key = locales.join(',');
      const formatters =
          shaka.ui.Utils.durationFormatters_.getOrInsertComputed(key, () => {
            return {
              // Units that are zero are left out of the long style, which
              // would leave nothing at all for a zero duration.  Use a
              // second formatter that always shows the seconds for that
              // case only, since it would also print "0 seconds" on whole
              // minutes and hours.
              any: new Intl.DurationFormat(locales, {style: 'long'}),
              zero: new Intl.DurationFormat(locales,
                  {style: 'long', secondsDisplay: 'always'}),
            };
          });
      if (!total) {
        return formatters.zero.format({seconds: 0});
      }
      return formatters.any.format({
        days: Math.floor(total / 86400),
        hours: Math.floor((total % 86400) / 3600),
        minutes: Math.floor((total % 3600) / 60),
        seconds: total % 60,
      });
    } catch (e) {
      // e.g. a malformed locale tag.
      return null;
    }
  }


  /**
   * Builds a localized percentage, e.g. "33%", from a fraction between 0
   * and 1, or null if the browser can not format it.
   *
   * @param {number} fraction
   * @param {!Array<string>} locales
   * @return {?string}
   */
  static buildPercentString(fraction, locales) {
    if (!window.Intl || !Intl.NumberFormat) {
      return null;
    }
    try {
      const key = locales.join(',');
      const formatter =
          shaka.ui.Utils.percentFormatters_.getOrInsertComputed(key, () => {
            return new Intl.NumberFormat(locales,
                {style: 'percent', maximumFractionDigits: 0});
          });
      return formatter.format(fraction);
    } catch (e) {
      // e.g. a malformed locale tag.
      return null;
    }
  }


  /**
   * Marks a menu item as selected or unselected by toggling the ARIA state
   * and the visual indicator class atomically.
   * @param {!HTMLElement} button
   * @param {!HTMLElement} chosenItemElement
   * @param {boolean=} chosen
   */
  static setChosenItem(button, chosenItemElement, chosen = true) {
    button.setAttribute('aria-checked', chosen ? 'true' : 'false');
    chosenItemElement.classList.toggle('shaka-chosen-item', chosen);
  }


  /**
   * @param {!shaka.extern.Thumbnail} thumbnail
   * @param {!shaka.extern.Response} response
   * @return {string}
   */
  static getUriFromThumbnailResponse(thumbnail, response) {
    let uri = '';
    if (thumbnail.codecs == 'mjpg') {
      const parser = new shaka.util.Mp4Parser()
          .box('mdat', shaka.util.Mp4Parser.allData((data) => {
            const blob = new Blob([data], {type: 'image/jpeg'});
            uri = URL.createObjectURL(blob);
            // Free up the rest of the segment and just clone the mdat.
          }, /* clone= */ true));
      parser.parse(response.data, /* partialOkay= */ false);
    } else {
      const mimeType = thumbnail.mimeType || 'image/jpeg';
      const blob = new Blob([response.data], {type: mimeType});
      uri = URL.createObjectURL(blob);
    }
    return uri;
  }
};


/**
 * The Intl.DurationFormat instances used by buildAccessibleTimeString, by
 * locale list.  Building one is expensive, and the seek bar asks for a new
 * string on every time update.
 *
 * @private {!Map<string, {any: !Intl.DurationFormat,
 *                         zero: !Intl.DurationFormat}>}
 */
shaka.ui.Utils.durationFormatters_ = new Map();


/**
 * The Intl.NumberFormat instances used by buildPercentString, by locale list.
 *
 * @private {!Map<string, !Intl.NumberFormat>}
 */
shaka.ui.Utils.percentFormatters_ = new Map();
