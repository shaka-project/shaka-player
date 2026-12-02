/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ui.SeekBar');

goog.require('shaka.ads.Utils');
goog.require('shaka.net.NetworkingEngine');
goog.require('shaka.net.NetworkingUtils');
goog.require('shaka.ui.Locales');
goog.require('shaka.ui.RangeElement');
goog.require('shaka.ui.Utils');
goog.require('shaka.util.Dom');
goog.require('shaka.util.Error');
goog.require('shaka.util.Timer');
goog.requireType('shaka.ui.Controls');


/**
 * @extends {shaka.ui.RangeElement}
 * @implements {shaka.extern.IUISeekBar}
 * @final
 * @export
 */
shaka.ui.SeekBar = class extends shaka.ui.RangeElement {
  /**
   * @param {!HTMLElement} parent
   * @param {!shaka.ui.Controls} controls
   */
  constructor(parent, controls) {
    super(parent, controls,
        [
          'shaka-seek-bar-container',
        ],
        [
          'shaka-seek-bar',
          'shaka-no-propagation',
          'shaka-show-controls-on-mouse-over',
        ]);

    /** @private {!HTMLElement} */
    this.adMarkerContainer_ = shaka.util.Dom.createHTMLElement('div');
    this.adMarkerContainer_.classList.add('shaka-ad-markers');
    // Insert the ad markers container as a first child for proper
    // positioning.
    this.container.insertBefore(
        this.adMarkerContainer_, this.container.childNodes[0]);

    /** @private {!HTMLElement} */
    this.chapterMarkerContainer_ = shaka.util.Dom.createHTMLElement('div');
    this.chapterMarkerContainer_.classList.add('shaka-chapter-markers');
    this.container.insertBefore(
        this.chapterMarkerContainer_, this.container.childNodes[0]);

    /** @private {!shaka.extern.UIConfiguration} */
    this.config_ = this.controls.getConfig();

    /**
     * This timer is used to introduce a delay between the user scrubbing across
     * the seek bar and the seek being sent to the player.
     *
     * @private {shaka.util.Timer}
     */
    this.seekTimer_ = new shaka.util.Timer(() => {
      let newCurrentTime = this.getValue();
      if (!this.player.isDynamic()) {
        if (newCurrentTime == this.video.duration) {
          newCurrentTime -= 0.001;
        }
      }
      this.video.currentTime = newCurrentTime;
      this.controls.hideContextMenus();
      this.controls.hideSettingsMenus();
      this.update();
    });


    /**
     * The timer is activated for live content and checks if
     * new ad breaks need to be marked in the current seek range.
     *
     * @private {shaka.util.Timer}
     */
    this.adBreaksTimer_ = new shaka.util.Timer(() => {
      this.markAdBreaks_();
    });

    /** @private {shaka.util.Timer} */
    this.chaptersTimer_ = new shaka.util.Timer(() => {
      this.markChapters_();
    });

    /** @private {ResizeObserver} */
    this.resizeObserver_ = null;

    /**
     * True if the browser supports clamp(), which lets us position the
     * thumbnail container without measuring it. Our legacy build still
     * targets browsers that do not.
     *
     * @private {boolean}
     */
    this.canClampInCss_ = !!(window.CSS && window.CSS.supports &&
        window.CSS.supports('transform',
            'translateX(clamp(0px, calc(0px - 50%), calc(0px - 100%)))'));

    /**
     * When user is scrubbing the seek bar - we should pause the video - see
     * https://github.com/google/shaka-player/pull/2898#issuecomment-705229215
     * but will conditionally pause or play the video after scrubbing
     * depending on its previous state
     *
     * @private {boolean}
     */
    this.wasPlaying_ = false;


    /** @private {!HTMLElement} */
    this.thumbnailContainer_ = shaka.util.Dom.createHTMLElement('div');
    this.thumbnailContainer_.classList.add(
        'shaka-player-ui-thumbnail-container');

    /** @private {!HTMLElement} */
    this.thumbnailImageContainer_ = shaka.util.Dom.createHTMLElement('div');
    this.thumbnailImageContainer_.classList.add(
        'shaka-player-ui-thumbnail-image-container');

    /** @private {!HTMLImageElement} */
    this.thumbnailImage_ = /** @type {!HTMLImageElement} */ (
      shaka.util.Dom.createHTMLElement('img'));
    this.thumbnailImage_.classList.add('shaka-player-ui-thumbnail-image');
    this.thumbnailImage_.draggable = false;
    this.thumbnailImageContainer_.appendChild(this.thumbnailImage_);

    /** @private {!HTMLElement} */
    this.thumbnailTimeContainer_ = shaka.util.Dom.createHTMLElement('div');
    this.thumbnailTimeContainer_.classList.add(
        'shaka-player-ui-thumbnail-time-container');

    /** @private {!HTMLElement} */
    this.thumbnailTime_ = shaka.util.Dom.createHTMLElement('div');
    this.thumbnailTime_.classList.add('shaka-player-ui-thumbnail-time');
    this.thumbnailTimeContainer_.appendChild(this.thumbnailTime_);

    this.thumbnailContainer_.appendChild(this.thumbnailImageContainer_);
    this.thumbnailContainer_.appendChild(this.thumbnailTimeContainer_);
    this.container.appendChild(this.thumbnailContainer_);

    /**
     * @private {?shaka.extern.Thumbnail}
     */
    this.lastThumbnail_ = null;

    /**
     * @private {?shaka.net.NetworkingEngine.PendingRequest}
     */
    this.lastThumbnailPendingRequest_ = null;

    /**
     * True if a finger is moving the bar.
     *
     * @private {boolean}
     */
    this.isMoving_ = false;

    /**
     * True if we have set video.currentTime after a seek interaction but the
     * video element has not yet fired the 'seeked' event. During this window
     * video.buffered still reflects the pre-seek state, so we must keep using
     * the "during-seek" buffer-painting logic to avoid a visible white-flash.
     *
     * @private {boolean}
     */
    this.isWaitingForSeek_ = false;

    /**
     * The timer is activated to hide the thumbnail.
     *
     * @private {shaka.util.Timer}
     */
    this.hideThumbnailTimer_ = new shaka.util.Timer(() => {
      this.hideThumbnailTimeContainer_();
    });

    /**
     * The value of the bar right before the last key press, used to tell
     * whether the key moved the playhead at all.
     *
     * @private {?number}
     */
    this.valueBeforeKeyPress_ = null;

    /**
     * The horizontal position of the pointer while it hovers over the bar, or
     * null when the preview is not following the pointer.  Live seek ranges
     * keep changing under a still pointer, so the preview has to be computed
     * again from it.
     *
     * @private {?number}
     */
    this.hoverClientX_ = null;

    /**
     * What the preview was last laid out for, so that refreshing it for a new
     * seek range can tell when nothing visible has changed.
     *
     * @private {string}
     */
    this.lastPreviewLayout_ = '';

    /**
     * The timer is activated to preview the position a key press has moved
     * the bar to.
     *
     * Which keys seek, and by how much, is up to Controls, which listens for
     * them on an ancestor of the bar and therefore runs after us. Waiting for
     * the event to be over lets us read the value it has just set instead of
     * repeating that decision here.
     *
     * @private {shaka.util.Timer}
     */
    this.showThumbnailTimer_ = new shaka.util.Timer(() => {
      const value = this.getValue();
      if (value == this.valueBeforeKeyPress_ ||
          this.controls.anySettingsMenusAreOpen()) {
        // The key did not seek.
        return;
      }
      this.hoverClientX_ = null;
      this.showThumbnailAtValue_(value);
      this.hideThumbnailTimer_.stop();
      this.hideThumbnailTimer_.tickAfter(
          shaka.ui.SeekBar.KEYBOARD_THUMBNAIL_TIMEOUT_);
    });

    /** @private {!Array<!shaka.extern.AdCuePoint>} */
    this.adCuePoints_ = [];

    this.eventManager.listen(this.bar, 'input', () => {
      this.controls.hideSettingsMenus();
    });

    shaka.ui.Utils.onForcedColorsChange(this.eventManager, () => {
      this.update();
      this.markAdBreaks_();
      this.markChapters_();
    });

    this.eventManager.listen(
        this.adManager, shaka.ads.Utils.AD_STARTED, () => {
          if (!this.shouldBeDisplayed_()) {
            shaka.ui.Utils.setDisplay(this.container, false);
          }
        });

    this.eventManager.listen(
        this.adManager, shaka.ads.Utils.AD_STOPPED, () => {
          if (this.shouldBeDisplayed_()) {
            shaka.ui.Utils.setDisplay(this.container, true);
          }
        });

    this.eventManager.listen(
        this.adManager, shaka.ads.Utils.CUEPOINTS_CHANGED, () => {
          this.adCuePoints_ = this.controls.getAdCuePoints();
          this.onAdCuePointsChanged_();
        });

    this.eventManager.listen(
        this.player, 'unloading', () => {
          this.adCuePoints_ = this.controls.getAdCuePoints();
          this.onAdCuePointsChanged_();
          if (this.lastThumbnailPendingRequest_) {
            this.lastThumbnailPendingRequest_.abort();
            this.lastThumbnailPendingRequest_ = null;
          }
          this.lastThumbnail_ = null;
          this.hoverClientX_ = null;
          this.hideThumbnailTimeContainer_();
        });

    // The preview follows a hovering mouse or pen.  A finger does not hover:
    // while it drags the bar, onChange() shows the preview, and onChangeEnd()
    // hides it.
    this.eventManager.listen(this.bar, 'pointermove', (e) => {
      const event = /** @type {!PointerEvent} */ (e);
      if (event.pointerType == 'touch') {
        return;
      }
      this.hoverClientX_ = event.clientX;
      if (this.controls.anySettingsMenusAreOpen()) {
        this.hideThumbnailTimeContainer_();
        return;
      }
      const value = this.getValueFromPosition(event.clientX);
      this.showThumbnailAtValue_(value);
    });

    this.eventManager.listen(this.container, 'pointerleave', (e) => {
      // A finger leaves when it is lifted.
      if (/** @type {!PointerEvent} */ (e).pointerType == 'touch') {
        return;
      }
      this.hoverClientX_ = null;
      this.hideThumbnailTimer_.stop();
      this.hideThumbnailTimer_.tickNow();
    });

    if (this.config_.enableSeekBarWheel) {
      // Seek through the same path as the keyboard controls.  The generic
      // range wheel handler only changes the bar and schedules a seek, allowing
      // playback updates to overwrite the value before that seek runs.
      this.eventManager.listen(this.container, 'wheel', (e) => {
        const event = /** @type {!WheelEvent} */ (e);
        if (event.ctrlKey || event.metaKey || !event.deltaY ||
            this.bar.disabled || !this.controls.isOpaque() ||
            !this.video.duration || !this.isShowing()) {
          return;
        }

        event.preventDefault();
        const range = this.player.seekRange();
        const currentTime = this.controls.isSeeking() ?
            this.getValue() : this.video.currentTime;
        const newTime = currentTime + (event.deltaY > 0 ? -1 : 1);
        this.controls.seekTo(
            Math.max(range.start, Math.min(range.end, newTime)), false);
      });
    }

    this.eventManager.listen(this.bar, 'keydown', () => {
      this.valueBeforeKeyPress_ = this.getValue();
      // We use tickAfter so that a timeout of 0 is programmed internally
      // and it is not executed immediately.
      this.showThumbnailTimer_.tickAfter(/* seconds= */ 0);
    });

    this.eventManager.listen(this.controls, 'chaptersupdated', () => {
      this.markChapters_();
      if (this.controls.getChapters().length > 0 && this.player.isDynamic()) {
        this.chaptersTimer_.tickEvery(/* seconds= */ 0.25);
      }
    });

    // The chapter markers are positioned in absolute pixels, so they have
    // to be recomputed whenever the seek bar changes size (e.g. entering
    // or leaving fullscreen).
    // Use ResizeObserver if available, fallback to window resize event.
    if (window.ResizeObserver) {
      this.resizeObserver_ = new ResizeObserver(() => this.markChapters_());
      this.resizeObserver_.observe(this.bar);
    } else {
      // Fallback for older browsers.
      this.eventManager.listen(window, 'resize', () => this.markChapters_());
    }

    // When the browser finishes seeking, video.buffered is finally updated.
    // Clear the post-seek flag and repaint so the bar reflects the real
    // buffered state without any delay.
    this.eventManager.listen(this.video, 'seeked', () => {
      if (this.isWaitingForSeek_) {
        this.isWaitingForSeek_ = false;
        this.update();
      }
    });

    // Initialize seek state and label.
    this.setValue(this.video.currentTime);
    this.update();
    this.updateLocalizedStrings();

    if (this.ad) {
      // There was already an ad.
      shaka.ui.Utils.setDisplay(this.container, false);
    }
  }

  /** @override */
  release() {
    this.seekTimer_?.stop();
    this.seekTimer_ = null;
    this.adBreaksTimer_?.stop();
    this.adBreaksTimer_ = null;
    this.chaptersTimer_?.stop();
    this.chaptersTimer_ = null;
    this.hideThumbnailTimer_?.stop();
    this.hideThumbnailTimer_ = null;
    this.showThumbnailTimer_?.stop();
    this.showThumbnailTimer_ = null;
    this.resizeObserver_?.disconnect();
    this.resizeObserver_ = null;

    super.release();
  }

  /**
   * Called by the base class when user interaction with the input element
   * begins.
   *
   * @param {boolean=} fromTouchEvent True if a finger drives the bar.
   * @override
   */
  onChangeStart(fromTouchEvent = false) {
    this.wasPlaying_ = !this.video.paused;
    this.controls.setSeeking(true);
    this.video.pause();
    this.isMoving_ = fromTouchEvent;
  }

  /**
   * Update the video element's state to match the input element's state.
   * Called by the base class when the input element changes.
   *
   * @override
   */
  onChange() {
    if (!this.video.duration) {
      // Can't seek yet.  Ignore.
      return;
    }

    // Update the UI right away.
    this.update();

    // We want to wait until the user has stopped moving the seek bar for a
    // little bit to reduce the number of times we ask the player to seek.
    //
    // To do this, we will start a timer that will fire in a little bit, but if
    // we see another seek bar change, we will cancel that timer and re-start
    // it.
    //
    // Calling |start| on an already pending timer will cancel the old request
    // and start the new one.
    this.seekTimer_.tickAfter(/* seconds= */ 0.125);

    if (!this.controls.anySettingsMenusAreOpen()) {
      this.showThumbnailAtValue_(this.getValue());
    } else {
      this.hideThumbnailTimeContainer_();
    }
  }

  /**
   * Called by the base class when user interaction with the input element
   * ends.
   *
   * @override
   */
  onChangeEnd() {
    // They just let go of the seek bar, so cancel the timer and manually
    // call the event so that we can respond immediately.
    this.seekTimer_.tickNow();

    // video.buffered is not updated synchronously after setting
    // video.currentTime, so keep the "during-seek" painting logic active
    // until the 'seeked' event confirms the browser has caught up.
    this.isWaitingForSeek_ = true;

    this.controls.setSeeking(false);

    if (this.wasPlaying_) {
      // The caller may pause the video right after this, e.g. when a play/pause
      // shortcut ends the interaction, which rejects this promise.  That is not
      // an error we need to report.
      this.video.play();
    }

    if (this.isMoving_) {
      this.isMoving_ = false;
      this.hideThumbnailTimer_.stop();
      this.hideThumbnailTimer_.tickAfter(/* seconds= */ 0.25);
    }
  }

  /**
   * @override
   */
  isShowing() {
    // It is showing by default, so it is hidden if shaka-hidden is in the list.
    return !this.container.classList.contains('shaka-hidden');
  }

  /**
   * Returns the range of buffered that contains 'time', or null if it does
   * not exist.
   *
   * @param {number} time
   * @return {?{start:number, end:number}}
   * @private
   */
  getBufferedRangeForTime_(time) {
    const buffered = this.video.buffered;
    for (let i = 0; i < buffered.length; i++) {
      const start = buffered.start(i);
      const end = buffered.end(i);
      if (time >= start && time <= end) {
        return {start, end};
      }
    }
    return null;
  }

  /**
   * @override
   */
  update() {
    const colors = this.getColors_();
    const currentTime = this.getValue();
    const bufferedLength = this.video.buffered.length;
    let bufferedStart = 0;
    let bufferedEnd = 0;

    if (bufferedLength) {
      if (this.controls.isSeeking() || this.isWaitingForSeek_) {
        // While the user drags, only paint the range that actually contains
        // the target position (if it exists).
        const r = this.getBufferedRangeForTime_(currentTime);
        if (r) {
          bufferedStart = r.start;
          bufferedEnd = r.end;
        } else {
          // Non-preloaded area: we do not buffered paint beyond the playhead.
          bufferedStart = currentTime;
          bufferedEnd = currentTime;
        }
      } else {
        bufferedStart = this.video.buffered.start(0);
        bufferedEnd = this.video.buffered.end(bufferedLength - 1);
      }
    }


    const seekRange = this.player.seekRange();
    const seekRangeSize = seekRange.end - seekRange.start;

    const rangeChanged = seekRange.start != this.getMin() ||
        seekRange.end != this.getMax();
    this.setRange(seekRange.start, seekRange.end);
    if (rangeChanged) {
      this.refreshThumbnail_();
    }
    this.updateValueText_(seekRange);

    if (!this.shouldBeDisplayed_()) {
      shaka.ui.Utils.setDisplay(this.container, false);
    } else {
      shaka.ui.Utils.setDisplay(this.container, true);
      const clampedBufferStart = Math.max(bufferedStart, seekRange.start);
      const clampedBufferEnd = Math.min(bufferedEnd, seekRange.end);
      const clampedCurrentTime = Math.min(
          Math.max(currentTime, seekRange.start),
          seekRange.end);

      const bufferStartDistance = clampedBufferStart - seekRange.start;
      const bufferEndDistance = clampedBufferEnd - seekRange.start;
      const playheadDistance = clampedCurrentTime - seekRange.start;

      // NOTE: the fallback to zero eliminates NaN.
      const bufferStartFraction = (bufferStartDistance / seekRangeSize) || 0;
      const bufferEndFraction = (bufferEndDistance / seekRangeSize) || 0;
      const playheadFraction = (playheadDistance / seekRangeSize) || 0;

      const unbufferedColor =
          this.config_.showUnbufferedStart ? colors.base : colors.played;

      const gradient = [
        'to right',
        this.makeColor_(unbufferedColor, bufferStartFraction),
        this.makeColor_(colors.played, bufferStartFraction),
        this.makeColor_(colors.played, playheadFraction),
        this.makeColor_(colors.buffered, playheadFraction),
        this.makeColor_(colors.buffered, bufferEndFraction),
        this.makeColor_(colors.base, bufferEndFraction),
      ];
      this.container.style.background =
          `linear-gradient(${gradient.join(',')})`;
    }
  }

  /**
   * @private
   */
  markAdBreaks_() {
    if (!this.adCuePoints_.length) {
      this.adMarkerContainer_.style.background = 'transparent';
      this.adBreaksTimer_.stop();
      return;
    }

    const seekRange = this.player.seekRange();
    const seekRangeSize = seekRange.end - seekRange.start;
    const rects = [];
    const adBreakColor = this.getColors_().adBreaks;
    let postRollAd = false;
    for (const point of this.adCuePoints_) {
      // Post-roll ads are marked as starting at -1 in CS IMA ads.
      if (point.start == -1 && !point.end) {
        postRollAd = true;
        continue;
      }
      // Filter point within the seek range. For points with no endpoint
      // (client side ads) check that the start point is within range.
      if ((!point.end && point.start >= seekRange.start) ||
          (typeof point.end == 'number' && point.end > seekRange.start)) {
        const startDist =
            Math.max(point.start, seekRange.start) - seekRange.start;
        const startFrac = (startDist / seekRangeSize) || 0;
        // For points with no endpoint assume a 1% length: not too much,
        // but enough to be visible on the timeline.
        let endFrac = startFrac + 0.01;
        if (point.end) {
          const endDist = point.end - seekRange.start;
          endFrac = (endDist / seekRangeSize) || 0;
        }

        rects.push({
          position: (startFrac * 100) + '%',
          width: ((endFrac - startFrac) * 100) + '%',
        });
      }
    }

    if (postRollAd) {
      rects.push({position: '99%', width: '1%'});
    }
    this.adMarkerContainer_.style.background =
            this.buildLayeredBackground_(rects, adBreakColor);
  }

  /**
   * @private
   */
  markChapters_() {
    const color = this.getColors_().chapters;

    const chapters = this.controls.getChapters();

    if (!chapters.length || !color || color === 'transparent') {
      this.chapterMarkerContainer_.style.background = 'transparent';
      this.chaptersTimer_?.stop();
      return;
    }

    const seekRange = this.player.seekRange();
    const seekRangeSize = seekRange.end - seekRange.start;
    const minSeekBarWindow =
        shaka.ui.SeekBar.MIN_SEEK_WINDOW_TO_SHOW_SEEKBAR_;
    if (seekRangeSize < minSeekBarWindow) {
      if (seekRangeSize <= 0) {
        this.chaptersTimer_.tickAfter(/* seconds= */ 0.1);
        return;
      }
      this.chapterMarkerContainer_.style.background = 'transparent';
      this.chaptersTimer_?.stop();
      return;
    }

    /** @type {!Set<number>} */
    const points = new Set();

    for (const chapter of chapters) {
      if (chapter.startTime < seekRange.start ||
          chapter.startTime > seekRange.end) {
        continue;
      }
      if (chapter.startTime > seekRange.start) {
        points.add(chapter.startTime);
      }
      // We use minus 1 to avoid inaccuracies
      if (chapter.endTime && chapter.endTime < (seekRange.end - 1)) {
        points.add(chapter.endTime);
      }
    }

    if (!points.size) {
      this.chapterMarkerContainer_.style.background = 'transparent';
      this.chaptersTimer_?.stop();
      return;
    }

    // Align each marker with the playhead thumb rather than the raw seek-bar
    // edges. The thumb is centered within (width - thumbSize), so a naive
    // (time / range) * 100% placement drifts away from where the thumb sits.
    const markWidth = 2;
    const rects = [];
    for (const point of Array.from(points).sort((a, b) => a - b)) {
      const pixelCenter = this.getThumbCenterPixel_(point);
      if (pixelCenter == null) {
        // The bar has no size yet.  Try again shortly.
        this.chaptersTimer_.tickAfter(/* seconds= */ 0.1);
        return;
      }
      rects.push({
        position: (pixelCenter - markWidth / 2) + 'px',
        width: markWidth + 'px',
      });
    }

    this.chapterMarkerContainer_.style.background =
            this.buildLayeredBackground_(rects, color);
  }


  /**
   * In forced colors mode, the configured colors are replaced with system
   * colors, so that the seek bar follows the user's palette.  Markers stay
   * disabled if they are disabled in the configuration.
   *
   * @return {shaka.extern.UISeekBarColors}
   * @private
   */
  getColors_() {
    const colors = this.config_.seekBarColors;
    if (!shaka.ui.Utils.isForcedColorsActive()) {
      return colors;
    }
    // Markers are drawn as gaps in the track.
    const markerColor = (color) =>
      (!color || color === 'transparent') ? color : 'Canvas';
    return {
      base: 'GrayText',
      buffered: 'CanvasText',
      played: 'Highlight',
      adBreaks: markerColor(colors.adBreaks),
      chapters: markerColor(colors.chapters),
    };
  }

  /**
   * @param {string} color
   * @param {number} fraction
   * @return {string}
   * @private
   */
  makeColor_(color, fraction) {
    return `${color} ${fraction * 100}%`;
  }

  /**
   * @param {!Array<{position: string, width: string}>} rects
   * @param {string} color
   * @return {string}
   * @private
   */
  buildLayeredBackground_(rects, color) {
    if (!rects.length || !color || color === 'transparent') {
      return 'transparent';
    }
    return rects
        .map(({position, width}) => {
          if (width.endsWith('%')) {
            // CSS background-position with percentages behaves
            // differently than absolute pixels. To avoid shifting
            // percentage-based markers, we use color stops.
            const start = parseFloat(position);
            const end = start + parseFloat(width);
            const p1 = `transparent ${start}%`;
            const p2 = `${color} ${start}%`;
            const p3 = `${color} ${end}%`;
            const p4 = `transparent ${end}%`;

            return `linear-gradient(to right, ${p1}, ${p2}, ${p3}, ` +
                   `${p4}) 0 0 / 100% 100% no-repeat`;
          }

          // Standard background positioning for absolute widths.
          return `linear-gradient(${color}, ${color}) ` +
                 `${position} / ${width} 100% no-repeat`;
        })
        .join(',');
  }


  /**
   * @private
   */
  onAdCuePointsChanged_() {
    const action = () => {
      this.markAdBreaks_();
      const seekRange = this.player.seekRange();
      const seekRangeSize = seekRange.end - seekRange.start;
      const minSeekBarWindow =
          shaka.ui.SeekBar.MIN_SEEK_WINDOW_TO_SHOW_SEEKBAR_;
      // Seek range keeps changing for live content and some of the known
      // ad breaks might not be in the seek range now, but get into
      // it later.
      // If we have a LIVE seekable content, keep checking for ad breaks
      // every second.
      if (this.player.isDynamic() && seekRangeSize > minSeekBarWindow) {
        this.adBreaksTimer_.tickEvery(/* seconds= */ 0.25);
      }
    };
    action();
    if (!this.player.isFullyLoaded()) {
      this.eventManager.listenOnce(this.player, 'loaded', action);
    }
  }


  /**
   * @return {boolean}
   * @private
   */
  shouldBeDisplayed_() {
    // The seek bar should be hidden when the seek window's too small or
    // there's an ad playing.
    const seekRange = this.player.seekRange();
    const seekRangeSize = seekRange.end - seekRange.start;

    if (this.player.isDynamic() &&
        (seekRangeSize < shaka.ui.SeekBar.MIN_SEEK_WINDOW_TO_SHOW_SEEKBAR_ ||
        !isFinite(seekRangeSize))) {
      return false;
    }

    return this.ad == null || !this.ad.isLinear();
  }

  /** @override */
  updateLocalizedStrings() {
    this.bar.ariaLabel = this.localization.resolve(shaka.ui.Locales.Ids.SEEK);
    this.updateValueText_(this.player.seekRange());
  }

  /**
   * Gives screen readers a spoken form of the position, e.g. "20 minutes,
   * 34 seconds of 45 minutes", instead of the raw number of seconds.  It is
   * left out where the browser can not put a duration into words.
   *
   * @param {{start: number, end: number}} seekRange
   * @private
   */
  updateValueText_(seekRange) {
    const LocIds = shaka.ui.Locales.Ids;
    const Utils = shaka.ui.Utils;
    const locales = Array.from(this.localization.getCurrentLocales());
    const seekRangeSize = seekRange.end - seekRange.start;
    const value = Math.min(
        Math.max(this.getValue(), seekRange.start), seekRange.end);

    let text = null;
    if (isFinite(seekRangeSize) && seekRangeSize > 0) {
      if (this.player.isDynamic()) {
        // Like the presentation time, count down from the live edge, and
        // consider it live when less than 1 second behind it.
        const behindLive = Math.floor(seekRange.end - value);
        const time = Utils.buildAccessibleTimeString(behindLive, locales);
        if (time != null) {
          text = behindLive >= 1 ?
              this.localization.resolve(LocIds.BEHIND_LIVE)
                  .replace('[TIME]', time) :
              this.localization.resolve(LocIds.LIVE);
        }
      } else {
        const currentTime = Utils.buildAccessibleTimeString(
            value - seekRange.start, locales);
        const duration = Utils.buildAccessibleTimeString(
            seekRangeSize, locales);
        if (currentTime != null && duration != null) {
          text = this.localization.resolve(LocIds.SEEK_BAR_VALUE_TEXT)
              .replace('[CURRENT_TIME]', currentTime)
              .replace('[DURATION]', duration);
        }
      }
    }

    // This runs on every time update; only touch the DOM on a change.
    if (text == null) {
      this.bar.removeAttribute('aria-valuetext');
    } else if (this.bar.getAttribute('aria-valuetext') != text) {
      this.bar.setAttribute('aria-valuetext', text);
    }
  }

  /**
   * Returns the offset, in pixels from the left edge of the seek bar, at
   * which the center of the playhead thumb sits for the given value. The
   * thumb travels within (width - thumbSize) rather than the full bar
   * width, so this differs from a naive (value / range) * width mapping.
   *
   * @param {number} value
   * @param {DOMRect=} barRect The bounding rect of the bar, when the caller
   *   has already measured it.
   * @return {?number} The pixel offset, or null if the bar has no size.
   * @private
   */
  getThumbCenterPixel_(value, barRect) {
    const rect = barRect || this.bar.getBoundingClientRect();
    const barMin = parseFloat(this.bar.min);
    const barMax = parseFloat(this.bar.max);
    if (rect.width <= 0 || barMax <= barMin) {
      return null;
    }
    const thumbSize = shaka.ui.SeekBar.THUMB_SIZE_PX_;
    return (value - barMin) / (barMax - barMin) * (rect.width - thumbSize) +
        thumbSize / 2;
  }

  /**
   * Snaps to a chapter start when the pointer is on the pixel that
   * contains its marker. When the content has more seconds than the seek
   * bar has pixels, chapter boundaries could otherwise be impossible to
   * hover or seek to precisely.
   *
   * @param {number} clientX
   * @return {number}
   * @override
   */
  getValueFromPosition(clientX) {
    const value = super.getValueFromPosition(clientX);
    const chapters = this.controls.getChapters();
    if (!chapters.length) {
      return value;
    }
    const rect = this.bar.getBoundingClientRect();
    const barMin = parseFloat(this.bar.min);
    const barMax = parseFloat(this.bar.max);
    let snappedValue = value;
    let bestDistance = shaka.ui.SeekBar.CHAPTER_SNAP_DISTANCE_PX_;
    for (const chapter of chapters) {
      if (chapter.startTime < barMin || chapter.startTime > barMax) {
        continue;
      }
      const pixelCenter = this.getThumbCenterPixel_(chapter.startTime, rect);
      if (pixelCenter == null) {
        return value;
      }
      const distance = Math.abs(clientX - (rect.left + pixelCenter));
      if (distance <= bestDistance) {
        bestDistance = distance;
        snappedValue = chapter.startTime;
      }
    }
    return snappedValue;
  }

  /**
   * @param {number} value
   * @param {boolean=} isRefresh
   * @private
   */
  showThumbnailAtValue_(value, isRefresh = false) {
    const position = this.getThumbCenterPixel_(value);
    if (position == null) {
      return;
    }
    this.showThumbnailAndTime_(position, value, isRefresh);
  }

  /**
   * @param {number} pixelPosition
   * @param {number} value
   * @param {boolean} isRefresh True when the preview is only being refreshed
   *   because the seek range changed.  The thumbnail is then reused while
   *   it still covers the value, and nothing is done at all when the preview
   *   would look the same.
   * @private
   */
  async showThumbnailAndTime_(pixelPosition, value, isRefresh) {
    if (value < 0) {
      value = 0;
    }
    // Read the layout before writing to the DOM below. Measuring afterwards
    // would force a synchronous layout on every pointer move.
    const barWidth = this.bar.offsetWidth;
    let isAdValue = false;
    if (this.adCuePoints_.length) {
      isAdValue = this.adCuePoints_.some((cuePoint) => {
        if (!cuePoint.end) {
          return false;
        }
        return value >= cuePoint.start && value <= cuePoint.end;
      });
    }

    const seekRange = this.player.seekRange();
    const playerValue = Math.max(Math.ceil(seekRange.start),
        Math.min(Math.floor(seekRange.end), value));
    let time;
    if (this.player.isDynamic()) {
      const totalSeconds = seekRange.end - value;
      if (totalSeconds < 1) {
        time = this.localization.resolve(shaka.ui.Locales.Ids.LIVE);
      } else {
        time = '-' + this.timeFormatter_(totalSeconds);
      }
    } else {
      time = this.timeFormatter_(value);
    }
    const chapter = this.getChapter_(value);
    if (chapter) {
      time += ' · ' + chapter.title;
    }

    const hasImageTracks = this.player.getImageTracks().length > 0;
    const hasChapterThumbnails = chapter && chapter.images.length > 0;
    const showImage = !isAdValue && (hasImageTracks || hasChapterThumbnails);

    const layout = [pixelPosition, barWidth, showImage, time].join();
    const lastThumbnail = this.lastThumbnail_;
    const keepThumbnail = isRefresh && (!showImage || (!!lastThumbnail &&
        playerValue >= lastThumbnail.startTime &&
        playerValue < lastThumbnail.startTime + lastThumbnail.duration));
    if (keepThumbnail && layout == this.lastPreviewLayout_) {
      return;
    }
    this.lastPreviewLayout_ = layout;
    this.thumbnailTime_.textContent = time;

    // The container reserves the width of a thumbnail, but when there is no
    // image to show, only the time is visible, centered inside that much wider
    // box.  Make the box hug the time in that case, so that the time itself,
    // and not the empty space around it, is what gets centered on the pointer
    // and clamped to the edges of the bar.
    // Size the image independently so the caption can make the preview wider.
    const thumbnailWidth = Math.max(150, barWidth * 0.15);
    const wasPortrait =
        this.thumbnailContainer_.classList.contains('portrait-thumbnail');
    this.thumbnailImageContainer_.style.width =
        (wasPortrait ? thumbnailWidth / 2 : thumbnailWidth) + 'px';
    this.thumbnailImageContainer_.style.display = showImage ? '' : 'none';
    this.thumbnailContainer_.classList.toggle('time-only', !showImage);

    // Anchor to the left edge: the width of the box hugging the time depends
    // on the space left to the right of it, so this keeps that width stable
    // wherever the pointer is.
    this.thumbnailContainer_.style.left = '0';
    if (this.canClampInCss_) {
      // Percentages in a translation resolve against the element's own width,
      // so the browser centers and clamps without us measuring anything.
      this.thumbnailContainer_.style.transform = 'translateX(clamp(0px, ' +
          'calc(' + pixelPosition + 'px - 50%), ' +
          'calc(' + barWidth + 'px - 100%)))';
    } else {
      const width = this.thumbnailContainer_.clientWidth;
      const leftPosition = Math.min(barWidth - width,
          Math.max(0, pixelPosition - (width / 2)));
      this.thumbnailContainer_.style.left = leftPosition + 'px';
    }
    this.thumbnailContainer_.style.visibility = 'visible';

    if (!showImage || keepThumbnail) {
      return;
    }

    // Set the thumbnail height before getting the thumbnail because the
    // operation may take some time.
    if (!this.thumbnailImageContainer_.style.height) {
      let aspectRatio = 16 / 9;
      const videoTrack = this.player.getVideoTracks().find((t) => t.active);
      if (videoTrack && videoTrack.width && videoTrack.height) {
        aspectRatio = videoTrack.width / videoTrack.height;
      }
      const height =
          Math.floor(this.thumbnailImageContainer_.clientWidth / aspectRatio);
      this.thumbnailImageContainer_.style.height = height + 'px';
    }

    let thumbnail;
    if (hasChapterThumbnails) {
      thumbnail = this.convertChapterToThumbnail_(chapter);
    }
    if (hasImageTracks) {
      thumbnail = await this.player.getThumbnails(
          /* trackId= */ null, playerValue) ?? thumbnail;
    }
    if (!thumbnail) {
      return;
    }
    const isPortrait = thumbnail.width < thumbnail.height;
    this.thumbnailContainer_.classList.toggle('portrait-thumbnail', isPortrait);
    this.thumbnailImageContainer_.style.width =
        (isPortrait ? thumbnailWidth / 2 : thumbnailWidth) + 'px';
    let uri = thumbnail.uris[0].split('#xywh=')[0];
    if (!this.lastThumbnail_ ||
        uri !== this.lastThumbnail_.uris[0].split('#xywh=')[0] ||
        thumbnail.startByte != this.lastThumbnail_.startByte ||
        thumbnail.endByte != this.lastThumbnail_.endByte) {
      this.lastThumbnail_ = thumbnail;
      if (this.lastThumbnailPendingRequest_) {
        this.lastThumbnailPendingRequest_.abort();
        this.lastThumbnailPendingRequest_ = null;
      }
      if (thumbnail.codecs == 'mjpg' || uri.startsWith('offline:')) {
        this.thumbnailImage_.src = shaka.ui.SeekBar.Transparent_Image_;
        try {
          const requestType = shaka.net.NetworkingEngine.RequestType.SEGMENT;
          const type =
              shaka.net.NetworkingEngine.AdvancedRequestType.MEDIA_SEGMENT;
          const request = shaka.net.NetworkingUtils.createSegmentRequest(
              thumbnail.uris,
              thumbnail.startByte,
              thumbnail.endByte,
              this.player.getConfiguration().streaming.retryParameters);
          this.lastThumbnailPendingRequest_ = this.player.getNetworkingEngine()
              .request(requestType, request, {type});
          const response = await this.lastThumbnailPendingRequest_.promise;
          this.lastThumbnailPendingRequest_ = null;
          uri = shaka.ui.Utils.getUriFromThumbnailResponse(thumbnail, response);
        } catch (error) {
          if (error.code == shaka.util.Error.Code.OPERATION_ABORTED) {
            return;
          }
          throw error;
        }
      }
      try {
        this.thumbnailImageContainer_.removeChild(this.thumbnailImage_);
      } catch (e) {
        // The image is not a child
      }
      this.thumbnailImage_ = /** @type {!HTMLImageElement} */ (
        shaka.util.Dom.createHTMLElement('img'));
      this.thumbnailImage_.alt = '';
      this.thumbnailImage_.classList.add('shaka-player-ui-thumbnail-image');
      this.thumbnailImage_.draggable = false;
      this.thumbnailImage_.src = uri;
      this.thumbnailImage_.onload = () => {
        if (uri.startsWith('blob:')) {
          URL.revokeObjectURL(uri);
        }
      };
      this.thumbnailImageContainer_.insertBefore(this.thumbnailImage_,
          this.thumbnailImageContainer_.firstChild);
    }
    const widthImageContainer = this.thumbnailImageContainer_.clientWidth;
    const scale = widthImageContainer / thumbnail.width;
    if (thumbnail.imageHeight) {
      this.thumbnailImage_.height = thumbnail.imageHeight;
    } else if (!thumbnail.sprite) {
      this.thumbnailImage_.style.height = '100%';
      this.thumbnailImage_.style.objectFit = 'contain';
    }
    if (thumbnail.imageWidth) {
      this.thumbnailImage_.width = thumbnail.imageWidth;
    } else if (!thumbnail.sprite) {
      this.thumbnailImage_.style.width = '100%';
      this.thumbnailImage_.style.objectFit = 'contain';
    }
    if (!isNaN(scale) && isFinite(scale)) {
      this.thumbnailImage_.style.left =
          '-' + scale * thumbnail.positionX + 'px';
      this.thumbnailImage_.style.top =
          '-' + scale * thumbnail.positionY + 'px';
      this.thumbnailImage_.style.transform = 'scale(' + scale + ')';
      this.thumbnailImage_.style.transformOrigin = 'left top';
    }
    // Update container height
    const finalHeight =
        Math.floor(widthImageContainer * thumbnail.height / thumbnail.width);
    if (!isNaN(finalHeight) && isFinite(finalHeight)) {
      this.thumbnailImageContainer_.style.height = finalHeight + 'px';
    }
  }


  /**
   * Shows the preview again for the current seek range, if it is visible.
   * In live content the range keeps moving, which changes both the time under
   * a still pointer and the position of a fixed value.
   *
   * @private
   */
  refreshThumbnail_() {
    if (this.thumbnailContainer_.style.visibility != 'visible' ||
        this.controls.anySettingsMenusAreOpen()) {
      return;
    }
    if (this.hoverClientX_ != null && !this.controls.isSeeking()) {
      this.showThumbnailAtValue_(
          this.getValueFromPosition(this.hoverClientX_), /* isRefresh= */ true);
    } else {
      // Dragging or a keyboard seek: the preview follows the bar value.
      this.showThumbnailAtValue_(this.getValue(), /* isRefresh= */ true);
    }
  }

  /**
   * @private
   */
  hideThumbnailTimeContainer_() {
    this.thumbnailContainer_.style.visibility = 'hidden';
  }


  /**
   * @param {number} totalSeconds
   * @private
   */
  timeFormatter_(totalSeconds) {
    return shaka.ui.Utils.buildTimeString(totalSeconds, totalSeconds >= 3600);
  }


  /**
   * @param {number} totalSeconds
   * @return {?shaka.extern.Chapter}
   * @private
   */
  getChapter_(totalSeconds) {
    const chapters = this.controls.getChapters();
    for (let i = 0; i < chapters.length; i++) {
      const chapter = chapters[i];
      const isLast = i === chapters.length - 1;
      if (chapter.startTime <= totalSeconds &&
          (chapter.endTime > totalSeconds ||
          (isLast && totalSeconds >= chapter.endTime))) {
        return chapter;
      }
    }
    return null;
  }


  /**
   * @param {?shaka.extern.Chapter} chapter
   * @return {?shaka.extern.Thumbnail}
   * @private
   */
  convertChapterToThumbnail_(chapter) {
    if (!chapter || !chapter.images.length) {
      return null;
    }
    const image = chapter.images[0];
    /** @type {shaka.extern.Thumbnail} */
    const thumbnail = {
      segment: null,
      imageHeight: image.height || 0,
      imageWidth: image.width || 0,
      height: image.height || 0,
      positionX: 0,
      positionY: 0,
      startTime: chapter.startTime,
      duration: chapter.endTime - chapter.startTime,
      uris: [image.url],
      startByte: 0,
      endByte: null,
      width: image.width || 0,
      sprite: false,
      mimeType: '',
      codecs: '',
    };
    return thumbnail;
  }
};


