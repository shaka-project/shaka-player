/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

goog.provide('shaka.media.GapJumpingController');
goog.provide('shaka.media.StallDetector');
goog.provide('shaka.media.StallDetector.Implementation');
goog.provide('shaka.media.StallDetector.MediaElementImplementation');

goog.require('shaka.log');
goog.require('shaka.media.PresentationTimeline');
goog.require('shaka.media.TimeRangesUtils');
goog.require('shaka.util.EventManager');
goog.require('shaka.util.FakeEvent');
goog.require('shaka.util.IReleasable');
goog.require('shaka.util.Timer');


/**
 * GapJumpingController handles jumping gaps that appear within the content.
 * This will only jump gaps between two buffered ranges, so we should not have
 * to worry about the availability window.
 *
 * @implements {shaka.util.IReleasable}
 */
shaka.media.GapJumpingController = class {
  /**
   * @param {!HTMLMediaElement} video
   * @param {!shaka.media.PresentationTimeline} timeline
   * @param {shaka.extern.StreamingConfiguration} config
   * @param {function(!Event)} onEvent
   *     Called when an event is raised to be sent to the application.
   * @param {(function():number)=} getPlaybackRate
   *     Returns the current playback rate.  A negative value means the content
   *     is being played in reverse (during reverse trick play the media
   *     element's playbackRate is 0, so this is the only source of direction).
   * @param {function():!Array<{start: number, end: number}>=} getSkipRanges
   *     Returns the active skip ranges (see shaka.Player#addSkipRange).  A gap
   *     created by one is jumped only once the playhead reaches its edge, so no
   *     content leading into the range is skipped.
   */
  constructor(video, timeline, config, onEvent, getPlaybackRate,
      getSkipRanges) {
    /** @private {?function(!Event)} */
    this.onEvent_ = onEvent;

    /** @private {function():number} */
    this.getPlaybackRate_ = getPlaybackRate || (() => video.playbackRate);

    /** @private {function():!Array<{start: number, end: number}>} */
    this.getSkipRanges_ = getSkipRanges || (() => []);

    /** @private {HTMLMediaElement} */
    this.video_ = video;

    /** @private {?shaka.media.PresentationTimeline} */
    this.timeline_ = timeline;

    /** @private {?shaka.extern.StreamingConfiguration} */
    this.config_ = config;

    /** @private {shaka.util.EventManager} */
    this.eventManager_ = new shaka.util.EventManager();

    /** @private {boolean} */
    this.started_ = false;

    /** @private {boolean} */
    this.seekingEventReceived_ = false;

    /** @private {number} */
    this.startTime_ = 0;

    /** @private {boolean} */
    this.isJumpingGap_ = false;

    /** @private {number} */
    this.gapsJumped_ = 0;

    /** @private {number} */
    this.stallsDetected_ = 0;

    const onStallDetected = () => {
      this.stallsDetected_++;
      onEvent(new shaka.util.FakeEvent(
          shaka.util.FakeEvent.EventName.StallDetected));
    };

    /**
     * The stall detector tries to keep the playhead moving forward. It is
     * managed by the gap-jumping controller to avoid conflicts. On some
     * platforms, the stall detector is not wanted, so it may be null.
     *
     * @private {shaka.media.StallDetector}
     */
    this.stallDetector_ =
        shaka.media.StallDetector.create(
            video, config, () => this.getPlaybackRate_(), onStallDetected);

    /** @private {boolean} */
    this.hadSegmentAppended_ = false;

    this.eventManager_.listen(video, 'waiting', () => this.onPollGapJump_());

    /**
     * We can't trust |readyState| or 'waiting' events on all platforms. To make
     * up for this, we poll the current time. If we think we are in a gap, jump
     * out of it.
     *
     * See: https://bit.ly/2McuXxm and https://bit.ly/2K5xmJO
     *
     * @private {?shaka.util.Timer}
     */
    this.gapJumpTimer_ = new shaka.util.Timer(() => {
      this.onPollGapJump_();
    }).tickEvery(this.config_.gapJumpTimerTime);
  }


  /** @override */
  release() {
    if (this.eventManager_) {
      this.eventManager_.release();
      this.eventManager_ = null;
    }

    if (this.gapJumpTimer_ != null) {
      this.gapJumpTimer_.stop();
      this.gapJumpTimer_ = null;
    }

    if (this.stallDetector_) {
      this.stallDetector_.release();
      this.stallDetector_ = null;
    }

    this.onEvent_ = null;
    this.timeline_ = null;
    this.video_ = null;
  }


  /**
   * Called when a segment is appended by StreamingEngine, but not when a clear
   * is pending. This means StreamingEngine will continue buffering forward from
   * what is buffered.  So we know about any gaps before the start.
   */
  onSegmentAppended() {
    this.hadSegmentAppended_ = true;
    if (this.gapJumpTimer_) {
      this.gapJumpTimer_.tickEvery(this.config_.gapJumpTimerTime);
    }
    this.onPollGapJump_();
  }

  /**
   * Called when playback has started and the video element is
   * listening for seeks.
   *
   * @param {number} startTime
   */
  onStarted(startTime) {
    if (this.video_.seeking && !this.seekingEventReceived_) {
      this.seekingEventReceived_ = true;
      this.startTime_ = startTime;
    }
    if (this.gapJumpTimer_) {
      this.gapJumpTimer_.tickEvery(this.config_.gapJumpTimerTime);
    }
    this.onPollGapJump_();
  }

  /** Called when a seek has started. */
  onSeeking() {
    if (this.stallDetector_) {
      this.stallDetector_.onSeeking();
    }
    this.seekingEventReceived_ = true;
    this.hadSegmentAppended_ = false;
    if (this.gapJumpTimer_) {
      this.gapJumpTimer_.tickEvery(this.config_.gapJumpTimerTime);
    }
    this.onPollGapJump_();
  }


  /**
   * Returns the total number of playback gaps jumped.
   * @return {number}
   */
  getGapsJumped() {
    return this.gapsJumped_;
  }


  /**
   * Returns the number of playback stalls detected.
   * @return {number}
   */
  getStallsDetected() {
    return this.stallsDetected_;
  }

  /**
   * Returns whether the player is currently jumping a gap.
   *
   * @return {boolean}
   */
  getIsJumpingGap() {
    return this.isJumpingGap_;
  }


  /**
   * Called on a recurring timer to check for gaps in the media.  This is also
   * called in a 'waiting' event.
   *
   * @private
   */
  onPollGapJump_() {
    // Don't gap jump before the video is ready to play.
    if (this.video_.readyState == 0) {
      return;
    }
    // Do not gap jump if seeking has begun, but the seeking event has not
    // yet fired for this particular seek.
    if (this.video_.seeking) {
      if (!this.seekingEventReceived_) {
        return;
      }
    } else {
      this.seekingEventReceived_ = false;
    }
    // Don't gap jump while paused, so that you don't constantly jump ahead
    // while paused on a livestream.  We make an exception for time 0, since we
    // may be _required_ to seek on startup before play can begin, but only if
    // autoplay is enabled.
    if (this.video_.paused && (this.video_.currentTime != this.startTime_ ||
      (!this.video_.autoplay && this.video_.currentTime == this.startTime_))) {
      return;
    }

    if (this.stallDetector_ && this.stallDetector_.poll()) {
      // Some action was taken by StallDetector, so don't do anything yet.
      return;
    }


    const currentTime = this.video_.currentTime;
    const buffered = this.video_.buffered;
    const gapDetectionThreshold = this.config_.gapDetectionThreshold;

    // When playing in reverse (reverse trick play) the playhead moves
    // backwards.  This forward gap-jumping logic would fight that motion by
    // pulling the playhead forward over any gap behind it, leaving it stuck at
    // the edge of a buffered range.  Reverse gaps are instead handled by the
    // playhead-advancing logic (see MediaSourcePlayhead's movePlayhead), so
    // just do nothing here.
    if (this.getPlaybackRate_() < 0) {
      return;
    }

    let gapIndex = shaka.media.TimeRangesUtils.getGapIndex(
        buffered, currentTime, gapDetectionThreshold);

    // If we are not technically in a gap according to getGapIndex,
    // but we are stuck at the very edge of a range and there's a gap ahead:
    if (gapIndex == null &&
        this.stallDetector_ && !this.stallDetector_.poll()) {
      const info = shaka.media.TimeRangesUtils.getBufferedInfo(buffered);
      for (let i = 0; i < info.length - 1; i++) {
        // If we are stuck within a very small margin (0.1s) of the end of a
        // range and the next range is far away, we consider it a gap.
        if (Math.abs(currentTime - info[i].end) < 0.1 &&
            info[i+1].start > info[i].end) {
          gapIndex = i + 1;
          break;
        }
      }
    }

    // The current time is unbuffered or is too far from a gap.
    if (gapIndex == null) {
      return;
    }

    // If we are before the first buffered range, this could be an unbuffered
    // seek.  So wait until a segment is appended so we are sure it is a gap.
    if (gapIndex == 0 && !this.hadSegmentAppended_) {
      return;
    }

    // A skip-range gap is jumped at its edge, not up to |gapDetectionThreshold|
    // early, so content leading into the range isn't skipped.  0.1s is a floor;
    // smaller and the poll-stepped playhead never satisfies it.
    if (gapIndex > 0) {
      const tolerance = 0.1;
      const gapEdge = buffered.end(gapIndex - 1);
      const inSkipRange = this.getSkipRanges_().some((region) => {
        return gapEdge >= region.start - tolerance && gapEdge < region.end;
      });
      if (inSkipRange && gapEdge - currentTime > tolerance) {
        return;
      }
    }

    // StreamingEngine can buffer past the seek end, but still don't allow
    // seeking past it.
    let jumpTo = buffered.start(gapIndex);
    const gapPadding = this.config_.gapPadding;
    // Workaround for some platforms. On theses platforms video element
    // often rounds value we want to set as currentTime and we are not able
    // to jump over the gap.
    if (gapPadding) {
      jumpTo = Math.ceil((jumpTo + gapPadding) * 100) / 100;
    }
    const seekEnd = this.timeline_.getSeekRangeEnd();
    const limit = seekEnd - this.config_.safeSeekEndOffset;
    if (jumpTo >= limit) {
      const idealTime = currentTime - this.config_.safeSeekEndOffset;
      if (this.config_.safeSeekEndOffset == 0 ||
          idealTime < this.timeline_.getSeekRangeStart() ||
          !shaka.media.TimeRangesUtils.isBuffered(buffered, idealTime)) {
        return;
      }
      jumpTo = idealTime;
    }

    const jumpSize = Math.abs(jumpTo - currentTime);

    // If we jump to exactly the gap start, we may detect a small gap due to
    // rounding errors or browser bugs.  We can ignore these extremely small
    // gaps since the browser should play through them for us.
    if (jumpSize < shaka.media.GapJumpingController.BROWSER_GAP_TOLERANCE) {
      return;
    }

    if (gapIndex == 0) {
      shaka.log.info(
          'Jumping forward', jumpSize,
          'seconds because of gap before start time of', jumpTo);
    } else {
      shaka.log.info(
          'Jumping forward', jumpSize, 'seconds because of gap starting at',
          buffered.end(gapIndex - 1), 'and ending at', jumpTo);
    }

    this.seek_(jumpTo);
    // This accounts for the possibility that we jump a gap at the start
    // position but we jump _into_ another gap. By setting the start
    // position to the new jumpTo we ensure that the check above will
    // pass even though the video is still paused.
    if (currentTime == this.startTime_) {
      this.startTime_ = jumpTo;
    }
    this.gapsJumped_++;
    this.onEvent_(
        new shaka.util.FakeEvent(shaka.util.FakeEvent.EventName.GapJumped));
  }

  /**
   * Seek to a specific time in the video.
   * @param {number} time The time to seek to, in seconds.
   * @private
   */
  seek_(time) {
    this.isJumpingGap_ = true;
    this.eventManager_.listenOnce(this.video_, 'seeked', () => {
      this.isJumpingGap_ = false;
    });
    this.video_.currentTime = time;
  }
};


