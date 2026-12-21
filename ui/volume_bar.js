/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ui.VolumeBar');

goog.require('goog.asserts');
goog.require('shaka.ads.Utils');
goog.require('shaka.ui.Controls');
goog.require('shaka.ui.Locales');
goog.require('shaka.ui.RangeElement');
goog.require('shaka.ui.Utils');


/**
 * @extends {shaka.ui.RangeElement}
 * @final
 * @export
 */
shaka.ui.VolumeBar = class extends shaka.ui.RangeElement {
  /**
   * @param {!HTMLElement} parent
   * @param {!shaka.ui.Controls} controls
   */
  constructor(parent, controls) {
    super(parent, controls,
        ['shaka-volume-bar-container'], ['shaka-volume-bar'],
        /* enableWheel= */ true);

    /** @private {!shaka.extern.UIConfiguration} */
    this.config_ = this.controls.getConfig();

    /**
     * The video volume when the user started changing it with the bar.
     * @private {number}
     */
    this.volumeBeforeChange_ = this.video.volume;

    if (!this.config_.alwaysShowVolumeBar) {
      this.container.classList.add('shaka-volume-bar-container-allow-hiding');
    }

    // We use a range of 100 to avoid problems with Firefox.
    // See https://github.com/shaka-project/shaka-player/issues/3987
    this.setRange(0, 100);

    this.eventManager.listen(this.video,
        'volumechange',
        () => this.onPresentationVolumeChange_());

    this.eventManager.listen(this.player,
        'loading',
        () => this.onPresentationVolumeChange_());

    this.eventManager.listenMulti(
        this.player,
        [
          'loaded',
          'unloading',
          'trackschanged',
          'variantchanged',
          'adaptation',
        ], () => {
          this.checkAvailability();
        });

    this.eventManager.listen(this.controls,
        'caststatuschanged',
        () => this.onPresentationVolumeChange_());

    shaka.ui.Utils.onForcedColorsChange(
        this.eventManager, () => this.updateColors_());

    this.eventManager.listenMulti(this.adManager,
        [shaka.ads.Utils.AD_VOLUME_CHANGED, shaka.ads.Utils.AD_MUTED],
        () => this.onAdVolumeChange_());

    this.eventManager.listen(this.adManager,
        shaka.ads.Utils.AD_STARTED,
        () => this.checkAvailability());

    this.eventManager.listen(this.adManager,
        shaka.ads.Utils.AD_STOPPED, () => {
          this.checkAvailability();
          this.onPresentationVolumeChange_();
        });

    // Initialize volume display and label.
    this.onPresentationVolumeChange_();
    this.updateLocalizedStrings();

    if (this.ad) {
      // There was already an ad.
      this.onChange();
    }

    this.checkAvailability();
  }

  /** @override */
  onChangeStart() {
    if (this.ad && this.ad.isLinear()) {
      return;
    }
    this.volumeBeforeChange_ = this.video.volume;
  }

  /**
   * Update the video element's state to match the input element's state.
   * Called by the base class when the input element changes.
   *
   * @override
   */
  onChange() {
    if (this.ad && this.ad.isLinear()) {
      this.ad.setVolume(this.getValue() / 100);
    } else {
      this.video.volume = this.getValue() / 100;
      if (this.video.volume > 0) {
        this.video.muted = false;
      }
    }
  }

  /** @override */
  onChangeEnd() {
    if (this.ad && this.ad.isLinear()) {
      return;
    }
    // Changing the volume with the bar down to zero mutes, and keeps the
    // volume from before the change, so the mute button restores it instead
    // of full volume.
    if (this.video.volume == 0 && this.volumeBeforeChange_ > 0) {
      this.video.muted = true;
      this.video.volume = this.volumeBeforeChange_;
    }
  }

  /** @private */
  onPresentationVolumeChange_() {
    if (this.video.muted) {
      this.setValue(0);
    } else {
      this.setValue(this.video.volume * 100);
    }

    this.updateColors_();
    this.updateValueText_();
  }

  /** @private */
  onAdVolumeChange_() {
    goog.asserts.assert(this.ad != null,
        'This.ad should exist at this point!');

    const volume = this.ad.getVolume();
    this.setValue(volume * 100);
    this.updateColors_();
    this.updateValueText_();
  }

  /** @private */
  updateColors_() {
    let colors = this.config_.volumeBarColors;
    if (shaka.ui.Utils.isForcedColorsActive()) {
      colors = {base: 'CanvasText', level: 'Highlight'};
    }
    const value = this.getValue();
    this.container.style.background = 'linear-gradient(to right, ' +
        `${colors.level} ${value}%, ${colors.base} ${value}%, ` +
        `${colors.base} 100%)`;
  }

  /** @override */
  updateLocalizedStrings() {
    this.bar.ariaLabel = this.localization.resolve(shaka.ui.Locales.Ids.VOLUME);
    this.updateValueText_();
  }

  /**
   * Gives screen readers the volume as a percentage instead of the raw
   * value of the bar, which may have many decimals.
   *
   * @private
   */
  updateValueText_() {
    const text = shaka.ui.Utils.buildPercentString(this.getValue() / 100,
        Array.from(this.localization.getCurrentLocales()));
    if (text == null) {
      this.bar.removeAttribute('aria-valuetext');
    } else {
      this.bar.setAttribute('aria-valuetext', text);
    }
  }

  /** @override */
  checkAvailability() {
    let available = true;
    if (this.ad && this.ad.isLinear()) {
      // We can't tell if the Ad has audio or not.
      available = true;
    } else if (this.player.isPlayingVideoOnly()) {
      available = false;
    }
    shaka.ui.Utils.setDisplay(this.container, available);
  }
};

/**
 * @implements {shaka.extern.IUIElement.Factory}
 * @final
 */
shaka.ui.VolumeBar.Factory = class {
  /** @override */
  create(rootElement, controls) {
    return new shaka.ui.VolumeBar(rootElement, controls);
  }
};

shaka.ui.Controls.registerElement('volume', new shaka.ui.VolumeBar.Factory());