/**
 * @const {string}
 * @private
 */
shaka.ui.SeekBar.Transparent_Image_ =
    'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>';


/**
 * @const {number}
 * @private
 */
shaka.ui.SeekBar.MIN_SEEK_WINDOW_TO_SHOW_SEEKBAR_ = 5; // seconds


/**
 * The width, in pixels, of the seek bar thumb. This is the value of the
 * "thumb-size" variable in range_elements.less. Note: for everything to
 * work, this value has to be synchronized with the one in the stylesheet.
 *
 * @const {number}
 * @private
 */
shaka.ui.SeekBar.THUMB_SIZE_PX_ = 12;


/**
 * @const {number}
 * @private
 */
shaka.ui.SeekBar.KEYBOARD_THUMBNAIL_TIMEOUT_ = 1;


/**
 * The maximum distance, in pixels, between the pointer and a chapter
 * start marker at which the seek bar snaps to the chapter start time.
 * Half a pixel means that only the pixel that contains the marker snaps,
 * so the timestamps next to a boundary stay reachable too.
 *
 * @const {number}
 * @private
 */
shaka.ui.SeekBar.CHAPTER_SNAP_DISTANCE_PX_ = 0.5;


/**
 * @implements {shaka.extern.IUISeekBar.Factory}
 * @export
 */

shaka.ui.SeekBar.Factory = class {
  /**
   * Creates a shaka.ui.SeekBar. Use this factory to register the default
   * SeekBar when needed
   *
   * @override
   */
  create(rootElement, controls) {
    return new shaka.ui.SeekBar(rootElement, controls);
  }
};