/**
 * The limit, in seconds, for the gap size that we will assume the browser will
 * handle for us.
 * @const
 */
shaka.media.GapJumpingController.BROWSER_GAP_TOLERANCE = 0.001;


/**
 * The distance, in seconds, to seek forward to break a stall when pausing and
 * playing (stallSkip == 0) has not broken it by the last attempt.  This is the
 * default stallSkip of the platforms that seek on every attempt.
 *
 * @const {number}
 * @private
 */
shaka.media.GapJumpingController.LAST_RESORT_SKIP_ = 0.1;


/**
 * Some platforms/browsers can get stuck in the middle of a buffered range (e.g.
 * when seeking in a background tab). Detect when we get stuck so that the
 * player can respond.
 *
 * @implements {shaka.util.IReleasable}
 * @final
 */
shaka.media.StallDetector = class {
  /**
   * @param {shaka.media.StallDetector.Implementation} implementation
   * @param {number} stallThresholdSeconds
   * @param {function(number, number, number)} onStall
   *     Callback that should be called when a stall is detected.  Given the
   *     time the playhead is stalled at, the stall duration in seconds, and
   *     the retry number (0 for the initial attempt).
   */
  constructor(implementation, stallThresholdSeconds, onStall) {
    /** @private {shaka.media.StallDetector.Implementation} */
    this.implementation_ = implementation;
    /** @private {boolean} */
    this.wasMakingProgress_ = implementation.shouldBeMakingProgress();
    /** @private {number} */
    this.value_ = implementation.getPresentationSeconds();
    /** @private {number} */
    this.lastUpdateSeconds_ = implementation.getWallSeconds();

    /**
     * The number of times |onStall| has been called for the current stall.
     * Reset when the playhead makes progress again.
     *
     * @private {number}
     */
    this.stallAttempts_ = 0;

    /**
     * The wall time, in seconds, at which |onStall| was last called.  Only
     * meaningful when |stallAttempts_| is greater than zero.
     *
     * @private {number}
     */
    this.lastAttemptSeconds_ = 0;

    /**
     * The presentation time at which the current stall began.  Only meaningful
     * when |stallAttempts_| is greater than zero.
     *
     * @private {number}
     */
    this.stallPosition_ = 0;

    /**
     * True if |onStall| seeked, and the 'seeking' event for that seek has not
     * been seen yet.
     *
     * @private {boolean}
     */
    this.expectingSeek_ = false;

    /**
     * The amount of time in seconds that we must have the same value of
     * |value_| before we declare it as a stall.
     *
     * @private {number}
     */
    this.stallThresholdSeconds_ = stallThresholdSeconds;

    /** @private {?function(number, number, number)} */
    this.onStall_ = onStall;
  }

  /**
   * Create and configure a stall detector for |mediaElement| using the
   * streaming configuration settings.  If the player is configured to have no
   * stall detector, this will return |null|.
   *
   * @param {!HTMLMediaElement} mediaElement
   * @param {shaka.extern.StreamingConfiguration} config
   * @param {function():number} getPlaybackRate
   *     Returns the current playback rate.
   * @param {function()} onStallDetected
   *     Called once for each stall detected, after the action that tries to
   *     break it.  Retries of the same stall do not call it again.
   * @return {shaka.media.StallDetector}
   */
  static create(mediaElement, config, getPlaybackRate, onStallDetected) {
    if (!config.stallEnabled) {
      return null;
    }

    // Cache the values from the config so that changes to the config won't
    // change the initialized behaviour.
    const threshold = config.stallThreshold;
    const skip = config.stallSkip;

    /** @type {?shaka.media.StallDetector} */
    let detector = null;

    const onStall = async (at, duration, retryNumber) => {
      const bufferedInfo =
          shaka.media.TimeRangesUtils.getBufferedInfo(mediaElement.buffered);
      if (!bufferedInfo.length) {
        // Nothing in the buffer.
        return;
      }
      shaka.log.debug(`Stall detected at ${at} for ${duration} seconds ` +
          `(attempt ${retryNumber + 1}).`);

      // Pausing and playing (stallSkip == 0) breaks some stalls that a seek
      // can't, such as a stall right after a seek on Tizen, but other stalls
      // only break with a seek, such as one after a seek to a time between
      // key frames on Tizen.  So if pausing and playing hasn't broken the stall
      // by the last attempt, seek instead.
      const isLastAttempt =
          retryNumber >= shaka.media.StallDetector.MAX_STALL_RETRIES;
      const seekBy = skip ||
          (isLastAttempt ? shaka.media.GapJumpingController.LAST_RESORT_SKIP_ :
              0);

      if (seekBy) {
        shaka.log.debug(`Seeking forward ${seekBy} seconds to break stall.`);
        mediaElement.currentTime += seekBy;
      } else {
        shaka.log.debug(
            'Wait for play to avoid reject a possible other play call.');
        await mediaElement.play();
        // The detector may have been released while we awaited the play.
        if (!detector || detector.isReleased()) {
          return;
        }
        shaka.log.debug('Pausing and unpausing to break stall.');
        mediaElement.pause();
        mediaElement.play();
      }
      // Retries are part of the same stall, so only report the initial
      // attempt.
      if (retryNumber == 0) {
        onStallDetected();
      }
    };

    // When we see a stall, we will try to "jump-start" playback by moving the
    // playhead forward.
    detector = new shaka.media.StallDetector(
        new shaka.media.StallDetector.MediaElementImplementation(
            mediaElement, getPlaybackRate),
        threshold, onStall);

    return detector;
  }

  /**
   * Returns whether this detector has been released.  Callbacks that await
   * something must check this before touching the media element again.
   *
   * @return {boolean}
   */
  isReleased() {
    return this.implementation_ == null;
  }

  /** @override */
  release() {
    // Drop external references to make things easier on the GC.
    if (this.implementation_) {
      this.implementation_.release();
    }
    this.implementation_ = null;
    this.onStall_ = null;
  }

  /**
   * Have the detector update itself and fire the "on stall" callback if a stall
   * was detected.
   *
   * @return {boolean} True if action was taken.
   */
  poll() {
    const impl = this.implementation_;

    const shouldBeMakingProgress = impl.shouldBeMakingProgress();
    const value = impl.getPresentationSeconds();
    const wallTimeSeconds = impl.getWallSeconds();

    const progressChanged = this.wasMakingProgress_ != shouldBeMakingProgress;
    const acceptUpdate = this.value_ != value || progressChanged;

    if (acceptUpdate) {
      // A move short of the position of the stall, such as a platform snapping
      // back to a key frame or going back and forth around the stall, restarts
      // the stall timer, but it is still the same stall, so it doesn't get a
      // new set of attempts.
      if (progressChanged || this.stallAttempts_ == 0 ||
          this.isPastStall_(value)) {
        this.stallAttempts_ = 0;
        this.expectingSeek_ = false;
      }
      this.lastUpdateSeconds_ = wallTimeSeconds;
      this.value_ = value;
      this.wasMakingProgress_ = shouldBeMakingProgress;
    }

    const stallSeconds = wallTimeSeconds - this.lastUpdateSeconds_;

    // If the stall persists after an attempt to break it, retry, spacing the
    // attempts at least one stall threshold apart, up to the retry limit.
    const maxAttempts = 1 + shaka.media.StallDetector.MAX_STALL_RETRIES;
    const triggerCallback = stallSeconds >= this.stallThresholdSeconds_ &&
        shouldBeMakingProgress &&
        this.stallAttempts_ < maxAttempts &&
        (this.stallAttempts_ == 0 ||
         wallTimeSeconds - this.lastAttemptSeconds_ >=
             this.stallThresholdSeconds_);

    if (triggerCallback) {
      if (this.stallAttempts_ == 0) {
        this.stallPosition_ = this.value_;
      }
      if (this.onStall_) {
        this.onStall_(this.value_, stallSeconds, this.stallAttempts_);
      }
      this.stallAttempts_++;
      this.lastAttemptSeconds_ = wallTimeSeconds;
      // If the onStall_ method updated the current time, update our stored
      // value so we don't think that was an update, and expect the seek.
      const newValue = impl.getPresentationSeconds();
      if (newValue != this.value_) {
        this.expectingSeek_ = true;
      }
      this.value_ = newValue;
    }

    return triggerCallback;
  }

  /**
   * Called when a seek has started.  A seek by anyone but this stall detector
   * ends the current stall, so a stall after it gets a new set of attempts.
   */
  onSeeking() {
    if (this.expectingSeek_) {
      this.expectingSeek_ = false;
    } else {
      this.stallAttempts_ = 0;
    }
  }

  /**
   * @param {number} value A presentation time.
   * @return {boolean} True if |value| is past the position of the current
   *   stall, in the direction of playback.
   * @private
   */
  isPastStall_(value) {
    if (this.implementation_.getPlaybackRate() < 0) {
      return value < this.stallPosition_;
    }
    return value > this.stallPosition_;
  }
};


