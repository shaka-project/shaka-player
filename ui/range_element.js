/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ui.RangeElement');

goog.require('shaka.ui.Element');
goog.require('shaka.util.Dom');
goog.require('shaka.util.Timer');
goog.requireType('shaka.ui.Controls');


/**
 * A range element, built to work across browsers.
 *
 * In particular, getting styles to work right on IE requires a specific
 * structure.
 *
 * This also handles the case where the range element is being manipulated and
 * updated at the same time.  This can happen when seeking during playback or
 * when casting.
 *
 * @implements {shaka.extern.IUIRangeElement}
 * @export
 */
shaka.ui.RangeElement = class extends shaka.ui.Element {
  /**
   * @param {!HTMLElement} parent
   * @param {!shaka.ui.Controls} controls
   * @param {!Array<string>} containerClassNames
   * @param {!Array<string>} barClassNames
   * @param {boolean=} enableWheel
   */
  constructor(parent, controls, containerClassNames, barClassNames,
      enableWheel = false) {
    super(parent, controls);

    /**
     * This container is to support IE 11.  See detailed notes in
     * less/range_elements.less for a complete explanation.
     * @protected {!HTMLElement}
     */
    this.container = shaka.util.Dom.createHTMLElement('div');
    this.container.classList.add('shaka-range-container');
    this.container.classList.add(...containerClassNames);

    /** @private {boolean} */
    this.isChanging_ = false;

    /**
     * The pointer that is dragging the bar, if any.
     * @private {?number}
     */
    this.pointerId_ = null;

    /**
     * True while a keyboard-based change started by changeTo() is waiting for
     * its timer to end it.
     * @private {boolean}
     */
    this.isKeyboardChanging_ = false;

    /** @protected {!HTMLInputElement} */
    this.bar =
      /** @type {!HTMLInputElement} */ (document.createElement('input'));

    /** @private {shaka.util.Timer} */
    this.endFakeChangeTimer_ = new shaka.util.Timer(() => {
      this.isKeyboardChanging_ = false;
      this.onChangeEnd();
      this.isChanging_ = false;
    });

    this.bar.classList.add('shaka-range-element');
    this.bar.classList.add(...barClassNames);
    this.bar.type = 'range';
    this.bar.step = 'any';
    this.bar.min = '0';
    this.bar.max = '1';
    this.bar.value = '0';
    this.bar.disabled = !this.controls.isOpaque();

    this.container.appendChild(this.bar);
    this.parent.appendChild(this.container);

    this.showingUITimer_ = new shaka.util.Timer(() => {
      this.bar.disabled = false;
    });

    this.eventManager.listen(this.controls, 'showingui', () => {
      this.showingUITimer_.tickAfter(/* seconds= */ 0);
    });

    this.eventManager.listen(this.controls, 'hidingui', () => {
      this.showingUITimer_.stop();
      // Disabling the element while it has focus moves the focus to the body,
      // and the keyboard controls go with it, since they only act while
      // something inside the player is focused.  The user would be left unable
      // to seek with the keyboard until they used the mouse again.  Keep it
      // enabled and disable it when it loses focus instead; interactions while
      // the controls are hidden are prevented by the isOpaque() checks below.
      if (document.activeElement == this.bar) {
        return;
      }
      this.bar.disabled = true;
    });

    // Pointer Events handle the mouse, touch and pen in the same way.  The
    // pointer is captured by the bar, so a drag keeps moving it after the
    // pointer leaves it.
    this.eventManager.listen(this.bar, 'pointerdown', (e) => {
      const event = /** @type {!PointerEvent} */ (e);
      if (this.bar.disabled) {
        return;
      }
      // Keep the native range from following the mouse, so that the value
      // comes from getValueFromPosition(), consistently with the hover
      // preview.  The bar is focused below instead.  The bar is only left
      // enabled while the controls are hidden so that it keeps the focus (see
      // the 'hidingui' handler above).  Don't let the browser move it then
      // either: the 'input' event that follows would be taken for a keyboard
      // change and seek.
      event.preventDefault();
      if (!this.controls.isOpaque() || event.button != 0 ||
          this.pointerId_ != null) {
        return;
      }
      this.bar.focus();
      // A keyboard interaction may still be waiting to end.  This one takes
      // over from it, so that its timer does not end this interaction.
      this.endFakeChangeTimer_.stop();
      this.isKeyboardChanging_ = false;
      this.isChanging_ = true;
      this.pointerId_ = event.pointerId;
      try {
        this.bar.setPointerCapture(event.pointerId);
      } catch (error) {
        // The pointer is no longer active.
      }
      this.setBarValueForPointer_(event);
      this.onChangeStart(event.pointerType == 'touch');
      // Apply the new value right away.  This makes a single click or tap
      // seek to that position for controls that act on onChange (e.g. volume
      // and playback-rate sliders), instead of requiring a drag of the thumb.
      this.onChange();
      event.stopPropagation();
    });

    this.eventManager.listen(this.bar, 'pointermove', (e) => {
      const event = /** @type {!PointerEvent} */ (e);
      if (event.pointerId == this.pointerId_) {
        this.setBarValueForPointer_(event);
        this.onChange();
      }
    });

    // The browser can also cancel a pointer, for example for a system
    // gesture, or release its capture.
    this.eventManager.listenMulti(this.bar,
        ['pointerup', 'pointercancel', 'lostpointercapture'], (e) => {
          const event = /** @type {!PointerEvent} */ (e);
          if (event.pointerId != this.pointerId_) {
            return;
          }
          this.pointerId_ = null;
          this.isChanging_ = false;
          if (event.type == 'pointerup') {
            this.setBarValueForPointer_(event);
            event.stopPropagation();
          }
          this.onChangeEnd();
        });

    if (navigator.maxTouchPoints > 0) {
      // Cancelling the pointerdown does not keep the native range from
      // following a finger: only cancelling the touchstart does.  It also
      // keeps the page from scrolling while the bar is dragged.
      this.eventManager.listen(this.bar, 'touchstart', (e) => {
        if (!this.bar.disabled) {
          e.preventDefault();
        }
      }, {passive: false});
    }

    this.eventManager.listen(this.bar, 'input', () => {
      if (this.isChanging_ && !this.isKeyboardChanging_) {
        this.onChange();
      } else {
        // No pointer is driving the bar, so the browser changed the value
        // itself, from a key that no shortcut used (e.g. the up and down
        // arrows).  Without an interaction in progress, an external value
        // pushed in through setValue() would undo the change before it takes
        // effect, and the thumb would flicker.
        this.changeTo(this.getValue());
      }
    });

    this.eventManager.listen(this.bar, 'blur', () => {
      if (this.isChanging_) {
        // Otherwise the timer would end a keyboard interaction a second time.
        this.endFakeChangeTimer_.stop();
        this.isKeyboardChanging_ = false;
        this.isChanging_ = false;
        this.pointerId_ = null;
        this.onChangeEnd();
      }
      if (!this.controls.isOpaque()) {
        // The controls were hidden while this element had focus, so disabling
        // it was put off until now.  See the 'hidingui' handler above.
        this.bar.disabled = true;
      }
    });

    this.eventManager.listen(this.bar, 'contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    if (enableWheel) {
      this.eventManager.listen(this.container, 'wheel', (event) => {
        this.onWheel_(/** @type {!WheelEvent} */ (event));
      });
    }
  }

  /** @override */
  release() {
    if (this.endFakeChangeTimer_) {
      this.endFakeChangeTimer_.stop();
      this.endFakeChangeTimer_ = null;
    }

    super.release();
  }

  /**
   * @override
   * @export
   */
  setRange(min, max) {
    this.bar.min = min;
    this.bar.max = max;
  }

  /**
   * @override
   * @export
   */
  setStep(step) {
    this.bar.step = step;
  }

  /**
   * @override
   * @export
   */
  getMin() {
    return parseFloat(this.bar.min);
  }

  /**
   * @override
   * @export
   */
  getMax() {
    return parseFloat(this.bar.max);
  }

  /**
   * @override
   * @export
   */
  setBackground(background) {
    this.container.style.background = background;
  }

  /**
   * Called when user interaction begins.
   * To be overridden by subclasses.
   * @param {boolean=} fromTouchEvent True if a finger drives the bar.
   * @override
   * @export
   */
  onChangeStart(fromTouchEvent = false) {}

  /**
   * Called when a new value is set by user interaction.
   * To be overridden by subclasses.
   * @override
   * @export
   */
  onChange() {}

  /**
   * Called when user interaction ends.
   * To be overridden by subclasses.
   * @override
   * @export
   */
  onChangeEnd() {}

  /**
   * Called to implement keyboard-based changes, where this is no clear "end".
   * This will simulate events like onChangeStart(), onChange(), and
   * onChangeEnd() as appropriate.
   *
   * @override
   * @export
   */
  changeTo(value) {
    if (!this.isChanging_) {
      this.isChanging_ = true;
      this.isKeyboardChanging_ = true;
      this.onChangeStart();
    }

    const min = parseFloat(this.bar.min);
    const max = parseFloat(this.bar.max);

    if (value > max) {
      this.bar.value = max;
    } else if (value < min) {
      this.bar.value = min;
    } else {
      this.bar.value = value;
    }
    this.onChange();

    this.endFakeChangeTimer_.tickAfter(/* seconds= */ 0.5);
  }

  /**
   * Ends an in-progress pointer interaction, if there is one, as if the user
   * had released the pointer with the bar where it currently is.  A
   * keyboard-based change started by changeTo() that is still waiting to end
   * is ended too.
   *
   * This lets other controls, such as the keyboard ones, take over from a drag
   * that is still in progress.  The pointer stops driving the bar until it is
   * pressed again, and the release that ends the drag is ignored.
   *
   * @override
   * @export
   */
  endMouseInteraction() {
    if (this.isKeyboardChanging_) {
      this.endFakeChangeTimer_.stop();
      this.isKeyboardChanging_ = false;
      this.isChanging_ = false;
      this.onChangeEnd();
      return;
    }

    if (this.pointerId_ == null) {
      return;
    }

    const pointerId = this.pointerId_;
    this.pointerId_ = null;
    this.isChanging_ = false;
    try {
      this.bar.releasePointerCapture(pointerId);
    } catch (error) {
      // The pointer is no longer active.
    }
    this.onChangeEnd();
  }

  /**
   * @override
   * @export
   */
  getValue() {
    return parseFloat(this.bar.value);
  }

  /**
   * @override
   * @export
   */
  setValue(value) {
    // The user interaction overrides any external values being pushed in.
    if (this.isChanging_) {
      return;
    }

    this.bar.value = value;
  }

  /**
   * Converts an X position within the element into a range input value.
   * @param {number} clientX
   * @return {number}
   */
  getValueFromPosition(clientX) {
    // Get the bounding rectangle of the range input element
    const rect = this.bar.getBoundingClientRect();

    // Parse the min, max attributes from the input element
    const min = parseFloat(this.bar.min);
    const max = parseFloat(this.bar.max);
    const step = parseFloat(this.bar.step) || 1;

    // Define the effective range of the thumb movement
    // 12 is the value of @thumb-size in range_elements.less. Note: for
    // everything to work, this value has to be synchronized.
    const thumbWidth = 12;
    const minX = rect.left + thumbWidth / 2;
    const maxX = rect.right - thumbWidth / 2;

    // Clamp the touch X position to stay within the thumb's movement range
    const clampedX = Math.max(minX, Math.min(maxX, clientX));

    // Calculate the percentage of the track that the clamped X represents
    const percent = (clampedX - minX) / (maxX - minX);

    // Convert the percentage into a value within the input's range
    let value = min + percent * (max - min);

    // Round the value to the nearest step
    value = Math.round((value - min) / step) * step + min;

    // Ensure the value stays within the min and max bounds
    value = Math.min(max, Math.max(min, value));

    return value;
  }

  /**
   * Synchronize the pointer position with the range value.
   * @param {!PointerEvent} event
   * @private
   */
  setBarValueForPointer_(event) {
    this.bar.value = this.getValueFromPosition(event.clientX);
  }

  /**
   * Handle mouse wheel input to control the range value.
   * @param {!WheelEvent} event
   * @private
   */
  onWheel_(event) {
    // Ignore browser zoom gestures
    if (event.ctrlKey || event.metaKey) {
      return;
    }

    event.preventDefault();

    // The pointer decides the value while it drags the bar.
    if (this.pointerId_ != null) {
      return;
    }

    const step = parseFloat(this.bar.step) || 1;

    // Like the keyboard, go through changeTo() so that the wheel also starts
    // and ends a change.  It clamps the value and applies it right away.
    this.changeTo(this.getValue() + (event.deltaY > 0 ? -step : step));
  }
};
