/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ui.ResolutionSelection');

goog.require('goog.asserts');
goog.require('shaka.Player');
goog.require('shaka.ui.Controls');
goog.require('shaka.ui.Enums');
goog.require('shaka.ui.Locales');
goog.require('shaka.ui.OverflowMenu');
goog.require('shaka.ui.Overlay.TrackLabelFormat');
goog.require('shaka.ui.SettingsMenu');
goog.require('shaka.ui.Utils');
goog.require('shaka.util.ArrayUtils');
goog.require('shaka.util.Dom');
goog.require('shaka.util.FakeEvent');
goog.require('shaka.util.MimeUtils');
goog.requireType('shaka.ui.Controls');


/**
 * @extends {shaka.ui.SettingsMenu}
 * @final
 * @export
 */
shaka.ui.ResolutionSelection = class extends shaka.ui.SettingsMenu {
  /**
   * @param {!HTMLElement} parent
   * @param {!shaka.ui.Controls} controls
   */
  constructor(parent, controls) {
    super(parent, controls,
        shaka.ui.Enums.MaterialDesignSVGIcons['RESOLUTION']);

    this.button.classList.add('shaka-resolution-button');
    this.button.classList.add('shaka-tooltip-status');
    this.menu.classList.add('shaka-resolutions');

    this.autoQuality = shaka.util.Dom.createHTMLElement('span');
    this.autoQuality.classList.add('shaka-current-auto-quality');
    this.autoQuality.style.display = 'none';

    this.qualityMark = shaka.util.Dom.createHTMLElement('sup');
    this.qualityMark.classList.add('shaka-current-quality-mark');
    this.qualityMark.style.display = 'none';

    if (!this.isSubMenu) {
      this.overflowQualityMark = shaka.util.Dom.createHTMLElement('span');
      this.overflowQualityMark.classList.add(
          'shaka-overflow-playback-rate-mark');
      this.button.appendChild(this.overflowQualityMark);
    } else if (this.parent.parentElement) {
      const parentElement =
          shaka.util.Dom.asHTMLElement(this.parent.parentElement);
      this.overflowQualityMark = shaka.util.Dom.getElementByClassNameIfItExists(
          'shaka-overflow-quality-mark', parentElement);
    }

    const spanWrapper = shaka.util.Dom.createHTMLElement('span');
    this.button.childNodes[1].appendChild(spanWrapper);
    spanWrapper.appendChild(this.currentSelection);
    spanWrapper.appendChild(this.autoQuality);
    spanWrapper.appendChild(this.qualityMark);

    this.eventManager.listenMulti(
        this.player,
        [
          'loading',
          'loaded',
          'unloading',
          'variantchanged',
          'trackschanged',
          'abrstatuschanged',
          'adaptation',
        ], () => {
          this.updateSelection_();
          this.updateLabels_();
        });

    // The labels of VR content have a different suffix.
    this.eventManager.listen(this.controls, 'vrstatuschanged', () => {
      this.updateSelection_();
      this.updateLabels_();
    });

    this.updateSelection_();
  }

  /** @private */
  updateLabels_() {
    const abrEnabled = this.player.getConfiguration().abr.enabled;
    if (this.player.isAudioOnly()) {
      this.qualityMark.textContent = '';
      this.qualityMark.style.display = 'none';
      if (this.overflowQualityMark) {
        this.overflowQualityMark.textContent = '';
        this.overflowQualityMark.style.display = 'none';
      }
      const audioTracks = this.player.getVariantTracks() || [];
      const audioTrack = audioTracks.find((track) => track.active);
      if (!audioTrack) {
        return;
      }
      if (abrEnabled) {
        if (audioTrack.bandwidth) {
          this.autoQuality.textContent =
              this.getQualityLabel_(audioTrack, audioTracks);
        } else {
          this.autoQuality.textContent = 'Unknown';
        }
        this.autoQuality.style.display = '';
      } else {
        this.autoQuality.style.display = 'none';
      }
      return;
    }
    if (this.player.isPlayingAudioOnly()) {
      // An audio-only variant was selected, so there is no resolution.
      this.qualityMark.textContent = '';
      this.qualityMark.style.display = 'none';
      if (this.overflowQualityMark) {
        this.overflowQualityMark.textContent = '';
        this.overflowQualityMark.style.display = 'none';
      }
      this.autoQuality.style.display = 'none';
      return;
    }
    const tracks = this.player.getVideoTracks() || [];
    const track = tracks.find((track) => track.active);
    if (!track) {
      if (this.overflowQualityMark) {
        const stats = this.player.getStats();
        const mark = this.getQualityMark_(stats.width, stats.height);
        this.overflowQualityMark.textContent = mark;
        this.overflowQualityMark.style.display = mark !== '' ? '' : 'none';
      }
      return;
    }
    if (abrEnabled) {
      if (track.height && track.width) {
        this.autoQuality.textContent = this.getResolutionLabel_(track, tracks);
      } else if (track.bandwidth) {
        this.autoQuality.textContent =
            this.getTextFromBandwidth_(track.bandwidth);
      } else {
        this.autoQuality.textContent = 'Unknown';
      }
      this.autoQuality.style.display = '';
    } else {
      this.autoQuality.style.display = 'none';
    }

    /** @type {string} */
    const mark = this.getQualityMark_(
        track.width, track.height, track.pixelAspectRatio);
    this.qualityMark.textContent = mark;
    this.qualityMark.style.display = mark !== '' ? '' : 'none';
    if (this.overflowQualityMark) {
      this.overflowQualityMark.textContent = mark;
      this.overflowQualityMark.style.display = mark !== '' ? '' : 'none';
    }
  }

  /**
   * Returns a nominal height for quality labels using a 16:9 reference frame.
   * For example, a 1920x800 video keeps its 1080p label after the black
   * bars have been cropped from a 1920x1080 frame.
   *
   * @param {?number} width
   * @param {?number} height
   * @param {?string} pixelAspectRatio
   * @return {number}
   * @private
   */
  getResolutionHeight_(width, height, pixelAspectRatio) {
    if (!width || !height) {
      return 0;
    }
    let hasSquarePixels = true;
    if (pixelAspectRatio) {
      const parts = pixelAspectRatio.split(':').map(Number);
      if (parts.length === 2) {
        hasSquarePixels = parts[0] === parts[1];
      } else if (parts.length === 1) {
        hasSquarePixels = parts[0] === 1;
      }
    }
    if (height > width && hasSquarePixels) {
      [width, height] = [height, width];
    }
    return Math.max(height, Math.round(width * 9 / 16));
  }

  /**
   * @param {?number} width
   * @param {?number} height
   * @param {?string=} pixelAspectRatio
   * @return {string}
   * @private
   */
  getQualityMark_(width, height, pixelAspectRatio = null) {
    const trackHeight = this.getResolutionHeight_(
        width, height, pixelAspectRatio);
    const qualityMarks = this.controls.getConfig().qualityMarks;
    if (trackHeight >= 8640) {
      return trackHeight + this.getResolutionSuffix_();
    } else if (trackHeight >= 4320) {
      return qualityMarks['4320'];
    } else if (trackHeight >= 2160) {
      return qualityMarks['2160'];
    } else if (trackHeight >= 1440) {
      return qualityMarks['1440'];
    } else if (trackHeight >= 1080) {
      return qualityMarks['1080'];
    } else if (trackHeight >= 720) {
      return qualityMarks['720'];
    }
    return '';
  }

  /**
   * The frames of VR content hold the whole sphere, or a part of it, and only
   * the part in the field of view is displayed.  As other players do, their
   * resolutions end with 's' (spherical) instead of 'p', so that they are not
   * compared with the ones of flat content.
   *
   * @return {string}
   * @private
   */
  getResolutionSuffix_() {
    return this.controls.isPlayingVR() ? 's' : 'p';
  }

  /** @private */
  updateSelection_() {
    // Remove old shaka-resolutions
    shaka.ui.Utils.clearMenuKeepingBackButton(this.menu);

    // Add new ones
    let numberOfTracks = 0;
    if (this.player.isAudioOnly()) {
      numberOfTracks = this.updateAudioOnlySelection_();
    } else {
      numberOfTracks = this.updateResolutionSelection_();
    }

    // Add the Auto button
    const autoButton = shaka.util.Dom.createButton();
    // ARIA: single-select menu item
    autoButton.setAttribute('role', 'menuitemradio');
    autoButton.setAttribute('aria-checked', 'false');
    autoButton.classList.add('shaka-enable-abr-button');
    this.eventManager.listen(autoButton, 'click', () => {
      const config = {abr: {enabled: true}};
      this.player.configure(config);
      this.updateSelection_();
    });

    /** @private {!HTMLElement}*/
    this.abrOnSpan_ = shaka.util.Dom.createHTMLElement('span');
    this.abrOnSpan_.textContent =
        this.localization.resolve(shaka.ui.Locales.Ids.AUTO_QUALITY);
    autoButton.appendChild(this.abrOnSpan_);

    // If abr is enabled reflect it by marking 'Auto' as selected.
    if (this.player.getConfiguration().abr.enabled) {
      autoButton.appendChild(shaka.ui.Utils.checkmarkIcon());
      shaka.ui.Utils.setChosenItem(autoButton, this.abrOnSpan_);

      this.currentSelection.textContent =
          this.localization.resolve(shaka.ui.Locales.Ids.AUTO_QUALITY);
    }

    this.button.setAttribute('shaka-status', this.currentSelection.textContent);

    this.menu.appendChild(autoButton);
    shaka.ui.Utils.focusOnTheChosenItem(this.menu);
    this.controls.dispatchEvent(
        new shaka.util.FakeEvent('resolutionselectionupdated'));

    this.updateLocalizedStrings();

    shaka.ui.Utils.setDisplay(
        this.button, numberOfTracks > 0 && !this.isSubMenuOpened);
  }

  /**
   * @return {number}
   * @private
   */
  updateAudioOnlySelection_() {
    const TrackLabelFormat = shaka.ui.Overlay.TrackLabelFormat;
    /** @type {!Array<shaka.extern.Track>} */
    let tracks = [];
    // When played with src=, the variant tracks available from
    // player.getVariantTracks() represent languages, not resolutions.
    if (this.player.getLoadMode() != shaka.Player.LoadMode.SRC_EQUALS &&
        !this.player.isRemotePlayback()) {
      tracks = this.player.getVariantTracks() || [];
    }

    // If there is a selected variant track, then we filter out any tracks in
    // a different language.  Then we use those remaining tracks to display the
    // available resolutions.
    const selectedTrack = tracks.find((track) => track.active);
    if (selectedTrack) {
      tracks = tracks.filter((track) => {
        if (track.language != selectedTrack.language) {
          return false;
        }
        if (this.controls.getConfig().showAudioChannelCountVariants &&
            track.channelsCount && selectedTrack.channelsCount &&
            track.channelsCount != selectedTrack.channelsCount) {
          return false;
        }
        const trackLabelFormat = this.controls.getConfig().trackLabelFormat;
        if ((trackLabelFormat == TrackLabelFormat.ROLE ||
            trackLabelFormat == TrackLabelFormat.LANGUAGE_ROLE)) {
          if (!shaka.util.ArrayUtils.hasSameElements(
              track.audioRoles || [], selectedTrack.audioRoles || [])) {
            return false;
          }
        }
        if (trackLabelFormat == TrackLabelFormat.LABEL &&
            track.label != selectedTrack.label) {
          return false;
        }
        if (!track.bandwidth) {
          return false;
        }
        return true;
      });
    }

    // Remove duplicate entries with the same quality.
    tracks = tracks.filter((track, idx) => {
      return tracks.findIndex((t) => t.bandwidth == track.bandwidth) == idx;
    });

    // Sort the tracks by bandwidth.
    tracks.sort((t1, t2) => {
      goog.asserts.assert(t1.bandwidth != null, 'Null bandwidth');
      goog.asserts.assert(t2.bandwidth != null, 'Null bandwidth');
      return t2.bandwidth - t1.bandwidth;
    });

    const abrEnabled = this.player.getConfiguration().abr.enabled;

    // Add new ones
    for (const track of tracks) {
      const button = shaka.util.Dom.createButton();
      // ARIA: single-select menu item
      button.setAttribute('role', 'menuitemradio');
      button.setAttribute('aria-checked', 'false');
      button.classList.add('explicit-resolution');
      this.eventManager.listen(button, 'click',
          () => this.onTrackSelected_(track));

      const span = shaka.util.Dom.createHTMLElement('span');
      if (track.bandwidth) {
        span.textContent = this.getQualityLabel_(track, tracks);
      } else {
        span.textContent = 'Unknown';
      }
      button.appendChild(span);

      if (!abrEnabled && track == selectedTrack) {
        // If abr is disabled, mark the selected track's resolution.
        button.appendChild(shaka.ui.Utils.checkmarkIcon());
        shaka.ui.Utils.setChosenItem(button, span);
        this.currentSelection.textContent = span.textContent;
      }
      this.menu.appendChild(button);
    }

    return tracks.length;
  }

  /**
   * @return {number}
   * @private
   */
  updateResolutionSelection_() {
    /** @type {!Array<shaka.extern.VideoTrack>} */
    let tracks = this.player.getVideoTracks() || [];

    const selectedTrack = tracks.find((track) => track.active);

    tracks = tracks.filter((track, idx) => {
      const ArrayUtils = shaka.util.ArrayUtils;
      if (selectedTrack &&
          !ArrayUtils.hasSameElements(selectedTrack.roles, track.roles)) {
        return false;
      }
      // If the same role has multiple video languages/labels (e.g. multiple
      // sign-language video tracks), only offer resolutions for the
      // language that is currently selected.
      if (selectedTrack && (selectedTrack.language != track.language ||
          selectedTrack.label != track.label)) {
        return false;
      }
      // Keep the first one with the same height and framerate or bandwidth.
      const otherIdx = tracks.findIndex((t) => {
        let ret = t.height == track.height &&
            t.bandwidth == track.bandwidth &&
            t.frameRate == track.frameRate &&
            t.hdr == track.hdr &&
            t.videoLayout == track.videoLayout &&
            t.language == track.language &&
            t.label == track.label &&
            shaka.util.ArrayUtils.hasSameElements(t.roles, track.roles);
        if (ret && this.controls.getConfig().showVideoCodec &&
            t.codecs && track.codecs) {
          ret = shaka.util.MimeUtils.getNormalizedCodec(t.codecs) ==
              shaka.util.MimeUtils.getNormalizedCodec(track.codecs);
        }
        return ret;
      });
      return otherIdx == idx;
    });

    // Sort the tracks by height or bandwidth depending on content type.
    tracks.sort((t1, t2) => {
      if (t2.height == t1.height || t1.height == null || t2.height == null) {
        return t2.bandwidth - t1.bandwidth;
      }
      return t2.height - t1.height;
    });

    const abrEnabled = this.player.getConfiguration().abr.enabled;
    const config = this.controls.getConfig();

    // Add new ones
    for (const track of tracks) {
      const button = shaka.util.Dom.createButton();
      // ARIA: single-select menu item
      button.setAttribute('role', 'menuitemradio');
      button.setAttribute('aria-checked', 'false');
      button.classList.add('explicit-resolution');
      this.eventManager.listen(button, 'click',
          () => this.onVideoTrackSelected_(track));

      const span = shaka.util.Dom.createHTMLElement('span');
      let label;
      if (track.height && track.width) {
        label = this.getResolutionLabel_(track, tracks);
      } else if (track.bandwidth) {
        label = this.getTextFromBandwidth_(track.bandwidth);
      } else {
        label = 'Unknown';
      }
      if (config.customTrackLabel) {
        const customLabel = config.customTrackLabel(label, track, 'video');
        if (customLabel) {
          label = customLabel;
        }
      }
      span.textContent = label;
      button.appendChild(span);

      const mark = this.getQualityMark_(
          track.width, track.height, track.pixelAspectRatio);
      if (mark !== '') {
        const markEl = shaka.util.Dom.createHTMLElement('sup');
        markEl.classList.add('shaka-quality-mark');
        markEl.textContent = mark;
        button.appendChild(markEl);
      }

      if (!abrEnabled && track == selectedTrack) {
        // If abr is disabled, mark the selected track's resolution.
        button.appendChild(shaka.ui.Utils.checkmarkIcon());
        shaka.ui.Utils.setChosenItem(button, span);
        this.currentSelection.textContent = span.textContent;
      }
      this.menu.appendChild(button);
    }

    const audioOnlyTrack = this.getAudioOnlyTrack_();
    if (audioOnlyTrack) {
      this.addAudioOnlyButton_(audioOnlyTrack, abrEnabled);
    }

    return tracks.length + (audioOnlyTrack ? 1 : 0);
  }

  /**
   * @param {!shaka.extern.Track} track
   * @param {boolean} abrEnabled
   * @private
   */
  addAudioOnlyButton_(track, abrEnabled) {
    const button = shaka.util.Dom.createButton();
    // ARIA: single-select menu item
    button.setAttribute('role', 'menuitemradio');
    button.setAttribute('aria-checked', 'false');
    button.classList.add('explicit-resolution');
    button.classList.add('shaka-audio-only-button');
    this.eventManager.listen(button, 'click',
        () => this.onTrackSelected_(track));

    const span = shaka.util.Dom.createHTMLElement('span');
    span.textContent =
        this.localization.resolve(shaka.ui.Locales.Ids.AUDIO_ONLY);
    button.appendChild(span);

    if (!abrEnabled && track.active) {
      button.appendChild(shaka.ui.Utils.checkmarkIcon());
      shaka.ui.Utils.setChosenItem(button, span);
      this.currentSelection.textContent = span.textContent;
    }
    this.menu.appendChild(button);
  }

  /**
   * Gets the audio-only variant to offer along with the resolutions, i.e. the
   * one playing, or the best one with the current audio language and label.
   *
   * @return {?shaka.extern.Track}
   * @private
   */
  getAudioOnlyTrack_() {
    if (this.player.getLoadMode() == shaka.Player.LoadMode.SRC_EQUALS ||
        this.player.isRemotePlayback()) {
      return null;
    }
    const tracks = this.player.getVariantTracks() || [];
    const active = tracks.find((t) => t.active);
    if (!active) {
      return null;
    }
    if (active.videoId == null) {
      return active;
    }
    let best = null;
    for (const track of tracks) {
      if (track.videoId != null || track.language != active.language ||
          track.label != active.label) {
        continue;
      }
      if (!best || track.bandwidth > best.bandwidth) {
        best = track;
      }
    }
    return best;
  }

  /**
   * @param {!shaka.extern.VideoTrack} track
   * @param {!Array<!shaka.extern.VideoTrack>} tracks
   * @return {string}
   * @private
   */
  getResolutionLabel_(track, tracks) {
    const height = this.getResolutionHeight_(
        track.width, track.height, track.pixelAspectRatio);
    let text = height + this.getResolutionSuffix_();
    const frameRates = new Set();
    for (const item of tracks) {
      if (item.frameRate) {
        frameRates.add(Math.round(item.frameRate));
      }
    }
    if (frameRates.size > 1) {
      const roundedFrameRate = Math.round(track.frameRate || 0);
      if (roundedFrameRate > 30) {
        text += roundedFrameRate;
      }
    }
    if (this.isDolbyVision_(track)) {
      text += ' Dolby Vision';
    } else if (track.hdr == 'PQ' || track.hdr == 'HLG') {
      text += ' HDR';
    }
    if (this.isLCEVC_(track)) {
      text += ' LCEVC';
    }
    const videoLayout = track.videoLayout || '';
    if (videoLayout.includes('CH-STEREO')) {
      text += ' 3D';
    }
    const basicResolutionComparison = (firstTrack, secondTrack) => {
      return firstTrack != secondTrack &&
          firstTrack.height == secondTrack.height &&
          firstTrack.hdr == secondTrack.hdr &&
          this.isDolbyVision_(firstTrack) == this.isDolbyVision_(secondTrack) &&
          this.isLCEVC_(firstTrack) == this.isLCEVC_(secondTrack) &&
          Math.round(firstTrack.frameRate || 0) ==
          Math.round(secondTrack.frameRate || 0);
    };
    const hasDuplicateResolution = tracks.some((otherTrack) => {
      return basicResolutionComparison(track, otherTrack);
    });
    if (hasDuplicateResolution) {
      const hasDuplicateBandwidth = tracks.some((otherTrack) => {
        return basicResolutionComparison(track, otherTrack) &&
            otherTrack.bandwidth == track.bandwidth;
      });
      if (!hasDuplicateBandwidth) {
        text += ' (' + this.getTextFromBandwidth_(track.bandwidth) + ')';
      }

      if (this.controls.getConfig().showVideoCodec) {
        const hasDuplicateCodec = tracks.some((otherTrack) => {
          return basicResolutionComparison(track, otherTrack) &&
              this.getVideoCodecName_(otherTrack.codecs) !=
              this.getVideoCodecName_(track.codecs);
        });
        if (hasDuplicateCodec) {
          text += this.getVideoCodecName_(track.codecs);
        }
      }
    }
    return text;
  }

  /**
   * @param {!shaka.extern.VideoTrack} track
   * @return {boolean}
   * @private
   */
  isDolbyVision_(track) {
    if (!track.codecs) {
      return false;
    }
    const codec = shaka.util.MimeUtils.getNormalizedCodec(track.codecs);
    return codec.startsWith('dovi-');
  }

  /**
   * @param {!shaka.extern.VideoTrack} track
   * @return {boolean}
   * @private
   */
  isLCEVC_(track) {
    if (!track.codecs) {
      return false;
    }
    const codec = shaka.util.MimeUtils.getNormalizedCodec(track.codecs);
    return codec.startsWith('lcevc');
  }

  /**
   * @param {?string} codecs
   * @return {string}
   * @private
   */
  getVideoCodecName_(codecs) {
    let name = '';
    if (codecs) {
      const codec = shaka.util.MimeUtils.getNormalizedCodec(codecs);
      name = codec.toUpperCase();
    }
    return name ? ' ' + name : name;
  }

  /**
   * @param {!shaka.extern.Track} track
   * @param {!Array<!shaka.extern.Track>} tracks
   * @return {string}
   * @private
   */
  getQualityLabel_(track, tracks) {
    let text = this.getTextFromBandwidth_(track.bandwidth);
    if (this.controls.getConfig().showAudioCodec) {
      const getCodecName = (codecs) => {
        let name = '';
        if (codecs) {
          const codec = shaka.util.MimeUtils.getNormalizedCodec(codecs);
          name = codec.toUpperCase();
        }
        return name ? ' ' + name : name;
      };
      const hasDuplicateCodec = tracks.some((otherTrack) => {
        return getCodecName(otherTrack.codecs) != getCodecName(track.codecs);
      });
      if (hasDuplicateCodec) {
        text += getCodecName(track.codecs);
      }
    }
    return text;
  }

  /**
   * @param {number} bandwidth
   * @return {string}
   * @private
   */
  getTextFromBandwidth_(bandwidth) {
    if (bandwidth >= 1e6) {
      return (bandwidth / 1e6).toFixed(1).replace('.0', '') + ' Mbps';
    } else {
      return Math.floor(bandwidth / 1e3) + ' Kbps';
    }
  }

  /**
   * @param {!shaka.extern.VideoTrack} track
   * @private
   */
  onVideoTrackSelected_(track) {
    // Disable abr manager before changing tracks.
    const config = {abr: {enabled: false}};
    this.player.configure(config);
    const clearBuffer = this.controls.getConfig().clearBufferOnQualityChange;
    this.player.selectVideoTrack(track, clearBuffer);
  }

  /**
   * @param {!shaka.extern.Track} track
   * @private
   */
  onTrackSelected_(track) {
    // Disable abr manager before changing tracks.
    const config = {abr: {enabled: false}};
    this.player.configure(config);
    const clearBuffer = this.controls.getConfig().clearBufferOnQualityChange;
    this.player.selectVariantTrack(track, clearBuffer);
  }

  /** @override */
  updateLocalizedStrings() {
    const LocIds = shaka.ui.Locales.Ids;
    const locId = this.player.isAudioOnly() ?
        LocIds.QUALITY : LocIds.RESOLUTION;

    this.backButton.ariaLabel = this.localization.resolve(LocIds.BACK);

    const label = this.localization.resolve(locId);
    this.button.ariaLabel = label;
    this.nameSpan.textContent = label;
    this.backSpan.textContent = label;

    this.abrOnSpan_.textContent =
        this.localization.resolve(LocIds.AUTO_QUALITY);

    if (this.player.getConfiguration().abr.enabled) {
      this.currentSelection.textContent =
          this.localization.resolve(shaka.ui.Locales.Ids.AUTO_QUALITY);
    }
  }

  /** @override */
  checkAvailability() {
    this.updateSelection_();
    this.updateLabels_();
  }
};


/**
 * @implements {shaka.extern.IUIElement.Factory}
 * @final
 */
shaka.ui.ResolutionSelection.Factory = class {
  /** @override */
  create(rootElement, controls) {
    return new shaka.ui.ResolutionSelection(rootElement, controls);
  }
};

/**
 * @private
 * @const
 */
shaka.ui.ResolutionSelection.factory_ =
  new shaka.ui.ResolutionSelection.Factory();

shaka.ui.OverflowMenu.registerElement(
    'quality', shaka.ui.ResolutionSelection.factory_);

shaka.ui.Controls.registerElement(
    'quality', shaka.ui.ResolutionSelection.factory_);