/**
 * The maximum number of times the stall detector will retry the
 * stall-breaking action for the same stall, after the initial attempt,
 * while the playhead is still making no progress.  This bounds the number
 * of corrective actions taken on platforms where the action never manages
 * to resume playback.
 *
 * @const {number}
 */
shaka.media.StallDetector.MAX_STALL_RETRIES = 2;


/**
 * @interface
 */
shaka.media.StallDetector.Implementation = class {
  /**
   * Check if the presentation time should be changing. This will return |true|
   * when we expect the presentation time to change.
   *
   * @return {boolean}
   */
  shouldBeMakingProgress() {}

  /**
   * Get the presentation time in seconds.
   *
   * @return {number}
   */
  getPresentationSeconds() {}

  /**
   * Get the time wall time in seconds.
   *
   * @return {number}
   */
  getWallSeconds() {}

  /**
   * Get the playback rate, which is negative when playing in reverse.
   *
   * @return {number}
   */
  getPlaybackRate() {}

  /**
   * Releases object
   */
  release() {}
};


/**
 * Some platforms/browsers can get stuck in the middle of a buffered range (e.g.
 * when seeking in a background tab). Force a seek to help get it going again.
 *
 * @implements {shaka.media.StallDetector.Implementation}
 * @final
 */
shaka.media.StallDetector.MediaElementImplementation = class {
  /**
   * @param {!HTMLMediaElement} mediaElement
   * @param {function():number} getPlaybackRate
   */
  constructor(mediaElement, getPlaybackRate) {
    /** @private {!HTMLMediaElement} */
    this.mediaElement_ = mediaElement;
    /** @private {function():number} */
    this.getPlaybackRate_ = getPlaybackRate;
    /**
     * For listeners scoped to the lifetime of the instance.
     * @private {shaka.util.EventManager}
     */
    this.audioEventManager_ = new shaka.util.EventManager();
    /**
     * Audio focus state
     * @private {boolean}
     */
    this.audioFocusPaused_ = false;
    // Audio Focus temporary leads to playback pause.
    this.audioEventManager_.listen(this.mediaElement_,
        'audiofocuspaused', () => {
          shaka.log.info(`Audio focus paused`);
          this.audioFocusPaused_ = true;
        });
    // Audio Focus is granted. App can play now.
    this.audioEventManager_.listen(this.mediaElement_,
        'audiofocusgranted', () => {
          shaka.log.info(`Audio focus granted`);
          this.audioFocusPaused_ = false;
        });
    // Audio focus is lost, app shouldn't play anymore.
    this.audioEventManager_.listen(this.mediaElement_,
        'audiofocuslost', () => {
          shaka.log.info(`Audio focus lost`);
          this.audioFocusPaused_ = true;
        });
  }

  /** @override */
  shouldBeMakingProgress() {
    // If we are not trying to play, the lack of change could be misidentified
    // as a stall.
    if (this.mediaElement_.paused) {
      return false;
    }
    if (this.mediaElement_.playbackRate == 0) {
      return false;
    }
    // If playback paused due to no audio focus, we ignore the stall.
    if (this.audioFocusPaused_) {
      return false;
    }
    // If we have don't have enough content, we are not stalled, we are
    // buffering.
    if (this.mediaElement_.buffered.length == 0) {
      return false;
    }

    return this.hasContentFor_(this.mediaElement_.buffered,
        /* timeInSeconds= */ this.mediaElement_.currentTime);
  }

  /** @override */
  getPresentationSeconds() {
    return this.mediaElement_.currentTime;
  }

  /** @override */
  getWallSeconds() {
    return Date.now() / 1000;
  }

  /** @override */
  getPlaybackRate() {
    return this.getPlaybackRate_();
  }

  /**
   * Check if we have buffered enough content to play at |timeInSeconds|. Ignore
   * the end of the buffered range since it may not play any more on all
   * platforms.
   *
   * @param {!TimeRanges} buffered
   * @param {number} timeInSeconds
   * @return {boolean}
   * @private
   */
  hasContentFor_(buffered, timeInSeconds) {
    const TimeRangesUtils = shaka.media.TimeRangesUtils;
    for (const {start, end} of TimeRangesUtils.getBufferedInfo(buffered)) {
      // Can be as much as 100ms before the range
      if (timeInSeconds < start - 0.1) {
        continue;
      }
      // Must be at least 500ms inside the range
      if (timeInSeconds > end - 0.5) {
        continue;
      }

      return true;
    }

    return false;
  }

  /** @override */
  release() {
    if (this.audioEventManager_) {
      this.audioEventManager_.release();
    }
    this.audioEventManager_ = null;
  }
};

