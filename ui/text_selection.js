/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ui.TextSelection');

goog.require('shaka.ui.Controls');
goog.require('shaka.ui.Enums');
goog.require('shaka.ui.LanguageUtils');
goog.require('shaka.ui.Locales');
goog.require('shaka.ui.OverflowMenu');
goog.require('shaka.ui.SettingsMenu');
goog.require('shaka.ui.Utils');
goog.require('shaka.util.Dom');
goog.require('shaka.util.FakeEvent');
goog.requireType('shaka.ui.Controls');


/**
 * @extends {shaka.ui.SettingsMenu}
 * @final
 * @export
 */
shaka.ui.TextSelection = class extends shaka.ui.SettingsMenu {
  /**
   * @param {!HTMLElement} parent
   * @param {!shaka.ui.Controls} controls
   */
  constructor(parent, controls) {
    super(parent,
        controls, shaka.ui.Enums.MaterialDesignSVGIcons['CLOSED_CAPTIONS']);

    this.button.classList.add('shaka-caption-button');
    this.button.classList.add('shaka-tooltip-status');
    this.menu.classList.add('shaka-text-languages');

    let hasTrack = false;
    if (this.player) {
      const tracks = this.player.getTextTracks() || [];
      hasTrack = tracks.some((track) => track.active);
    }

    if (hasTrack) {
      shaka.ui.Utils.setPressed(this.button, true);
    } else {
      shaka.ui.Utils.setPressed(this.button, false);
    }

    this.addOffOption_();

    this.eventManager.listenMulti(
        this.player,
        [
          'loading',
          'loaded',
          'unloading',
          'textchanged',
        ], () => {
          this.onCaptionStateChange_();
          this.updateTextLanguages_();
        });

    this.eventManager.listen(this.player, 'trackschanged', () => {
      this.updateTextLanguages_();
    });

    // Initialize caption state with a fake event.
    this.onCaptionStateChange_();

    // Set up all the strings in the user's preferred language.
    this.updateLocalizedStrings();

    this.updateTextLanguages_();
  }


  /**
   * @private
   */
  addOffOption_() {
    const off = shaka.util.Dom.createButton();
    // ARIA: single-select menu item
    off.setAttribute('role', 'menuitemradio');
    off.setAttribute('aria-checked', 'true');
    this.menu.appendChild(off);

    off.appendChild(shaka.ui.Utils.checkmarkIcon());

    /** @private {!HTMLElement} */
    this.captionsOffSpan_ = shaka.util.Dom.createHTMLElement('span');

    off.appendChild(this.captionsOffSpan_);
  }


  /** @private */
  onCaptionStateChange_() {
    const tracks = this.player.getTextTracks() || [];
    const hasTrack = tracks.some((track) => track.active);

    if (hasTrack) {
      this.icon.use(shaka.ui.Enums.MaterialDesignSVGIcons['CLOSED_CAPTIONS']);
      shaka.ui.Utils.setPressed(this.button, true);
    } else {
      this.icon.use(
          shaka.ui.Enums.MaterialDesignSVGIcons['CLOSED_CAPTIONS_OFF']);
      shaka.ui.Utils.setPressed(this.button, false);
    }

    this.controls.dispatchEvent(
        new shaka.util.FakeEvent('captionselectionupdated'));
  }

  /** @private */
  updateTextLanguages_() {
    const tracks = this.player.getTextTracks() || [];
    const hasTrack = tracks.some((track) => track.active);

    shaka.ui.LanguageUtils.updateTextTracks(tracks, this.menu,
        (track) => this.onTextTrackSelected_(track),

        // Don't mark current text language as chosen unless captions are
        // enabled
        hasTrack,
        this.currentSelection,
        this.localization,
        this.controls.getConfig());

    // Add the Off button
    const offButton = shaka.util.Dom.createButton();
    offButton.classList.add('shaka-turn-captions-off-button');
    this.eventManager.listen(offButton, 'click', () => {
      this.player.selectTextTrack();
    });

    offButton.appendChild(this.captionsOffSpan_);

    this.menu.appendChild(offButton);

    if (!hasTrack) {
      // ARIA: single-select menu item
      offButton.setAttribute('role', 'menuitemradio');
      offButton.appendChild(shaka.ui.Utils.checkmarkIcon());
      shaka.ui.Utils.setChosenItem(offButton, this.captionsOffSpan_);
      this.currentSelection.textContent =
          this.localization.resolve(shaka.ui.Locales.Ids.OFF);
    } else {
      this.captionsOffSpan_.classList.remove('shaka-chosen-item');
    }

    this.button.setAttribute('shaka-status', this.currentSelection.textContent);

    shaka.ui.Utils.focusOnTheChosenItem(this.menu);

    this.controls.dispatchEvent(
        new shaka.util.FakeEvent('captionselectionupdated'));

    shaka.ui.Utils.setDisplay(
        this.button, tracks.length > 0 && !this.isSubMenuOpened);
  }


  /**
   * @param {!shaka.extern.TextTrack} track
   * @private
   */
  onTextTrackSelected_(track) {
    this.player.selectTextTrack(track);

    // Set text preference for when reloading the stream (e.g. casting), keep
    // this selection.
    this.player.configure({
      preferredText: [{
        language: track.language,
        role: '',
        format: '',
        forced: track.forced || false,
        accessibilityPurpose: track.accessibilityPurpose || '',
      }],
    });
  }

  /** @override */
  updateLocalizedStrings() {
    const LocIds = shaka.ui.Locales.Ids;

    this.backButton.ariaLabel = this.localization.resolve(LocIds.BACK);

    // Inside a menu group, the group already names the context.
    const label = this.localization.resolve(
        this.isInMenuGroup ? LocIds.LANGUAGE : LocIds.CAPTIONS);
    this.button.ariaLabel = label;
    this.nameSpan.textContent = label;
    this.backSpan.textContent = label;
    this.captionsOffSpan_.textContent =
        this.localization.resolve(LocIds.OFF);

    // If captions/subtitles are off, this string needs localization.
    // TODO: is there a more efficient way of updating just the strings
    // we need instead of running the whole language update?
    this.updateTextLanguages_();
  }

  /** @override */
  checkAvailability() {
    this.updateTextLanguages_();
  }
};


/**
 * @implements {shaka.extern.IUIElement.Factory}
 * @final
 */
shaka.ui.TextSelection.Factory = class {
  /** @override */
  create(rootElement, controls) {
    return new shaka.ui.TextSelection(rootElement, controls);
  }
};

/**
 * @private
 * @const
 */
shaka.ui.TextSelection.factory_ = new shaka.ui.TextSelection.Factory();

shaka.ui.OverflowMenu.registerElement(
    'captions', shaka.ui.TextSelection.factory_);

shaka.ui.Controls.registerElement('captions', shaka.ui.TextSelection.factory_);
