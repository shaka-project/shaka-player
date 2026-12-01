/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

goog.provide('shaka.polyfill.PointerEvents');

goog.require('shaka.log');
goog.require('shaka.polyfill');


/**
 * @summary A polyfill for Pointer Events on platforms that only have mouse
 * events, such as old TVs with a pointer remote (webOS 3 and 4), Tizen 3 and
 * Safari before 13.
 *
 * It translates the mouse events into pointer events, which are dispatched
 * before them, and implements pointer capture.  Touch is not emulated: on the
 * touch screens without Pointer Events (iOS before 13), the mouse events that
 * follow a tap are reported as a touch pointer.
 *
 * To keep it small, it leaves out what a mouse cannot report or the UI does
 * not use: the tilt, twist and tangential pressure fields, and the
 * gotpointercapture event.  The errors of the pointer capture methods are
 * Errors with the name of the DOMException that browsers throw.
 *
 * @export
 */
shaka.polyfill.PointerEvents = class {
  /**
   * Install the polyfill if needed.
   * @export
   */
  static install() {
    if (window.PointerEvent || !window.MouseEvent) {
      return;
    }
    shaka.log.debug('PointerEvents.install');
    shaka.polyfill.PointerEvents.installPolyfill();
  }

  /**
   * Installs the polyfill even if the browser has Pointer Events.  Visible for
   * testing.
   */
  static installPolyfill() {
    const PointerEvents = shaka.polyfill.PointerEvents;
    if (PointerEvents.listeners_.length) {
      return;
    }

    /* eslint-disable no-restricted-syntax */
    const proto = /** @type {!Object} */ (Element.prototype);
    PointerEvents.originals_ = {
      'PointerEvent': window['PointerEvent'],
      'setPointerCapture': proto['setPointerCapture'],
      'releasePointerCapture': proto['releasePointerCapture'],
      'hasPointerCapture': proto['hasPointerCapture'],
    };

    // A class cannot extend MouseEvent once it is transpiled to ES5, so the
    // constructor returns a real mouse event that inherits from this
    // prototype instead.
    /**
     * @param {string} type
     * @param {PointerEventInit=} init
     * @return {!MouseEvent}
     */
    const PointerEvent = function(type, init) {
      return PointerEvents.createEvent_(type, init || {});
    };
    PointerEvent.prototype = Object.create(MouseEvent.prototype);
    PointerEvent.prototype.constructor = PointerEvent;
    PointerEvents.prototype_ = PointerEvent.prototype;
    window['PointerEvent'] = PointerEvent;

    /**
     * @param {number} pointerId
     * @this {!Element}
     */
    proto['setPointerCapture'] = function(pointerId) {
      PointerEvents.checkPointerId_(pointerId);
      if (!document.contains(this)) {
        throw PointerEvents.createError_('InvalidStateError');
      }
      // Only a pressed pointer can be captured.
      if (PointerEvents.buttons_) {
        PointerEvents.pendingCapture_ = this;
      }
    };
    /**
     * @param {number} pointerId
     * @this {!Element}
     */
    proto['releasePointerCapture'] = function(pointerId) {
      PointerEvents.checkPointerId_(pointerId);
      if (PointerEvents.pendingCapture_ == this) {
        PointerEvents.pendingCapture_ = null;
      }
    };
    /**
     * @param {number} pointerId
     * @return {boolean}
     * @this {!Element}
     */
    proto['hasPointerCapture'] = function(pointerId) {
      return pointerId == PointerEvents.getPointerId_() &&
          PointerEvents.pendingCapture_ == this;
    };
    /* eslint-enable no-restricted-syntax */

    // The capture phase of the window sees the mouse events before any
    // element, so the pointer events are dispatched first, as browsers do.
    PointerEvents.listen_('mousedown', PointerEvents.onMouseDown_);
    PointerEvents.listen_('mousemove', PointerEvents.onMouseMove_);
    PointerEvents.listen_('mouseup', PointerEvents.onMouseUp_);
    for (const type of ['mouseover', 'mouseout', 'mouseenter', 'mouseleave']) {
      PointerEvents.listen_(type, PointerEvents.onMouseBoundary_);
    }
    // Remember the touches, to tell apart the mouse events that follow them.
    for (const type of ['touchstart', 'touchend']) {
      PointerEvents.listen_(type, () => {
        PointerEvents.lastTouchTime_ = Date.now();
      }, /* passive= */ true);
    }
  }

  /**
   * Removes the polyfill and restores what it replaced.  Visible for testing.
   */
  static uninstall() {
    const PointerEvents = shaka.polyfill.PointerEvents;
    for (const {type, listener} of PointerEvents.listeners_) {
      window.removeEventListener(type, listener, /* useCapture= */ true);
    }
    PointerEvents.listeners_ = [];

    const originals = PointerEvents.originals_;
    if (originals) {
      // eslint-disable-next-line no-restricted-syntax
      const proto = /** @type {!Object} */ (Element.prototype);
      for (const name of Object.keys(originals)) {
        const target = name == 'PointerEvent' ? window : proto;
        if (originals[name] === undefined) {
          delete target[name];
        } else {
          target[name] = originals[name];
        }
      }
    }
    PointerEvents.originals_ = null;
    PointerEvents.prototype_ = null;
    PointerEvents.buttons_ = 0;
    PointerEvents.isTouch_ = false;
    PointerEvents.capture_ = null;
    PointerEvents.pendingCapture_ = null;
    PointerEvents.suppressMouse_ = false;
    PointerEvents.lastTouchTime_ = -Infinity;
  }

  /**
   * @param {string} type
   * @param {function(!Event)} listener
   * @param {boolean=} passive
   * @private
   */
  static listen_(type, listener, passive = false) {
    // Browsers that do not know the options take them as useCapture = true.
    const options = passive ? {capture: true, passive: true} : true;
    window.addEventListener(type, listener, options);
    shaka.polyfill.PointerEvents.listeners_.push({type, listener});
  }

  /**
   * @param {string} type
   * @param {!PointerEventInit} init
   * @return {!MouseEvent}
   * @private
   */
  static createEvent_(type, init) {
    // The mouse event takes the fields that it knows, with their defaults.
    // All the browsers that need the polyfill can construct it (Chrome 26+,
    // Safari 7+).
    const event = new MouseEvent(type, init);

    // Only what the mouse can report: no tilt, twist or tangential pressure.
    const properties = {
      'pointerId': init.pointerId || 0,
      'width': init.width || 1,
      'height': init.height || 1,
      'pressure': init.pressure || 0,
      'pointerType': init.pointerType || '',
      'isPrimary': !!init.isPrimary,
      // A mouse event turns the -1 of a move with no button into 0.
      'button': init.button || 0,
      // Chrome before 43 and Safari before 11.1 lack buttons.
      'buttons': init.buttons || 0,
    };
    const object = /** @type {!Object} */ (event);
    for (const name of Object.keys(properties)) {
      if (object[name] !== properties[name]) {
        try {
          Object.defineProperty(object, name, {
            value: properties[name],
            enumerable: true,
          });
        } catch (error) {
          // The property cannot be changed on this browser.
        }
      }
    }
    if (Object.setPrototypeOf && shaka.polyfill.PointerEvents.prototype_) {
      Object.setPrototypeOf(event, shaka.polyfill.PointerEvents.prototype_);
    }
    return event;
  }

  /**
   * @param {string} name
   * @return {!Error}
   * @private
   */
  static createError_(name) {
    // The name is what tells the errors apart, as with a DOMException.
    const error = new Error(name);
    error.name = name;
    return error;
  }

  /**
   * @param {number} pointerId
   * @private
   */
  static checkPointerId_(pointerId) {
    if (pointerId != shaka.polyfill.PointerEvents.getPointerId_()) {
      throw shaka.polyfill.PointerEvents.createError_('NotFoundError');
    }
  }

  /**
   * @return {number}
   * @private
   */
  static getPointerId_() {
    const PointerEvents = shaka.polyfill.PointerEvents;
    return PointerEvents.isTouch_ ?
        PointerEvents.TOUCH_POINTER_ID_ : PointerEvents.MOUSE_POINTER_ID_;
  }

  /**
   * Tells the kind of pointer of a mouse event while no button is pressed.
   * The type stays the same until all the buttons are released.
   *
   * @private
   */
  static updatePointerType_() {
    const PointerEvents = shaka.polyfill.PointerEvents;
    if (!PointerEvents.buttons_) {
      PointerEvents.isTouch_ = Date.now() - PointerEvents.lastTouchTime_ <
          PointerEvents.TOUCH_MOUSE_EVENTS_TIME_;
    }
  }

  /**
   * @param {number} button
   * @return {number} The bit of the button in MouseEvent.buttons.
   * @private
   */
  static getButtonBit_(button) {
    // The middle and the right buttons swap places in the bit field.
    if (button == 1) {
      return 4;
    }
    if (button == 2) {
      return 2;
    }
    return 1 << button;
  }

  /**
   * @param {!Event} e
   * @private
   */
  static onMouseDown_(e) {
    const PointerEvents = shaka.polyfill.PointerEvents;
    const event = /** @type {!MouseEvent} */ (e);
    PointerEvents.updatePointerType_();
    const bit = PointerEvents.getButtonBit_(event.button);
    // The browser knows best which buttons are pressed, if it says so: a
    // button released outside of the page is not tracked here.
    const otherButtons = (event.buttons || PointerEvents.buttons_) & ~bit;
    PointerEvents.buttons_ = otherButtons | bit;
    if (otherButtons) {
      // Pressing another button moves the pointer that is already down.
      PointerEvents.dispatch_('pointermove', event, event.button);
    } else {
      PointerEvents.suppressMouse_ =
          !PointerEvents.dispatch_('pointerdown', event, event.button);
    }
    PointerEvents.suppressMouseEvent_(event);
  }

  /**
   * @param {!Event} e
   * @private
   */
  static onMouseMove_(e) {
    const PointerEvents = shaka.polyfill.PointerEvents;
    const event = /** @type {!MouseEvent} */ (e);
    PointerEvents.updatePointerType_();
    PointerEvents.dispatch_('pointermove', event, /* button= */ -1);
    PointerEvents.suppressMouseEvent_(event);
  }

  /**
   * @param {!Event} e
   * @private
   */
  static onMouseUp_(e) {
    const PointerEvents = shaka.polyfill.PointerEvents;
    const event = /** @type {!MouseEvent} */ (e);
    if (!PointerEvents.buttons_) {
      // The button was pressed outside of the page.
      return;
    }
    const bit = PointerEvents.getButtonBit_(event.button);
    // As in onMouseDown_.  A missed release is corrected by the next press.
    PointerEvents.buttons_ =
        (event.buttons || PointerEvents.buttons_) & ~bit;
    if (PointerEvents.buttons_) {
      PointerEvents.dispatch_('pointermove', event, event.button);
      PointerEvents.suppressMouseEvent_(event);
      return;
    }
    PointerEvents.dispatch_('pointerup', event, event.button);
    PointerEvents.suppressMouseEvent_(event);
    PointerEvents.suppressMouse_ = false;
    // Releasing the pointer releases its capture.
    PointerEvents.pendingCapture_ = null;
    PointerEvents.processPendingCapture_();
  }

  /**
   * @param {!Event} e
   * @private
   */
  static onMouseBoundary_(e) {
    const PointerEvents = shaka.polyfill.PointerEvents;
    const event = /** @type {!MouseEvent} */ (e);
    // While the pointer is captured, it only enters and leaves the element
    // that captured it.
    if (PointerEvents.capture_ && event.target != PointerEvents.capture_) {
      return;
    }
    PointerEvents.updatePointerType_();
    const type = event.type.replace('mouse', 'pointer');
    PointerEvents.dispatch_(type, event, /* button= */ -1, event.target);
  }

  /**
   * Cancelling a pointerdown event cancels the mouse events of that press,
   * except for the click and the boundary events.  As in browsers, their
   * default actions are cancelled too: a range input does not follow the
   * pointer, and the pressed element does not get the focus.
   *
   * @param {!MouseEvent} event
   * @private
   */
  static suppressMouseEvent_(event) {
    if (shaka.polyfill.PointerEvents.suppressMouse_) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  /**
   * @param {string} type
   * @param {!MouseEvent} event
   * @param {number} button
   * @param {?EventTarget=} target Where to dispatch it, instead of the target
   *   of the mouse event or the element that captured the pointer.
   * @return {boolean} False if the event was cancelled.
   * @private
   */
  static dispatch_(type, event, button, target) {
    const PointerEvents = shaka.polyfill.PointerEvents;
    PointerEvents.processPendingCapture_();
    const eventTarget = target || PointerEvents.capture_ || event.target;
    if (!eventTarget) {
      return true;
    }
    const isEnterOrLeave = type == 'pointerenter' || type == 'pointerleave';
    const buttons = PointerEvents.buttons_;
    const init = /** @type {!PointerEventInit} */ ({});
    const fields = /** @type {!Object} */ (init);
    const mouseEvent = /** @type {!Object} */ (event);
    for (const name of PointerEvents.MOUSE_EVENT_FIELDS_) {
      fields[name] = mouseEvent[name];
    }
    init.bubbles = !isEnterOrLeave;
    init.cancelable = !isEnterOrLeave;
    init.view = window;
    init.button = button;
    init.buttons = buttons;
    init.pointerId = PointerEvents.getPointerId_();
    init.pointerType = PointerEvents.isTouch_ ? 'touch' : 'mouse';
    init.isPrimary = true;
    init.pressure = buttons ? 0.5 : 0;
    return eventTarget.dispatchEvent(PointerEvents.createEvent_(type, init));
  }

  /**
   * Applies a change of the pointer capture.  As in browsers, it takes effect
   * with the next pointer event.
   *
   * @private
   */
  static processPendingCapture_() {
    const PointerEvents = shaka.polyfill.PointerEvents;
    const pending = PointerEvents.pendingCapture_;
    if (pending && !document.contains(pending)) {
      PointerEvents.pendingCapture_ = null;
    }
    const previous = PointerEvents.capture_;
    if (PointerEvents.pendingCapture_ == previous) {
      return;
    }
    PointerEvents.capture_ = PointerEvents.pendingCapture_;
    // Only lostpointercapture is dispatched, not gotpointercapture.
    if (previous) {
      // An element removed from the page cannot get the event, so the
      // document gets it instead.
      PointerEvents.dispatchCaptureEvent_('lostpointercapture',
          document.contains(previous) ? previous : document);
    }
  }

  /**
   * @param {string} type
   * @param {!EventTarget} target
   * @private
   */
  static dispatchCaptureEvent_(type, target) {
    const PointerEvents = shaka.polyfill.PointerEvents;
    target.dispatchEvent(PointerEvents.createEvent_(type, {
      bubbles: true,
      pointerId: PointerEvents.getPointerId_(),
      pointerType: PointerEvents.isTouch_ ? 'touch' : 'mouse',
      isPrimary: true,
    }));
  }
};


/**
 * The listeners added to the window.
 *
 * @private {!Array<{type: string, listener: function(!Event)}>}
 */
shaka.polyfill.PointerEvents.listeners_ = [];


/**
 * What the polyfill replaced, by name.
 *
 * @private {?Object<string, *>}
 */
shaka.polyfill.PointerEvents.originals_ = null;


/**
 * The prototype of the pointer events.
 *
 * @private {?Object}
 */
shaka.polyfill.PointerEvents.prototype_ = null;


/**
 * The pressed buttons, as in MouseEvent.buttons.
 *
 * @private {number}
 */
shaka.polyfill.PointerEvents.buttons_ = 0;


/**
 * True if the mouse events come from a touch.
 *
 * @private {boolean}
 */
shaka.polyfill.PointerEvents.isTouch_ = false;


/**
 * The element that captured the pointer.
 *
 * @private {Element}
 */
shaka.polyfill.PointerEvents.capture_ = null;


/**
 * The element that will capture the pointer with the next pointer event.
 *
 * @private {Element}
 */
shaka.polyfill.PointerEvents.pendingCapture_ = null;


/**
 * True if the mouse events of the current press are cancelled.
 *
 * @private {boolean}
 */
shaka.polyfill.PointerEvents.suppressMouse_ = false;


/**
 * When the last touch started or ended, in milliseconds.
 *
 * @private {number}
 */
shaka.polyfill.PointerEvents.lastTouchTime_ = -Infinity;


/**
 * How long after a touch the mouse events still come from it, in milliseconds.
 * The mouse events of a tap follow its touchend, after up to 300 ms on the
 * browsers that wait for a double tap.
 *
 * @const {number}
 * @private
 */
shaka.polyfill.PointerEvents.TOUCH_MOUSE_EVENTS_TIME_ = 1000;


/**
 * The fields that a pointer event takes from its mouse event.
 *
 * @const {!Array<string>}
 * @private
 */
shaka.polyfill.PointerEvents.MOUSE_EVENT_FIELDS_ = ('detail screenX screenY ' +
    'clientX clientY ctrlKey altKey shiftKey metaKey relatedTarget').split(' ');


/**
 * @const {number}
 * @private
 */
shaka.polyfill.PointerEvents.MOUSE_POINTER_ID_ = 1;


/**
 * @const {number}
 * @private
 */
shaka.polyfill.PointerEvents.TOUCH_POINTER_ID_ = 2;


shaka.polyfill.register(shaka.polyfill.PointerEvents.install);
