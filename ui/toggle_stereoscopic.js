/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ui.ToggleStereoscopicButton');

goog.require('shaka.ui.Controls');
goog.require('shaka.ui.Element');
goog.require('shaka.ui.Enums');
goog.require('shaka.ui.Icon');
goog.require('shaka.ui.Locales');
goog.require('shaka.ui.OverflowMenu');
goog.require('shaka.ui.Utils');
goog.require('shaka.util.Dom');
goog.requireType('shaka.ui.Controls');


/**
 * @extends {shaka.ui.Element}
 * @final
 * @export
 */
shaka.ui.ToggleStereoscopicButton = class extends shaka.ui.Element {
  /**
   * @param {!HTMLElement} parent
   * @param {!shaka.ui.Controls} controls
   */
  constructor(parent, controls) {
    super(parent, controls);

    /** @private {!HTMLButtonElement} */
    this.toggleStereoscopicButton_ = shaka.util.Dom.createButton();
    this.toggleStereoscopicButton_.classList.add(
        'shaka-toggle-stereoscopic-button');
    this.toggleStereoscopicButton_.classList.add('shaka-tooltip');
    shaka.ui.Utils.setPressed(this.toggleStereoscopicButton_, false);

    /** @private {!shaka.ui.Icon} */
    this.toggleStereoscopicIcon_ = new shaka.ui.Icon(
        this.toggleStereoscopicButton_,
        shaka.ui.Enums.MaterialDesignSVGIcons['TOGGLE_STEREOSCOPIC']);

    const label = shaka.util.Dom.createHTMLElement('label');
    label.classList.add('shaka-overflow-button-label');
    label.classList.add('shaka-overflow-menu-only');
    this.toggleStereoscopicNameSpan_ = shaka.util.Dom.createHTMLElement('span');
    label.appendChild(this.toggleStereoscopicNameSpan_);

    this.toggleStereoscopicCurrentSelectionSpan_ =
      shaka.util.Dom.createHTMLElement('span');
    this.toggleStereoscopicCurrentSelectionSpan_.classList.add(
        'shaka-current-selection-span');
    label.appendChild(this.toggleStereoscopicCurrentSelectionSpan_);
    this.toggleStereoscopicButton_.appendChild(label);
    this.parent.appendChild(this.toggleStereoscopicButton_);

    // Setup strings in the correct language
    this.updateLocalizedStrings();

    const vr = this.controls.getVR();

    this.eventManager.listen(this.toggleStereoscopicButton_, 'click', () => {
      if (!this.controls.isOpaque()) {
        return;
      }
      vr.toggleStereoscopicMode();
    });

    // The mode can also change through the API, or when the VR view is
    // recreated for new content.
    this.eventManager.listen(vr, 'stereoscopicmodechanged', () => {
      this.updatePressed_();
    });

    this.eventManager.listen(vr, 'vrstatuschanged', () => {
      this.checkAvailability();
      this.updatePressed_();
    });

    this.checkAvailability();
    this.updatePressed_();
  }

  /** @override */
  checkAvailability() {
    shaka.ui.Utils.setDisplay(this.toggleStereoscopicButton_,
        this.controls.isPlayingVR() && !this.isSubMenuOpened);
  }

  /** @private */
  updatePressed_() {
    const vr = this.controls.getVR();
    shaka.ui.Utils.setPressed(this.toggleStereoscopicButton_,
        vr.isPlayingVR() && vr.isStereoscopicModeEnabled());
  }

  /** @override */
  updateLocalizedStrings() {
    const LocIds = shaka.ui.Locales.Ids;
    const label = this.localization.resolve(LocIds.TOGGLE_STEREOSCOPIC);
    this.toggleStereoscopicButton_.ariaLabel = label;
    this.toggleStereoscopicNameSpan_.textContent = label;
  }
};


/**
 * @implements {shaka.extern.IUIElement.Factory}
 * @final
 */
shaka.ui.ToggleStereoscopicButton.Factory = class {
  /** @override */
  create(rootElement, controls) {
    return new shaka.ui.ToggleStereoscopicButton(rootElement, controls);
  }
};

/**
 * @private
 * @const
 */
shaka.ui.ToggleStereoscopicButton.factory_ =
  new shaka.ui.ToggleStereoscopicButton.Factory();

shaka.ui.OverflowMenu.registerElement(
    'toggle_stereoscopic', shaka.ui.ToggleStereoscopicButton.factory_);

shaka.ui.Controls.registerElement(
    'toggle_stereoscopic', shaka.ui.ToggleStereoscopicButton.factory_);
