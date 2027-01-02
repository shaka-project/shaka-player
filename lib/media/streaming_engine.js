/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @fileoverview
 */

goog.provide('shaka.media.StreamingEngine');

goog.require('goog.asserts');
goog.require('shaka.config.CrossBoundaryStrategy');
goog.require('shaka.device.DeviceFactory');
goog.require('shaka.log');
goog.require('shaka.media.Capabilities');
goog.require('shaka.media.InitSegmentReference');
goog.require('shaka.media.ManifestParser');
goog.require('shaka.media.MediaSourceEngine');
goog.require('shaka.media.MetaSegmentIndex');
goog.require('shaka.media.SegmentIterator');
goog.require('shaka.media.SegmentPrefetch');
goog.require('shaka.media.SegmentReference');
goog.require('shaka.media.SegmentUtils');
goog.require('shaka.media.SkipRangeController');
goog.require('shaka.net.Backoff');
goog.require('shaka.net.NetworkingEngine');
goog.require('shaka.net.NetworkingUtils');
goog.require('shaka.util.Destroyer');
goog.require('shaka.util.Error');
goog.require('shaka.util.EventManager');
goog.require('shaka.util.FakeEvent');
goog.require('shaka.util.IDestroyable');
goog.require('shaka.util.LanguageUtils');
goog.require('shaka.util.ManifestParserUtils');
goog.require('shaka.util.MimeUtils');
goog.require('shaka.util.Mp4BoxParsers');
goog.require('shaka.util.Mp4Parser');
goog.require('shaka.util.NumberUtils');
goog.require('shaka.util.Timer');
goog.require('shaka.util.Uint8ArrayUtils');
goog.requireType('shaka.media.SegmentIndex');


/**
 * @summary Creates a Streaming Engine.
 * The StreamingEngine is responsible for setting up the Manifest's Streams
 * (i.e., for calling each Stream's createSegmentIndex() function), for
 * downloading segments, for co-ordinating audio, video, and text buffering.
 * The StreamingEngine provides an interface to switch between Streams, but it
 * does not choose which Streams to switch to.
 *
 * The StreamingEngine does not need to be notified about changes to the
 * Manifest's SegmentIndexes; however, it does need to be notified when new
 * Variants are added to the Manifest.
 *
 * To start the StreamingEngine the owner must first call configure(), followed
 * by one call to switchVariant(), one optional call to switchTextStream(), and
 * finally a call to start().  After start() resolves, switch*() can be used
 * freely.
 *
 * The owner must call seeked() each time the playhead moves to a new location
 * within the presentation timeline; however, the owner may forego calling
 * seeked() when the playhead moves outside the presentation timeline.
 *
 * @implements {shaka.util.IDestroyable}
 */
shaka.media.StreamingEngine = class {
  /**
   * @param {shaka.extern.Manifest} manifest
   * @param {shaka.media.StreamingEngine.PlayerInterface} playerInterface
   * @param {!shaka.media.SkipRangeController} skipRangeController
   */
  constructor(manifest, playerInterface, skipRangeController) {
    /** @private {?shaka.media.StreamingEngine.PlayerInterface} */
    this.playerInterface_ = playerInterface;

    /** @private {!shaka.media.SkipRangeController} */
    this.skipRangeController_ = skipRangeController;

    /** @private {?shaka.extern.Manifest} */
    this.manifest_ = manifest;

    /** @private {?shaka.extern.StreamingConfiguration} */
    this.config_ = null;

    /**
     * Retains a reference to the function used to close SegmentIndex objects
     * for streams which were switched away from during an ongoing update_().
     * @private {!Map<string, !function()>}
     */
    this.deferredCloseSegmentIndex_ = new Map();

    /** @private {number} */
    this.bufferingScale_ = 1;

    /**
     * How many bytes were buffered ahead of the playhead when a SourceBuffer
     * rejected a segment with a QuotaExceededError, by content type.  That
     * much is known to fit, so no more than that is buffered for that type.
     * Unlike a goal in seconds, this still holds after switching to a stream
     * with another bitrate.
     * @private {!Map<shaka.util.ManifestParserUtils.ContentType, number>}
     */
    this.bufferedBytesLimits_ = new Map();

    /**
     * The highest number of bytes per second of media that a segment of each
     * stream put into its SourceBuffer, to estimate the size of the next one.
     * @private {!Map<shaka.extern.Stream, number>}
     */
    this.bytesPerSecond_ = new Map();

    /**
     * The bytes per second of media of the segment appended last, by content
     * type.  This is the estimate for a stream that has no segment appended
     * yet and no bandwidth in the manifest.
     * @private {!Map<shaka.util.ManifestParserUtils.ContentType, number>}
     */
    this.lastBytesPerSecond_ = new Map();

    /** @private {?shaka.extern.Variant} */
    this.currentVariant_ = null;

    /** @private {?shaka.extern.Stream} */
    this.currentTextStream_ = null;

    /** @private {number} */
    this.textStreamSequenceId_ = 0;

    /**
     * Maps a content type, e.g., 'audio', 'video', or 'text', to a MediaState.
     *
     * @private {!Map<shaka.util.ManifestParserUtils.ContentType,
     *                 !shaka.media.StreamingEngine.MediaState_>}
     */
    this.mediaStates_ = new Map();

    /**
     * Set to true once the initial media states have been created.
     *
     * @private {boolean}
     */
    this.startupComplete_ = false;

    /**
     * Used for delay and backoff of failure callbacks, so that apps do not
     * retry instantly.
     *
     * @private {shaka.net.Backoff}
     */
    this.failureCallbackBackoff_ = null;

    /**
     * Set to true on fatal error.  Interrupts fetchAndAppend_().
     *
     * @private {boolean}
     */
    this.fatalError_ = false;

    /** @private {!shaka.util.Destroyer} */
    this.destroyer_ = new shaka.util.Destroyer(() => this.doDestroy_());

    /** @private {number} */
    this.lastMediaSourceReset_ = Date.now() / 1000;

    /**
     * Whether a MediaSource reset will seek to restore the playhead, and that
     * seek has not reached seeked() yet.
     * @private {boolean}
     */
    this.restoreSeekPending_ = false;

    /**
     * The playhead position when the detached SourceBuffers were reattached,
     * while the MediaSource reset restores it.
     * @private {?number}
     */
    this.reattachTime_ = null;

    /**
     * Set to true once MediaSource has been initialized with an encrypted init
     * segment while using the RESET_TO_ENCRYPTED strategy.  From then on, the
     * buffer can be kept, so the strategy behaves as KEEP for this playback
     * session.  This is tracked here instead of overwriting the configuration,
     * so the app's configured strategy still applies to later loads.
     *
     * @private {boolean}
     */
    this.crossBoundaryHasEncryptedInit_ = false;

    /**
     * @private {!Map<shaka.extern.Stream, !shaka.media.SegmentPrefetch>}
     */
    this.audioPrefetchMap_ = new Map();

    /** @private {!shaka.extern.SpatialVideoInfo} */
    this.spatialVideoInfo_ = {
      projection: null,
      hfov: null,
      stereoLayout: null,
    };

    /** @private {number} */
    this.playRangeStart_ = 0;

    /** @private {number} */
    this.playRangeEnd_ = Infinity;

    /** @private {?shaka.media.StreamingEngine.MediaState_} */
    this.lastTextMediaStateBeforeUnload_ = null;

    /** @private {!Array} */
    this.requestedDependencySegments_ = [];

    /** @private {shaka.util.EventManager} */
    this.liveSeekableRangeEventManager_ = new shaka.util.EventManager();

    /** @private {?shaka.util.Timer} */
    this.updateLiveSeekableRangeTimer_ = new shaka.util.Timer(() => {
      if (!this.manifest_ || !this.playerInterface_) {
        if (this.updateLiveSeekableRangeTimer_) {
          this.updateLiveSeekableRangeTimer_.stop();
        }
        return;
      }
      const timeline = this.manifest_.presentationTimeline;
      const mediaSourceEngine = this.playerInterface_.mediaSourceEngine;
      // After HLS ends, the timeline duration can be finite while MSE's is
      // still infinite. Keep the final range to allow seeks beyond the buffer.
      const retainFinalHlsRange = this.manifest_.type == 'HLS' &&
          timeline.getDuration() < Infinity &&
          mediaSourceEngine.getDuration() == Infinity;
      if (!timeline.isDynamic() && !retainFinalHlsRange) {
        this.playerInterface_.mediaSourceEngine.clearLiveSeekableRange();
        if (this.updateLiveSeekableRangeTimer_) {
          this.updateLiveSeekableRangeTimer_.stop();
        }
        return;
      }
      const startTime = this.manifest_.presentationTimeline.getSeekRangeStart();
      const endTime = this.manifest_.presentationTimeline.getSeekRangeEnd();
      // Some older devices require the range to be greater than 1 or exceptions
      // are thrown, due to an old and buggy implementation.
      if (endTime - startTime > 1) {
        this.playerInterface_.mediaSourceEngine.setLiveSeekableRange(
            startTime, endTime);
      } else {
        this.playerInterface_.mediaSourceEngine.clearLiveSeekableRange();
      }
    });

    /** @private {?number} */
    this.boundaryTime_ = null;

    /** @private {?number} */
    this.crossBoundarySeekTarget_ = null;

    /** @private {boolean} */
    this.crossBoundaryResetPending_ = false;

    /** @private {?shaka.util.Timer} */
    this.crossBoundaryTimer_ = new shaka.util.Timer(() => {
      const video = this.playerInterface_.video;
      if (video.ended) {
        return;
      }
      if (this.boundaryTime_) {
        shaka.log.info('Crossing boundary at', this.boundaryTime_);
        this.crossBoundarySeekTarget_ = this.boundaryTime_;
        this.crossBoundaryResetPending_ = true;
        video.currentTime = this.boundaryTime_;
        this.boundaryTime_ = null;
      }
    });

    /** @private {shaka.util.EventManager} */
    this.crossBoundaryEventManager_ = new shaka.util.EventManager();
  }

  /** @override */
  destroy() {
    return this.destroyer_.destroy();
  }

  /**
   * @return {!Promise}
   * @private
   */
  async doDestroy_() {
    this.updateLiveSeekableRangeTimer_?.stop();
    this.updateLiveSeekableRangeTimer_ = null;
    this.liveSeekableRangeEventManager_?.release();
    this.liveSeekableRangeEventManager_ = null;
    this.crossBoundaryTimer_?.stop();
    this.crossBoundaryTimer_ = null;
    this.crossBoundaryEventManager_?.release();
    this.crossBoundaryEventManager_ = null;

    const aborts = [];

    for (const state of this.mediaStates_.values()) {
      this.cancelUpdate_(state);
      aborts.push(this.abortOperations_(state));
      if (state.segmentPrefetch) {
        state.segmentPrefetch.clearAll();
        state.segmentPrefetch = null;
      }
    }
    for (const prefetch of this.audioPrefetchMap_.values()) {
      prefetch.clearAll();
    }

    await Promise.all(aborts);

    this.mediaStates_.clear();
    this.audioPrefetchMap_.clear();
    this.bufferedBytesLimits_.clear();
    this.bytesPerSecond_.clear();
    this.lastBytesPerSecond_.clear();

    this.playerInterface_ = null;
    this.manifest_ = null;
    this.config_ = null;
    this.boundaryTime_ = null;
  }

  /**
   * Called by the Player to provide an updated configuration any time it
   * changes. Must be called at least once before start().
   *
   * @param {shaka.extern.StreamingConfiguration} config
   */
  configure(config) {
    this.config_ = config;

    // Create separate parameters for backoff during streaming failure.

    /** @type {shaka.extern.RetryParameters} */
    const failureRetryParams = {
      // The term "attempts" includes the initial attempt, plus all retries.
      // In order to see a delay, there would have to be at least 2 attempts.
      maxAttempts: Math.max(config.retryParameters.maxAttempts, 2),
      baseDelay: config.retryParameters.baseDelay,
      backoffFactor: config.retryParameters.backoffFactor,
      fuzzFactor: config.retryParameters.fuzzFactor,
      timeout: 0,  // irrelevant
      stallTimeout: 0, // irrelevant
      connectionTimeout: 0, // irrelevant
    };

    // We don't want to ever run out of attempts.  The application should be
    // allowed to retry streaming infinitely if it wishes.
    const autoReset = true;
    this.failureCallbackBackoff_ =
        new shaka.net.Backoff(failureRetryParams, autoReset);

    const ContentType = shaka.util.ManifestParserUtils.ContentType;

    // disable audio segment prefetch if this is now set
    if (config.disableAudioPrefetch) {
      const state = this.mediaStates_.get(ContentType.AUDIO);
      if (state && state.segmentPrefetch) {
        state.segmentPrefetch.clearAll();
        state.segmentPrefetch = null;
      }

      for (const stream of this.audioPrefetchMap_.keys()) {
        const prefetch = this.audioPrefetchMap_.get(stream);
        prefetch.clearAll();
        this.audioPrefetchMap_.delete(stream);
      }
    }
    // disable text segment prefetch if this is now set
    if (config.disableTextPrefetch) {
      const state = this.mediaStates_.get(ContentType.TEXT);
      if (state && state.segmentPrefetch) {
        state.segmentPrefetch.clearAll();
        state.segmentPrefetch = null;
      }
    }

    // disable video segment prefetch if this is now set
    if (config.disableVideoPrefetch) {
      const state = this.mediaStates_.get(ContentType.VIDEO);
      if (state && state.segmentPrefetch) {
        state.segmentPrefetch.clearAll();
        state.segmentPrefetch = null;
      }
    }

    // Allow configuring the segment prefetch in middle of the playback.
    for (const type of this.mediaStates_.keys()) {
      const state = this.mediaStates_.get(type);
      if (state.segmentPrefetch) {
        state.segmentPrefetch.resetLimit(config.segmentPrefetchLimit);
        if (!(config.segmentPrefetchLimit > 0)) {
          // ResetLimit is still needed in this case,
          // to abort existing prefetch operations.
          state.segmentPrefetch.clearAll();
          state.segmentPrefetch = null;
        }
      } else if (config.segmentPrefetchLimit > 0) {
        state.segmentPrefetch = this.createSegmentPrefetch_(state.stream);
      }
    }

    if (!config.disableAudioPrefetch) {
      this.updatePrefetchMapForAudio_();
    }
  }


  /**
   * Applies a playback range. This will only affect non-live content.
   *
   * @param {number} playRangeStart
   * @param {number} playRangeEnd
   */
  applyPlayRange(playRangeStart, playRangeEnd) {
    if (!this.manifest_.presentationTimeline.isDynamic()) {
      this.playRangeStart_ = playRangeStart;
      this.playRangeEnd_ = playRangeEnd;
    }
  }


  /**
   * Schedules an immediate update for every idle stream, so streaming
   * re-evaluates fetching after a skip range changes.
   */
  requestSkipRangeUpdate() {
    for (const mediaState of this.mediaStates_.values()) {
      if (!mediaState.performingUpdate && !mediaState.updateTimer) {
        this.scheduleUpdate_(mediaState, 0);
      }
    }
  }


  /**
   * Whether any part of [start, end) is buffered for any streaming type.  Backs
   * SkipRangeController's PlayerInterface (segment indices live here).  Each
   * in-range segment is tested at its midpoint, so a lead-in straddling the
   * range start (midpoint before it) is excluded without a boundary tolerance.
   *
   * @param {number} start
   * @param {number} end
   * @return {boolean}
   */
  isSkipRegionBuffered(start, end) {
    const mediaSourceEngine = this.playerInterface_.mediaSourceEngine;
    for (const mediaState of this.mediaStates_.values()) {
      const segmentIndex = mediaState.stream.segmentIndex;
      if (!segmentIndex) {
        continue;
      }
      const it = segmentIndex.getIteratorForTime(start);
      if (!it) {
        continue;
      }
      let ref = it.next().value;
      while (ref && ref.startTime < end) {
        const mid = (ref.startTime + ref.endTime) / 2;
        if (mid >= start && mid < end &&
            mediaSourceEngine.isBuffered(mediaState.type, mid)) {
          return true;
        }
        ref = it.next().value;
      }
    }
    return false;
  }


  /**
   * @return {?shaka.media.SegmentIndex} The video stream's segment index (the
   *   reference grid for skip-range alignment), falling back to audio for
   *   audio-only content but never text, or null if unavailable.
   * @private
   */
  getAlignmentSegmentIndex_() {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    const state = this.mediaStates_.get(ContentType.VIDEO) ||
        this.mediaStates_.get(ContentType.AUDIO);
    return state?.stream.segmentIndex ?? null;
  }

  /**
   * Hands the reference-grid segments covering |region|'s endpoints to the
   * controller, which decides and records whether the range aligns to segment
   * boundaries.  Runs once per range.
   *
   * @param {!shaka.media.SegmentIndex} segmentIndex
   * @param {!shaka.media.SkipRangeController.SkipRange} region
   * @private
   */
  resolveAlignment_(segmentIndex, region) {
    this.skipRangeController_.resolveAlignment(
        region,
        this.segmentsNearTime_(segmentIndex, region.start),
        this.segmentsNearTime_(segmentIndex, region.end));
  }

  /**
   * The reference-grid segments that can carry a boundary matching |time|
   * within the skip tolerance: the one containing |time - tolerance| and the
   * one after it.  Segment lookup is strict containment, so a single probe only
   * exposes one segment's boundaries; taking both sides of the window lets an
   * endpoint that misses a boundary by float jitter still find it, from either
   * side.
   *
   * @param {!shaka.media.SegmentIndex} segmentIndex
   * @param {number} time
   * @return {!Array<!shaka.media.SegmentReference>}
   * @private
   */
  segmentsNearTime_(segmentIndex, time) {
    const tolerance = shaka.media.SkipRangeController.TOLERANCE_SECONDS;
    const it = segmentIndex.getIteratorForTime(Math.max(0, time - tolerance));
    if (!it) {
      return [];
    }
    const refs = [];
    for (let i = 0; i < 2; i++) {
      const ref = it.next().value;
      if (!ref) {
        break;
      }
      refs.push(ref);
    }
    return refs;
  }

  /**
   * If |ref| starts inside a skippable skip range, re-seeds the media state's
   * iterator past the range and returns the first segment at or after its end,
   * forming the buffer hole; otherwise returns |ref| unchanged.
   *
   * A range is skippable only after the reference grid confirms it aligns to
   * segment boundaries on both ends; a misaligned range is left untouched on
   * every stream (with a one-time warning from the controller).  The reference
   * grid resolves that verdict the first time any stream's frontier reaches the
   * range; all streams then follow the stored verdict.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {shaka.media.SegmentReference} ref
   * @return {shaka.media.SegmentReference}
   * @private
   */
  advanceRefPastSkipRanges_(mediaState, ref) {
    // Zero cost on the common path (no skip ranges).
    if (!ref || this.skipRangeController_.isEmpty()) {
      return ref;
    }
    // Resolve alignment before any stream decides to skip, so the verdict
    // exists up front (no misaligned partial carve while unresolved).  Always
    // judged against the same reference grid (video, or audio for audio-only
    // content), whichever stream's frontier gets here first.
    if (this.playerInterface_.getPlaybackRate() >= 0) {
      const rawRegion = this.skipRangeController_.getRangeAt(ref.startTime);
      if (rawRegion && !this.skipRangeController_.isResolved(rawRegion)) {
        const refIndex = this.getAlignmentSegmentIndex_();
        if (refIndex) {
          this.resolveAlignment_(refIndex, rawRegion);
        }
      }
    }

    const region = this.skipRangeController_.containingActiveRange(
        ref.startTime, ref.endTime);
    if (!region) {
      // No skippable range here (none, unresolved, or unalignable); stream it
      // as-is.
      return ref;
    }
    // region.end is a real segment start; re-seed past it and return the first
    // kept segment.
    const it = mediaState.stream.segmentIndex.getIteratorForTime(region.end);
    if (!it) {
      // Stream ends inside the range: exhaust the iterator so update_() treats
      // it as finished instead of holding the other streams back.
      while (mediaState.segmentIterator &&
          mediaState.segmentIterator.next().value) {
        // Exhaust.
      }
      return null;
    }
    mediaState.segmentIterator = it;
    ref = it.next().value;
    // Skip a segment straddling the range end (its front is inside the range);
    // a segment starting at the range end is the first kept segment.
    const NumberUtils = shaka.util.NumberUtils;
    const tolerance = shaka.media.SkipRangeController.TOLERANCE_SECONDS;
    while (ref && ref.startTime < region.end &&
        !NumberUtils.isFloatEqual(ref.startTime, region.end, tolerance)) {
      ref = it.next().value;
    }
    return ref;
  }


  /**
   * Initialize and start streaming.
   *
   * By calling this method, StreamingEngine will start streaming the variant
   * chosen by a prior call to switchVariant(), and optionally, the text stream
   * chosen by a prior call to switchTextStream().  Once the Promise resolves,
   * switch*() may be called freely.
   *
   * @param {!Map<number, shaka.media.SegmentPrefetch>=} segmentPrefetchById
   *   If provided, segments prefetched for these streams will be used as needed
   *   during playback.
   * @return {!Promise}
   */
  async start(segmentPrefetchById) {
    goog.asserts.assert(this.config_,
        'StreamingEngine configure() must be called before init()!');

    // Setup the initial set of Streams and then begin each update cycle.
    await this.initStreams_(segmentPrefetchById || (new Map()));
    this.destroyer_.ensureNotDestroyed();

    shaka.log.debug('init: completed initial Stream setup');
    this.startupComplete_ = true;
  }

  /**
   * Get the current variant we are streaming.  Returns null if nothing is
   * streaming.
   * @return {?shaka.extern.Variant}
   */
  getCurrentVariant() {
    return this.currentVariant_;
  }

  /**
   * Get the text stream we are streaming.  Returns null if there is no text
   * streaming.
   * @return {?shaka.extern.Stream}
   */
  getCurrentTextStream() {
    return this.currentTextStream_;
  }

  /**
   * Start streaming text, creating a new media state.
   *
   * @param {shaka.extern.Stream} stream
   * @return {!Promise}
   * @private
   */
  async loadNewTextStream_(stream) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    goog.asserts.assert(!this.mediaStates_.has(ContentType.TEXT),
        'Should not call loadNewTextStream_ while streaming text!');
    this.textStreamSequenceId_++;
    const currentSequenceId = this.textStreamSequenceId_;

    try {
      // Clear MediaSource's buffered text, so that the new text stream will
      // properly replace the old buffered text.
      // TODO: Should this happen in unloadTextStream() instead?
      await this.playerInterface_.mediaSourceEngine.clear(ContentType.TEXT);
    } catch (error) {
      if (this.playerInterface_) {
        this.playerInterface_.onError(error);
      }
    }

    if (!this.playerInterface_) {
      // Already destroyed.
      return;
    }

    const mimeType = shaka.util.MimeUtils.getFullType(
        stream.mimeType, stream.codecs);
    this.playerInterface_.mediaSourceEngine.reinitText(
        mimeType, stream.external);

    const textDisplayer =
        this.playerInterface_.mediaSourceEngine.getTextDisplayer();
    const streamText = textDisplayer.isTextVisible();

    if (streamText && (this.textStreamSequenceId_ == currentSequenceId)) {
      const state = this.createMediaState_(stream);
      this.mediaStates_.set(ContentType.TEXT, state);
      this.scheduleUpdate_(state, 0);
    }
  }


  /**
   * Stop fetching text stream when the user chooses to hide the captions.
   */
  unloadTextStream() {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;

    const state = this.mediaStates_.get(ContentType.TEXT);
    if (state) {
      if (shaka.media.StreamingEngine.isEmbeddedText_(state)) {
        // Embedded captions come with the video, so stop sending them to the
        // text displayer.
        this.playerInterface_.mediaSourceEngine.clearSelectedClosedCaptionId();
      }
      this.cancelUpdate_(state);
      this.abortOperations_(state).catch(() => {});
      this.lastTextMediaStateBeforeUnload_ =
          this.mediaStates_.get(ContentType.TEXT);
      this.mediaStates_.delete(ContentType.TEXT);
      if (state.stream && state.stream.closeSegmentIndex) {
        state.stream.closeSegmentIndex();
      }
    }
    this.currentTextStream_ = null;
  }

  /**
   * Set trick play on or off.
   * If trick play is on, related trick play streams will be used when possible.
   * @param {boolean} on
   */
  setTrickPlay(on) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;

    this.updateSegmentIteratorReverse_();

    const mediaState = this.mediaStates_.get(ContentType.VIDEO);
    if (!mediaState) {
      return;
    }

    const stream = mediaState.stream;
    if (!stream) {
      return;
    }

    shaka.log.debug('setTrickPlay', on);
    if (on) {
      const trickModeVideo = stream.trickModeVideo;
      if (!trickModeVideo) {
        return;  // Can't engage trick play.
      }

      const normalVideo = mediaState.restoreStreamAfterTrickPlay;
      if (normalVideo) {
        return;  // Already in trick play.
      }

      shaka.log.debug('Engaging trick mode stream', trickModeVideo);
      this.switchInternal_(trickModeVideo, /* clearBuffer= */ false,
          /* safeMargin= */ 0, /* force= */ false);

      mediaState.restoreStreamAfterTrickPlay = stream;
    } else {
      const normalVideo = mediaState.restoreStreamAfterTrickPlay;
      if (!normalVideo) {
        return;
      }

      shaka.log.debug('Restoring non-trick-mode stream', normalVideo);
      mediaState.restoreStreamAfterTrickPlay = null;
      this.switchInternal_(normalVideo, /* clearBuffer= */ true,
          /* safeMargin= */ 0, /* force= */ false);
    }
  }


  /**
   * @param {shaka.extern.Variant} variant
   * @param {boolean=} clearBuffer
   * @param {number=} safeMargin
   * @param {boolean=} force
   *   If true, reload the variant even if it did not change.
   * @param {boolean=} adaptation
   *   If true, update the media state to indicate MediaSourceEngine should
   *   reset the timestamp offset to ensure the new track segments are correctly
   *   placed on the timeline.
   */
  switchVariant(
      variant, clearBuffer = false, safeMargin = 0, force = false,
      adaptation = false) {
    const previousVariant = this.currentVariant_;
    this.currentVariant_ = variant;

    if (!this.startupComplete_) {
      // The selected variant will be used in start().
      return;
    }

    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    // Audio-only and video-only variants may be mixed with audio-video ones.
    // A type the new variant adds needs a SourceBuffer, which only a
    // MediaSource reset can add once playback has started.
    let needsReset = false;
    for (const type of [ContentType.AUDIO, ContentType.VIDEO]) {
      const mediaState = this.mediaStates_.get(type);
      const previousStream = previousVariant && (type == ContentType.AUDIO ?
          previousVariant.audio : previousVariant.video);
      if (this.getVariantStream_(type) && (!mediaState ||
          (mediaState.detachedAt != null && !previousStream))) {
        needsReset = true;
      }
    }
    const StreamingEngine = shaka.media.StreamingEngine;
    if (previousVariant &&
        (!previousVariant.audio != !variant.audio ||
            !previousVariant.video != !variant.video) &&
        (StreamingEngine.hasMuxedAudio_(previousVariant) ||
            StreamingEngine.hasMuxedAudio_(variant))) {
      // The audio moves between SourceBuffers.
      needsReset = true;
    }

    for (const type of [ContentType.VIDEO, ContentType.AUDIO]) {
      const stream = this.getVariantStream_(type);
      if (!stream) {
        continue;
      }
      if (!this.mediaStates_.has(type)) {
        // It is buffered after the reset below.
        this.mediaStates_.set(type, this.createMediaState_(stream));
        continue;
      }
      // The reset clears the buffers anyway.
      this.switchInternal_(
          stream, /* clearBuffer= */ clearBuffer && !needsReset,
          /* safeMargin= */ safeMargin, /* force= */ force,
          /* adaptation= */ adaptation);
    }

    if (needsReset) {
      this.reattach_();
      return;
    }
    // A type the new variant doesn't have plays out what is buffered, unless
    // the buffer is being cleared, and its SourceBuffer is then removed.
    for (const type of [ContentType.AUDIO, ContentType.VIDEO]) {
      const mediaState = this.mediaStates_.get(type);
      if (this.getVariantStream_(type) || !mediaState ||
          mediaState.detachedAt != null) {
        continue;
      }
      mediaState.endOfStream = true;
      if (clearBuffer) {
        this.cancelUpdate_(mediaState);
        const presentationTime = this.playerInterface_.getPresentationTime();
        this.abortOperations_(mediaState).catch(() => {});
        this.detach_(mediaState, presentationTime, presentationTime);
      } else if (!mediaState.performingUpdate && !mediaState.updateTimer) {
        this.scheduleUpdate_(mediaState, 0);
      }
    }
  }


  /**
   * @param {shaka.util.ManifestParserUtils.ContentType} type
   * @return {?shaka.extern.Stream} The stream of the current variant for an
   *   audio or video type, or null if it has none (e.g. the video of an
   *   audio-only variant mixed with audio-video ones).
   * @private
   */
  getVariantStream_(type) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    if (!this.currentVariant_) {
      return null;
    }
    if (type == ContentType.AUDIO) {
      return this.currentVariant_.audio;
    }
    if (type == ContentType.VIDEO) {
      return this.currentVariant_.video;
    }
    return null;
  }


  /**
   * @param {shaka.util.ManifestParserUtils.ContentType} type
   * @return {boolean} True for an audio or video type the current variant has
   *   no stream for.
   * @private
   */
  isMissingFromVariant_(type) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    return (type == ContentType.AUDIO || type == ContentType.VIDEO) &&
        !this.getVariantStream_(type);
  }


  /**
   * @param {shaka.extern.Variant} variant
   * @return {boolean} True if the audio of the variant is multiplexed in its
   *   video stream.
   * @private
   */
  static hasMuxedAudio_(variant) {
    return !!variant.video && (variant.video.codecs.includes(',') ||
        (!!variant.audio && variant.audio.isAudioMuxedInVideo));
  }


  /**
   * @param {shaka.extern.Stream} textStream
   */
  async switchTextStream(textStream) {
    this.lastTextMediaStateBeforeUnload_ = null;
    this.currentTextStream_ = textStream;

    if (!this.startupComplete_) {
      // The selected text stream will be used in start().
      return;
    }

    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    goog.asserts.assert(textStream && textStream.type == ContentType.TEXT,
        'Wrong stream type passed to switchTextStream!');

    // In HLS it is possible that the mimetype changes when the media
    // playlist is downloaded, so it is necessary to have the updated data
    // here.
    if (!textStream.segmentIndex) {
      await textStream.createSegmentIndex();
    }

    this.switchInternal_(
        textStream, /* clearBuffer= */ true,
        /* safeMargin= */ 0, /* force= */ false);
  }


  /** Reload the current text stream. */
  reloadTextStream() {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    const mediaState = this.mediaStates_.get(ContentType.TEXT);
    if (mediaState) { // Don't reload if there's no text to begin with.
      this.switchInternal_(
          mediaState.stream, /* clearBuffer= */ true,
          /* safeMargin= */ 0, /* force= */ true);
    }
  }


  /**
   * Handles deferred releases of old SegmentIndexes for the mediaState's
   * content type from a previous update.
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @private
   */
  handleDeferredCloseSegmentIndexes_(mediaState) {
    for (const [key, value] of this.deferredCloseSegmentIndex_.entries()) {
      const streamId = /** @type {string} */ (key);
      const closeSegmentIndex = /** @type {!function()} */ (value);
      if (streamId.includes(mediaState.type)) {
        closeSegmentIndex();
        this.deferredCloseSegmentIndex_.delete(streamId);
      }
    }
  }


  /**
   * Switches to the given Stream. |stream| may be from any Variant.
   *
   * @param {shaka.extern.Stream} stream
   * @param {boolean} clearBuffer
   * @param {number} safeMargin
   * @param {boolean} force
   *   If true, reload the text stream even if it did not change.
   * @param {boolean=} adaptation
   *   If true, update the media state to indicate MediaSourceEngine should
   *   reset the timestamp offset to ensure the new track segments are correctly
   *   placed on the timeline.
   * @private
   */
  switchInternal_(stream, clearBuffer, safeMargin, force, adaptation) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    const type = /** @type {!ContentType} */(stream.type);
    const mediaState = this.mediaStates_.get(type);

    if (!mediaState && stream.type == ContentType.TEXT) {
      this.loadNewTextStream_(stream);
      return;
    }

    goog.asserts.assert(mediaState, 'switch: expected mediaState to exist');
    if (!mediaState) {
      return;
    }

    if (mediaState.restoreStreamAfterTrickPlay) {
      shaka.log.debug('switch during trick play mode', stream);

      // Already in trick play mode, so stick with trick mode tracks if
      // possible.
      if (stream.trickModeVideo) {
        // Use the trick mode stream, but revert to the new selection later.
        mediaState.restoreStreamAfterTrickPlay = stream;
        stream = stream.trickModeVideo;
        shaka.log.debug('switch found trick play stream', stream);
      } else {
        // There is no special trick mode video for this stream!
        mediaState.restoreStreamAfterTrickPlay = null;
        shaka.log.debug('switch found no special trick play stream');
      }
    }

    if (mediaState.stream == stream && !force) {
      const streamTag = shaka.media.StreamingEngine.logPrefix_(mediaState);
      shaka.log.debug('switch: Stream ' + streamTag + ' already active');
      return;
    }

    if (this.audioPrefetchMap_.has(stream)) {
      mediaState.segmentPrefetch = this.audioPrefetchMap_.get(stream);
    } else if (mediaState.segmentPrefetch) {
      mediaState.segmentPrefetch.switchStream(stream);
    }

    // We need compare the streams because we can use reloadTextStream but we
    // don't want download the init segment again because is still valid.
    if (stream.type == ContentType.TEXT && mediaState.stream != stream) {
      // Mime types are allowed to change for text streams.
      // Reinitialize the text parser, but only if we are going to fetch the
      // init segment again.
      const fullMimeType = shaka.util.MimeUtils.getFullType(
          stream.mimeType, stream.codecs);
      this.playerInterface_.mediaSourceEngine.reinitText(
          fullMimeType, stream.external);
    }

    // Releases the segmentIndex of the old stream.
    // Do not close segment indexes we are prefetching.
    if (!this.audioPrefetchMap_.has(mediaState.stream)) {
      if (mediaState.stream.closeSegmentIndex) {
        if (mediaState.performingUpdate) {
          const oldStreamTag =
              shaka.media.StreamingEngine.logPrefix_(mediaState);
          // The ongoing update is still using the old stream's segment
          // reference information.
          // If we close the old stream now, the update will not complete
          // correctly.
          // The next onUpdate_() for this content type will resume the
          // closeSegmentIndex() operation for the old stream once the ongoing
          // update has finished, then immediately create a new segment index.
          this.deferredCloseSegmentIndex_.getOrInsert(
              oldStreamTag, mediaState.stream.closeSegmentIndex);
        } else {
          mediaState.stream.closeSegmentIndex();
        }
      }
    }

    const switchingMuxedAndAlternateAudio =
        mediaState.stream.isAudioMuxedInVideo != stream.isAudioMuxedInVideo;

    mediaState.stream = stream;
    mediaState.segmentIterator = null;
    mediaState.adaptation = !!adaptation;
    if (stream.dependencyStream) {
      mediaState.dependencyMediaState =
          this.createMediaState_(stream.dependencyStream);
    } else {
      mediaState.dependencyMediaState = null;
    }

    this.setupCrossBoundaryListeners_();

    const streamTag = shaka.media.StreamingEngine.logPrefix_(mediaState);
    shaka.log.debug('switch: switching to Stream ' + streamTag);

    if (switchingMuxedAndAlternateAudio) {
      this.clearSourceBufferCache_(mediaState);

      if (stream.isAudioMuxedInVideo) {
        const otherState = this.getOtherAudioVideoState_(mediaState);
        if (otherState) {
          // First, abort all operations in progress on the other stream.
          this.abortOperations_(otherState).catch(() => {});
          this.resetOtherStateForMediaSourceReload_(otherState);

          this.makeAbortDecision_(otherState).catch((error) => {
            if (this.playerInterface_) {
              goog.asserts.assert(error instanceof shaka.util.Error,
                  'Wrong error type!');
              this.playerInterface_.onError(error);
            }
          });
        }
      }
    }

    if (clearBuffer) {
      if (mediaState.clearingBuffer) {
        // We are already going to clear the buffer, but make sure it is also
        // flushed.
        mediaState.waitingToFlushBuffer = true;
      } else if (mediaState.performingUpdate) {
        // We are performing an update, so we have to wait until it's finished.
        // onUpdate_() will call clearBuffer_() when the update has finished.
        // We need to save the safe margin because its value will be needed when
        // clearing the buffer after the update.
        mediaState.waitingToClearBuffer = true;
        mediaState.clearBufferSafeMargin = safeMargin;
        mediaState.waitingToFlushBuffer = true;
      } else {
        // Cancel the update timer, if any.
        this.cancelUpdate_(mediaState);
        // Clear right away.
        this.clearBuffer_(mediaState, /* flush= */ true, safeMargin)
            .catch((error) => {
              if (this.playerInterface_) {
                goog.asserts.assert(error instanceof shaka.util.Error,
                    'Wrong error type!');
                this.playerInterface_.onError(error);
              }
            });
      }
    } else {
      if (!mediaState.performingUpdate && !mediaState.updateTimer) {
        this.scheduleUpdate_(mediaState, 0);
      }
    }

    this.makeAbortDecision_(mediaState).catch((error) => {
      if (this.playerInterface_) {
        goog.asserts.assert(error instanceof shaka.util.Error,
            'Wrong error type!');
        this.playerInterface_.onError(error);
      }
    });
  }


  /**
   * Decide if it makes sense to abort the current operation, and abort it if
   * so.
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @private
   */
  async makeAbortDecision_(mediaState) {
    // If the operation is completed, it will be set to null, and there's no
    // need to abort the request.
    if (!mediaState.operation) {
      return;
    }

    const originalStream = mediaState.stream;
    const originalOperation = mediaState.operation;

    if (!originalStream.segmentIndex) {
      // Create the new segment index so the time taken is accounted for when
      // deciding whether to abort.
      await originalStream.createSegmentIndex();
    }

    const dependencyStream = originalStream.dependencyStream;
    if (dependencyStream && !dependencyStream.segmentIndex) {
      await dependencyStream.createSegmentIndex();
    }

    if (mediaState.operation != originalOperation) {
      // The original operation completed while we were getting a segment index,
      // so there's nothing to do now.
      return;
    }

    if (mediaState.stream != originalStream) {
      // The stream changed again while we were getting a segment index.  We
      // can't carry out this check, since another one might be in progress by
      // now.
      return;
    }

    if (!mediaState.stream.segmentIndex) {
      // The segment index was released while we were getting it, for example
      // by an unload.  There is nothing to compare against, so do nothing.
      return;
    }

    if (this.shouldAbortCurrentRequest_(mediaState)) {
      shaka.log.info('Aborting current segment request.');
      mediaState.operation.abort();
    }
  }

  /**
   * Returns whether we should abort the current request.
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @return {boolean}
   * @private
   */
  shouldAbortCurrentRequest_(mediaState) {
    goog.asserts.assert(mediaState.operation,
        'Abort logic requires an ongoing operation!');
    goog.asserts.assert(mediaState.stream && mediaState.stream.segmentIndex,
        'Abort logic requires a segment index');

    const presentationTime = this.playerInterface_.getPresentationTime();
    const bufferEnd =
        this.playerInterface_.mediaSourceEngine.bufferEnd(mediaState.type);

    // The next segment to append from the current stream.  This doesn't
    // account for a pending network request and will likely be different from
    // that since we just switched.
    const timeNeeded = this.getTimeNeeded_(mediaState, presentationTime);
    const index = mediaState.stream.segmentIndex.find(timeNeeded);
    const newSegment =
        index == null ? null : mediaState.stream.segmentIndex.get(index);

    let newSegmentSize = newSegment ? newSegment.getSize() : null;
    if (newSegment && !newSegmentSize) {
      // compute approximate segment size using stream bandwidth
      const duration = newSegment.getEndTime() - newSegment.getStartTime();
      const bandwidth = mediaState.stream.bandwidth ||
        // If we don't have a stream bandwidth (it happens i.e. in HLS)
        // look into average variant bandwidth instead.
        // It's not an ideal estimation, but still better than nothing.
        this.currentVariant_.bandwidth;
      // bandwidth is in bits per second, and the size is in bytes
      newSegmentSize = duration * bandwidth / 8;
    }

    // We don't have enough information about possible new segment size.
    // It's safer though to abort current request than wishing it will succeed
    // in reasonable time.
    if (!newSegmentSize) {
      return true;
    }

    // When switching, we'll need to download the init segment.
    const init = newSegment.initSegmentReference;
    if (init) {
      newSegmentSize += init.getSize() || 0;
    }

    const bandwidthEstimate = this.playerInterface_.getBandwidthEstimate();

    // The estimate is in bits per second, and the size is in bytes.  The time
    // remaining is in seconds after this calculation.
    const timeToFetchNewSegment = (newSegmentSize * 8) / bandwidthEstimate;

    // If the new segment can be finished in time without risking a buffer
    // underflow, we should abort the old one and switch.
    const bufferedAhead = (bufferEnd || 0) - presentationTime;
    const safetyBuffer = this.config_.rebufferingGoal;
    const safeBufferedAhead = bufferedAhead - safetyBuffer;
    if (timeToFetchNewSegment < safeBufferedAhead) {
      return true;
    }

    // If the thing we want to switch to will be done more quickly than what
    // we've got in progress, we should abort the old one and switch.
    const bytesRemaining = mediaState.operation.getBytesRemaining();
    if (bytesRemaining > newSegmentSize) {
      return true;
    }

    // Otherwise, complete the operation in progress.
    return false;
  }


  /**
   * Notifies the StreamingEngine that the playhead has moved to a valid time
   * within the presentation timeline.
   */
  seeked() {
    if (!this.playerInterface_ || this.destroyer_.destroyed()) {
      // Destroyed, or being destroyed.  The Player keeps forwarding seeks
      // while it waits for the destruction, which aborts the operations in
      // progress, but the timers are already gone.
      return;
    }

    const presentationTime = this.playerInterface_.getPresentationTime();
    const crossBoundarySeek =
        this.crossBoundarySeekTarget_ != null &&
        shaka.util.NumberUtils.isFloatEqual(
            presentationTime,
            this.crossBoundarySeekTarget_,
            shaka.media.StreamingEngine.CROSS_BOUNDARY_SEEK_TOLERANCE_);
    this.crossBoundarySeekTarget_ = null;

    // The seek that restores the playhead after a MediaSource reset always
    // lands outside the new, empty buffer.  It must not allow another
    // recovery right away, or a decoder that keeps failing resets the
    // MediaSource forever.
    // See https://github.com/shaka-project/shaka-player/issues/11140
    const restoreSeek = this.restoreSeekPending_;
    this.restoreSeekPending_ = false;

    if (!crossBoundarySeek) {
      // A user seek superseded or followed the internal boundary seek.
      // mediaState.seeked will carry any required reset through the normal
      // path.
      this.crossBoundaryResetPending_ = false;
    }

    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    for (const mediaState of this.mediaStates_.values()) {
      if (this.shouldReattach_(mediaState, presentationTime)) {
        // The other streams' buffers are rebuilt by the reset anyway, so do
        // not clear them first.
        this.reattach_();
        return;
      }
    }

    const newTimeIsBuffered = (type) => {
      return this.playerInterface_.mediaSourceEngine.isBuffered(
          type, presentationTime);
    };

    let streamCleared = false;
    for (const type of this.mediaStates_.keys()) {
      const mediaState = this.mediaStates_.get(type);
      const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);

      if (this.isMissingFromVariant_(type)) {
        // The current variant has no stream for it, so it plays out what is
        // buffered at the new time, if anything.
        if (mediaState.detachedAt == null && !mediaState.performingUpdate &&
            !mediaState.updateTimer) {
          this.scheduleUpdate_(mediaState, 0);
        }
        continue;
      }

      if (mediaState.detachedAt != null) {
        // There is no SourceBuffer for this type, and nothing to play here.
        continue;
      }

      if (!crossBoundarySeek && !newTimeIsBuffered(type)) {
        if (!restoreSeek) {
          this.lastMediaSourceReset_ = 0;
        }
        if (mediaState.segmentPrefetch) {
          mediaState.segmentPrefetch.resetPosition();
        }
        if (mediaState.type === ContentType.AUDIO) {
          for (const prefetch of this.audioPrefetchMap_.values()) {
            prefetch.resetPosition();
          }
        }
        mediaState.segmentIterator = null;
        const bufferEnd =
            this.playerInterface_.mediaSourceEngine.bufferEnd(type);
        const somethingBuffered = bufferEnd != null;

        // Don't clear the buffer unless something is buffered.  This extra
        // check prevents extra, useless calls to clear the buffer.
        if (somethingBuffered || mediaState.performingUpdate) {
          this.forceClearBuffer_(mediaState);
          streamCleared = true;
        }

        // If there is an operation in progress, stop it now.
        if (mediaState.operation) {
          mediaState.operation.abort();
          shaka.log.debug(logPrefix, 'Aborting operation due to seek');
          mediaState.operation = null;
        }

        // The pts has shifted from the seek, invalidating captions currently
        // in the text buffer. Thus, clear and reset the caption parser.
        if (type === ContentType.TEXT) {
          this.playerInterface_.mediaSourceEngine.resetCaptionParser();
        }

        // Mark the media state as having seeked, so that the new buffers know
        // that they will need to be at a new position (for sequence mode).
        mediaState.seeked = true;
      }

      if (crossBoundarySeek && !mediaState.clearingBuffer &&
          !mediaState.performingUpdate && !mediaState.updateTimer) {
        this.scheduleUpdate_(mediaState, 0);
      }
    }

    if (this.shouldUseCrossBoundaryLogic_()) {
      // We might have seeked near a boundary, forward time in case MSE does not
      // recover due to segment misalignment near the boundary.
      this.forwardTimeForCrossBoundary_();
    }

    if (!streamCleared) {
      shaka.log.debug(
          '(all): seeked: buffered seek: presentationTime=' + presentationTime);
    }
  }


  /**
   * Clear the buffer for a given stream.  Unlike clearBuffer_, this will handle
   * cases where a MediaState is performing an update.  After this runs, the
   * MediaState will have a pending update.
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @private
   */
  forceClearBuffer_(mediaState) {
    const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);

    if (mediaState.clearingBuffer) {
      // We're already clearing the buffer, so we don't need to clear the
      // buffer again.
      shaka.log.debug(logPrefix, 'clear: already clearing the buffer');
      return;
    }

    if (mediaState.waitingToClearBuffer) {
      // May not be performing an update, but an update will still happen.
      // See: https://github.com/shaka-project/shaka-player/issues/334
      shaka.log.debug(logPrefix, 'clear: already waiting');
      return;
    }

    if (mediaState.performingUpdate) {
      // We are performing an update, so we have to wait until it's finished.
      // onUpdate_() will call clearBuffer_() when the update has finished.
      shaka.log.debug(logPrefix, 'clear: currently updating');
      mediaState.waitingToClearBuffer = true;
      // We can set the offset to zero to remember that this was a call to
      // clearAllBuffers.
      mediaState.clearBufferSafeMargin = 0;
      return;
    }

    const type = mediaState.type;
    if (this.playerInterface_.mediaSourceEngine.bufferStart(type) == null) {
      // Nothing buffered.
      shaka.log.debug(logPrefix, 'clear: nothing buffered');
      if (mediaState.updateTimer == null) {
        // Note: an update cycle stops when we buffer to the end of the
        // presentation, or when we raise an error.
        this.scheduleUpdate_(mediaState, 0);
      }
      return;
    }

    // An update may be scheduled, but we can just cancel it and clear the
    // buffer right away. Note: clearBuffer_() will schedule the next update.
    shaka.log.debug(logPrefix, 'clear: handling right now');
    this.cancelUpdate_(mediaState);
    this.clearBuffer_(mediaState, /* flush= */ false, 0).catch((error) => {
      if (this.playerInterface_) {
        goog.asserts.assert(error instanceof shaka.util.Error,
            'Wrong error type!');
        this.playerInterface_.onError(error);
      }
    });
  }


  /**
   * Initializes the initial streams and media states.  This will schedule
   * updates for the given types.
   *
   * @param {!Map<number, shaka.media.SegmentPrefetch>} segmentPrefetchById
   * @return {!Promise}
   * @private
   */
  async initStreams_(segmentPrefetchById) {
    goog.asserts.assert(this.config_,
        'StreamingEngine configure() must be called before init()!');

    if (!this.currentVariant_) {
      shaka.log.error('init: no Streams chosen');
      throw new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.STREAMING,
          shaka.util.Error.Code.STREAMING_ENGINE_STARTUP_INVALID_STATE);
    }

    /**
     * @type {!Map<shaka.util.ManifestParserUtils.ContentType,
     *              shaka.extern.Stream>}
     */
    const streamsByType = this.getStreamsByType_(/* includeText= */ true);

    // Init MediaSourceEngine.
    const mediaSourceEngine = this.playerInterface_.mediaSourceEngine;

    await mediaSourceEngine.init(streamsByType,
        this.manifest_.sequenceMode,
        this.manifest_.type,
        this.manifest_.ignoreManifestTimestampsInSegmentsMode,
    );
    this.destroyer_.ensureNotDestroyed();

    // Ignore async errors
    this.updateDuration().catch(() => {});

    for (const type of streamsByType.keys()) {
      const stream = streamsByType.get(type);
      if (!this.mediaStates_.has(type)) {
        const mediaState = this.createMediaState_(stream);
        const segmentPrefetch = segmentPrefetchById.get(stream.id);
        if (segmentPrefetch) {
          segmentPrefetch.replaceFetchDispatcher(
              (reference, stream, streamDataCallback) => {
                return this.dispatchPrefetch_(
                    reference, stream, streamDataCallback);
              });
          mediaState.segmentPrefetch = segmentPrefetch;
        }
        this.mediaStates_.set(type, mediaState);
        this.scheduleUpdate_(mediaState, 0);
      }
    }

    this.setupCrossBoundaryListeners_();
  }


  /**
   * Creates a media state.
   *
   * @param {shaka.extern.Stream} stream
   * @return {shaka.media.StreamingEngine.MediaState_}
   * @private
   */
  createMediaState_(stream) {
    /** @type {!shaka.media.StreamingEngine.MediaState_} */
    const mediaState = {
      stream,
      type: /** @type {shaka.util.ManifestParserUtils.ContentType} */(
        stream.type),
      segmentIterator: null,
      segmentPrefetch: this.createSegmentPrefetch_(stream),
      lastSegmentReference: null,
      lastInitSegmentReference: null,
      lastTimestampOffset: null,
      lastAppendWindowStart: null,
      lastAppendWindowEnd: null,
      lastCodecs: null,
      lastMimeType: null,
      restoreStreamAfterTrickPlay: null,
      endOfStream: false,
      performingUpdate: false,
      updateTimer: null,
      updateId: 0,
      waitingToClearBuffer: false,
      clearBufferSafeMargin: 0,
      waitingToFlushBuffer: false,
      clearingBuffer: false,
      // The playhead might be seeking on startup, if a start time is set, so
      // start "seeked" as true.
      seeked: true,
      adaptation: false,
      recovering: false,
      hasError: false,
      operation: null,
      dependencyMediaState: null,
      detachedAt: null,
      detachedEndTime: null,
      detaching: false,
      resets: 0,
    };
    if (stream.dependencyStream) {
      mediaState.dependencyMediaState =
          this.createMediaState_(stream.dependencyStream);
    }
    return mediaState;
  }

  /**
   * Creates a media state.
   *
   * @param {shaka.extern.Stream} stream
   * @return {shaka.media.SegmentPrefetch | null}
   * @private
   */
  createSegmentPrefetch_(stream) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    if (this.manifest_.type == shaka.media.ManifestParser.MSF) {
      return null;
    }
    if (stream.type === ContentType.VIDEO &&
        this.config_.disableVideoPrefetch) {
      return null;
    }
    if (stream.type === ContentType.AUDIO &&
        this.config_.disableAudioPrefetch) {
      return null;
    }
    const MimeUtils = shaka.util.MimeUtils;
    const CEA608_MIME = MimeUtils.CEA608_CLOSED_CAPTION_MIMETYPE;
    const CEA708_MIME = MimeUtils.CEA708_CLOSED_CAPTION_MIMETYPE;
    if (stream.type === ContentType.TEXT &&
        (stream.mimeType == CEA608_MIME || stream.mimeType == CEA708_MIME)) {
      return null;
    }
    if (stream.type === ContentType.TEXT &&
        this.config_.disableTextPrefetch) {
      return null;
    }
    if (this.audioPrefetchMap_.has(stream)) {
      return this.audioPrefetchMap_.get(stream);
    }
    const type = /** @type {!shaka.util.ManifestParserUtils.ContentType} */
        (stream.type);
    const mediaState = this.mediaStates_.get(type);
    const currentSegmentPrefetch = mediaState && mediaState.segmentPrefetch;
    if (currentSegmentPrefetch &&
      stream === currentSegmentPrefetch.getStream()) {
      return currentSegmentPrefetch;
    }
    if (this.config_.segmentPrefetchLimit > 0) {
      const reverse = this.playerInterface_.getPlaybackRate() < 0;
      return new shaka.media.SegmentPrefetch(
          this.config_.segmentPrefetchLimit,
          stream,
          (reference, stream, streamDataCallback) => {
            return this.dispatchPrefetch_(
                reference, stream, streamDataCallback);
          },
          reverse,
          this.playerInterface_.shouldPrefetchNextSegment,
          this.playerInterface_.getPlaybackRate,
          // Don't prefetch a reference a skip range may drop.  Conservative
          // while a range's alignment is unresolved (it may still be carved),
          // so we don't prefetch in-range segments the frontier will discard.
          (reference) =>
            !this.skipRangeController_.mayBeSkipped(
                reference.startTime, reference.endTime));
    }
    return null;
  }

  /**
   * Populates the prefetch map depending on the configuration
   * @private
   */
  updatePrefetchMapForAudio_() {
    const prefetchLimit = this.config_.segmentPrefetchLimit;
    const prefetchLanguages = this.config_.prefetchAudioLanguages;
    const LanguageUtils = shaka.util.LanguageUtils;

    for (const variant of this.manifest_.variants) {
      if (!variant.audio) {
        continue;
      }

      if (this.audioPrefetchMap_.has(variant.audio)) {
        // if we already have a segment prefetch,
        // update it's prefetch limit and if the new limit isn't positive,
        // remove the segment prefetch from our prefetch map.
        const prefetch = this.audioPrefetchMap_.get(variant.audio);
        prefetch.resetLimit(prefetchLimit);
        if (!(prefetchLimit > 0) ||
            !prefetchLanguages.some(
                (lang) => LanguageUtils.areLanguageCompatible(
                    variant.audio.language, lang))
        ) {
          const type = /** @type {!shaka.util.ManifestParserUtils.ContentType}*/
            (variant.audio.type);
          const mediaState = this.mediaStates_.get(type);
          const currentSegmentPrefetch = mediaState &&
              mediaState.segmentPrefetch;
          // if this prefetch isn't the current one, we want to clear it
          if (prefetch !== currentSegmentPrefetch) {
            prefetch.clearAll();
          }
          this.audioPrefetchMap_.delete(variant.audio);
        }
        continue;
      }

      // don't try to create a new segment prefetch if the limit isn't positive.
      if (prefetchLimit <= 0) {
        continue;
      }

      // only create a segment prefetch if its language is configured
      // to be prefetched
      if (!prefetchLanguages.some(
          (lang) => LanguageUtils.areLanguageCompatible(
              variant.audio.language, lang))) {
        continue;
      }

      // use the helper to create a segment prefetch to ensure that existing
      // objects are reused.
      const segmentPrefetch = this.createSegmentPrefetch_(variant.audio);

      // if a segment prefetch wasn't created, skip the rest
      if (!segmentPrefetch) {
        continue;
      }

      if (!variant.audio.segmentIndex) {
        variant.audio.createSegmentIndex();
      }

      this.audioPrefetchMap_.set(variant.audio, segmentPrefetch);
    }
  }

  /**
   * Sets the MediaSource's duration.
   * @return {!Promise}
   */
  async updateDuration() {
    const isInfiniteLiveStreamDurationSupported =
        shaka.media.Capabilities.isInfiniteLiveStreamDurationSupported();
    const duration = this.manifest_.presentationTimeline.getDuration();
    this.liveSeekableRangeEventManager_.removeAll();
    if (duration < Infinity) {
      if (isInfiniteLiveStreamDurationSupported) {
        if (this.updateLiveSeekableRangeTimer_) {
          this.updateLiveSeekableRangeTimer_.stop();
        }
        this.playerInterface_.mediaSourceEngine.clearLiveSeekableRange();
      }
      // A finite duration on a dynamic presentation, such as an HLS EVENT
      // playlist, moves with every manifest update.  On HLS it is the end of
      // the shortest playlist.  Media can already be buffered past it, when
      // one playlist is a segment ahead of the other, or when transmuxed
      // video ends a frame after its playlist time.  Some browsers (Chrome)
      // accept such a reduction and remove the last frames, which leaves a
      // gap in the buffer that the next segment doesn't fill.  So never let
      // it cut into buffered media.
      const keepBufferedMedia =
          this.manifest_.presentationTimeline.isDynamic();
      await this.playerInterface_.mediaSourceEngine.setDuration(
          duration, keepBufferedMedia);
    } else {
      // Set the media source live duration as Infinity if the platform supports
      // it.
      if (isInfiniteLiveStreamDurationSupported) {
        await this.playerInterface_.mediaSourceEngine.setDuration(Infinity);
        if (this.updateLiveSeekableRangeTimer_) {
          this.updateLiveSeekableRangeTimer_.tickNow();
          this.liveSeekableRangeEventManager_.listenOnce(
              this.playerInterface_.video, 'timeupdate', () => {
                this.updateLiveSeekableRangeTimer_.tickNow()
                    .tickEvery(/* seconds= */ 0.5);
              });
        }
      } else {
        // Not all platforms support infinite durations, so set a finite
        // duration so we can append segments and so the user agent can seek.
        this.playerInterface_.mediaSourceEngine.setDuration(Math.pow(2, 32));
      }
    }
  }


  /**
   * Called when |mediaState|'s update timer has expired.
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @suppress {suspiciousCode} The compiler assumes that updateTimer can't
   *   change during the await, and so complains about the null check.
   * @private
   */
  async onUpdate_(mediaState) {
    this.destroyer_.ensureNotDestroyed();

    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);

    // Sanity check.
    goog.asserts.assert(
        !mediaState.performingUpdate && (mediaState.updateTimer != null),
        logPrefix + ' unexpected call to onUpdate_()');
    if (mediaState.performingUpdate || (mediaState.updateTimer == null)) {
      return;
    }

    goog.asserts.assert(
        !mediaState.clearingBuffer, logPrefix +
        ' onUpdate_() should not be called when clearing the buffer');
    if (mediaState.clearingBuffer) {
      return;
    }

    mediaState.updateTimer = null;
    const updateId = mediaState.updateId;

    // Handle pending buffer clears.
    if (mediaState.waitingToClearBuffer) {
      // Note: clearBuffer_() will schedule the next update.
      shaka.log.debug(logPrefix, 'skipping update and clearing the buffer');
      await this.clearBuffer_(
          mediaState, mediaState.waitingToFlushBuffer,
          mediaState.clearBufferSafeMargin);
      return;
    }

    // If stream switches happened during the previous update_() for this
    // content type, close out the old streams that were switched away from.
    // Even if we had switched away from the active stream 'A' during the
    // update_(), e.g. (A -> B -> A), closing 'A' is permissible here since we
    // will immediately re-create it in the logic below.
    this.handleDeferredCloseSegmentIndexes_(mediaState);

    // Make sure the segment index exists. If not, create the segment index.
    // A type missing from the current variant doesn't fetch anything.
    if (!mediaState.stream.segmentIndex &&
        !this.isMissingFromVariant_(mediaState.type)) {
      const thisStream = mediaState.stream;

      const prevCodecs = mediaState.stream.codecs;
      const prevMimeType = mediaState.stream.mimeType;

      try {
        await mediaState.stream.createSegmentIndex();
      } catch (error) {
        if (updateId == mediaState.updateId &&
            thisStream == mediaState.stream) {
          mediaState.hasError = true;
          await this.handleStreamingError_(mediaState, error);
        }
        return;
      }

      // In HLS, it may happen that the codecs or the mimetype are not known
      // until we parse the media playlist, so it may be necessary to restart
      // the chosen text parser.
      if (mediaState.type === ContentType.TEXT &&
          (prevCodecs != mediaState.stream.codecs ||
          prevMimeType != mediaState.stream.mimeType)) {
        const mimeType = shaka.util.MimeUtils.getFullType(
            mediaState.stream.mimeType, mediaState.stream.codecs);
        this.playerInterface_.mediaSourceEngine.reinitText(
            mimeType, mediaState.stream.external);
      }

      if (thisStream != mediaState.stream) {
        // We switched streams while in the middle of this async call to
        // createSegmentIndex.  Abandon this update and schedule a new one if
        // there's not already one pending.
        // Releases the segmentIndex of the old stream.
        if (thisStream.closeSegmentIndex) {
          goog.asserts.assert(!mediaState.stream.segmentIndex,
              'mediaState.stream should not have segmentIndex yet.');
          thisStream.closeSegmentIndex();
        }
        if (!mediaState.performingUpdate && !mediaState.updateTimer) {
          this.scheduleUpdate_(mediaState, 0);
        }
        return;
      }
    }

    // If the stream has a dependency, make sure its segment index exists.
    if (mediaState.dependencyMediaState) {
      if (!mediaState.dependencyMediaState.stream.segmentIndex) {
        try {
          await mediaState.dependencyMediaState.stream.createSegmentIndex();
        } catch (error) {
          shaka.log.warning(
              'Could not create segment index for dependency', error);
        }
      }
    }

    if (updateId != mediaState.updateId || mediaState.clearingBuffer) {
      return;
    }

    // Update the MediaState.
    try {
      const delay = this.update_(mediaState);
      if (delay != null) {
        this.scheduleUpdate_(mediaState, delay);
        mediaState.hasError = false;
      }
    } catch (error) {
      await this.handleStreamingError_(mediaState, error);
      return;
    }

    if (mediaState.type === ContentType.TEXT) {
      // MSE endOfStream() closes MediaSource, not TextEngine, so skip here.
      return;
    }
    const mediaStates = [];
    if (mediaState.stream && !mediaState.stream.isAudioMuxedInVideo) {
      mediaStates.push(mediaState);
    }
    const otherType = mediaState.type === ContentType.AUDIO ?
        ContentType.VIDEO : ContentType.AUDIO;
    const otherMediaState = this.mediaStates_.get(otherType);
    if (otherMediaState && otherMediaState.stream &&
        !otherMediaState.stream.isAudioMuxedInVideo) {
      mediaStates.push(otherMediaState);
    }

    // Check if we've buffered to the end of the presentation.  We delay adding
    // the audio and video media states, so it is possible for the text stream
    // to be the only state and buffer to the end.  So we need to wait until we
    // have completed startup to determine if we have reached the end.
    if (this.startupComplete_ &&
        mediaStates.every((ms) => ms.endOfStream)) {
      shaka.log.v1(logPrefix, 'calling endOfStream()...');
      await this.playerInterface_.mediaSourceEngine.endOfStream();
      this.destroyer_.ensureNotDestroyed();

      // If the media segments don't reach the end, then we need to update the
      // timeline duration to match the final media duration to avoid
      // buffering forever at the end.
      // We should only do this if the duration needs to shrink.
      // Growing it by less than 1ms can actually cause buffering on
      // replay, as in https://github.com/shaka-project/shaka-player/issues/979
      // On some platforms, this can spuriously be 0, so ignore this case.
      // https://github.com/shaka-project/shaka-player/issues/1967,
      const duration = this.playerInterface_.mediaSourceEngine.getDuration();
      if (duration != 0 &&
          duration < this.manifest_.presentationTimeline.getDuration()) {
        this.manifest_.presentationTimeline.setDuration(duration);
      }
    }
  }


  /**
   * Updates the given MediaState.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @return {?number} The number of seconds to wait until updating again or
   *   null if another update does not need to be scheduled.
   * @private
   */
  update_(mediaState) {
    goog.asserts.assert(this.manifest_, 'manifest_ should not be null');
    goog.asserts.assert(this.config_, 'config_ should not be null');

    const ContentType = shaka.util.ManifestParserUtils.ContentType;

    // Do not schedule update for closed captions text mediaState, since closed
    // captions are embedded in video streams.
    if (shaka.media.StreamingEngine.isEmbeddedText_(mediaState)) {
      this.playerInterface_.mediaSourceEngine.setSelectedClosedCaptionId(
          mediaState.stream.originalId || '');
      return null;
    } else if (mediaState.type == ContentType.TEXT) {
      // Disable embedded captions if not desired (e.g. if transitioning from
      // embedded to not-embedded captions).
      this.playerInterface_.mediaSourceEngine.clearSelectedClosedCaptionId();
    }

    // Only skip audio streams when audio is muxed in video.
    // Video streams with muxed audio should still be processed.
    if (mediaState.stream.isAudioMuxedInVideo &&
        mediaState.type == ContentType.AUDIO) {
      return null;
    }

    // Errors can sometimes cause the media state to become closed on Safari.
    // Recover from this by scheduling a reset.
    if (mediaState.type != ContentType.TEXT &&
        this.playerInterface_.mediaSourceEngine.closed()) {
      this.resetMediaSource(/* force= */ true);
      return null;
    }

    // Update updateIntervalSeconds according to our current playbackrate,
    // and always considering a minimum of 1.
    const updateIntervalSeconds = this.config_.updateIntervalSeconds /
        Math.max(1, Math.abs(this.playerInterface_.getPlaybackRate()));

    // Streams that ended before the other one, or that the current variant
    // doesn't have, fetch nothing, so handle them even when streaming is not
    // allowed. ManagedMediaSource disallows it once enough is buffered, which
    // would otherwise keep them attached.
    if (this.isMissingFromVariant_(mediaState.type)) {
      return this.updateMissing_(mediaState,
          this.getPresentationTime_(), updateIntervalSeconds);
    }
    if (mediaState.detachedAt != null) {
      return this.updateDetached_(mediaState,
          this.getPresentationTime_(), updateIntervalSeconds);
    }
    if (this.playerInterface_.getPlaybackRate() >= 0) {
      const endTime = this.getEarlyEndTime_(mediaState);
      const presentationTime = this.getPresentationTime_();
      if (endTime != null &&
          this.getTimeNeeded_(mediaState, presentationTime) >=
              endTime - 1e-3) {
        return this.updateEndedEarly_(
            mediaState, presentationTime, endTime, updateIntervalSeconds);
      }
    }

    if (!this.playerInterface_.mediaSourceEngine.isStreamingAllowed() &&
        mediaState.type != ContentType.TEXT) {
      // It is not allowed to add segments yet, so we schedule an update to
      // check again later. So any prediction we make now could be terribly
      // invalid soon.
      return updateIntervalSeconds / 2;
    }

    const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);

    // Compute how far we've buffered ahead of the playhead.
    const presentationTime = this.getPresentationTime_();

    // When the playback rate is negative we are moving backwards, so the buffer
    // is filled behind the playhead instead of ahead of it.  Several of the
    // checks below need to account for this reversed direction.
    const reverse = this.playerInterface_.getPlaybackRate() < 0;

    if (mediaState.type === ContentType.AUDIO) {
      // evict all prefetched segments that are before the presentationTime
      for (const stream of this.audioPrefetchMap_.keys()) {
        const prefetch = this.audioPrefetchMap_.get(stream);
        prefetch.evict(presentationTime, /* clearInitSegments= */ true);
        prefetch.prefetchSegmentsByTime(presentationTime);
      }
    }

    // Get the next timestamp we need.
    const timeNeeded = this.getTimeNeeded_(mediaState, presentationTime);
    shaka.log.v2(logPrefix, 'timeNeeded=' + timeNeeded);

    // Get the amount of content we have buffered, accounting for drift.  This
    // is only used to determine if we have meet the buffering goal.  This
    // should be the same method that PlayheadObserver uses.  In reverse we
    // measure the content buffered behind the playhead instead.
    let bufferedAhead = reverse ?
        this.playerInterface_.mediaSourceEngine.bufferedBehindOf(
            mediaState.type, presentationTime) :
        this.playerInterface_.mediaSourceEngine.bufferedAheadOf(
            mediaState.type, presentationTime);

    // If the content if muxed audio+video, we will only have one media state,
    // but MediaSource will have an additional SourceBuffer for audio.  In this
    // case, we must also check how much audio is buffered, and take the
    // minimum of the two.  This matches to the buffering management system,
    // which sees only the intersection of audio & video.  Without this check,
    // we can end up with playback hung in some edge cases.
    if (mediaState.type == ContentType.VIDEO &&
        !this.mediaStates_.has(ContentType.AUDIO)) {
      if (this.playerInterface_.mediaSourceEngine.hasSourceBufferFor(
          ContentType.AUDIO)) {
        const audioBufferedAhead = reverse ?
            this.playerInterface_.mediaSourceEngine.bufferedBehindOf(
                ContentType.AUDIO, presentationTime) :
            this.playerInterface_.mediaSourceEngine.bufferedAheadOf(
                ContentType.AUDIO, presentationTime);
        bufferedAhead = Math.min(bufferedAhead, audioBufferedAhead);
      }
    }

    shaka.log.v2(logPrefix,
        'update_:',
        'presentationTime=' + presentationTime,
        'bufferedAhead=' + bufferedAhead);

    const unscaledBufferingGoal = Math.max(
        this.config_.rebufferingGoal, this.config_.bufferingGoal);

    const scaledBufferingGoal = Math.max(1,
        unscaledBufferingGoal * this.bufferingScale_);

    // Once a SourceBuffer has run out of quota, the buffer is limited by the
    // number of bytes that fit instead of by the reduced goal in seconds.  A
    // stream with a lower bitrate can then buffer more seconds, and one with
    // a higher bitrate buffers less without running into the quota again.
    // Types that have not run out of quota are not limited.
    let bufferingGoal = scaledBufferingGoal;
    let bufferedBytesLimitMet = false;
    if (!reverse && this.bufferedBytesLimits_.size) {
      const bytesLimit = this.bufferedBytesLimits_.get(mediaState.type);
      const bytesPerSecond = this.getBytesPerSecond_(mediaState);
      if (bytesLimit == null) {
        bufferingGoal = Math.max(1, unscaledBufferingGoal);
      } else if (bytesPerSecond) {
        bufferingGoal = Math.max(1, unscaledBufferingGoal);
        const bytesAhead = this.playerInterface_.mediaSourceEngine
            .bufferedBytes(mediaState.type, presentationTime, Infinity);
        const lastSegmentReference = mediaState.lastSegmentReference;
        const segmentDuration = lastSegmentReference ?
            lastSegmentReference.endTime - lastSegmentReference.startTime :
            this.manifest_.presentationTimeline.getMaxSegmentDuration();
        // Like the goal in seconds, this never keeps less than a second
        // buffered.  A segment that is larger than the limit is then
        // appended anyway, since waiting for longer would not make room for
        // it.
        bufferedBytesLimitMet = bufferedAhead >= 1 &&
            bytesAhead + bytesPerSecond * segmentDuration > bytesLimit;
      }
    }

    // Check if we've buffered to the end of the presentation.
    const timeUntilEnd =
        this.manifest_.presentationTimeline.isDynamic() ? Infinity :
        this.manifest_.presentationTimeline.getDuration() - timeNeeded;
    const oneMicrosecond = 1e-6;

    const bufferEnd =
      this.playerInterface_.mediaSourceEngine.bufferEnd(mediaState.type);

    if (!reverse && timeUntilEnd < oneMicrosecond && !!bufferEnd) {
      // We shouldn't rebuffer if the playhead is close to the end of the
      // presentation.
      shaka.log.debug(logPrefix, 'buffered to end of presentation');
      mediaState.endOfStream = true;

      if (mediaState.type == ContentType.VIDEO) {
        // Since the text stream of CEA closed captions doesn't have update
        // timer, we have to set the text endOfStream based on the video
        // stream's endOfStream state.
        const textState = this.mediaStates_.get(ContentType.TEXT);
        if (textState &&
            shaka.media.StreamingEngine.isEmbeddedText_(textState)) {
          textState.endOfStream = true;
        }

        // Since the audio stream muxed in video doesn't have an update timer,
        // we have to set the audio endOfStream based on the video stream's
        // endOfStream state.
        const audioState = this.mediaStates_.get(ContentType.AUDIO);
        if (audioState && audioState.stream.isAudioMuxedInVideo) {
          audioState.endOfStream = true;
        }
      }
      return null;
    }
    mediaState.endOfStream = false;

    if (reverse) {
      // When playing in reverse the buffer is filled behind the playhead, so
      // the boundary we can reach is the start of the presentation, not the
      // end.  Once we've buffered back to it there is nothing more to fetch.
      const seekRangeStart =
          this.manifest_.presentationTimeline.getSeekRangeStart();
      if (bufferEnd != null && timeNeeded <= seekRangeStart + oneMicrosecond) {
        shaka.log.debug(logPrefix, 'buffered to start of presentation');
        return null;
      }
    }

    if (bufferedAhead > 0 && this.config_.stopFetchingOnPause &&
        this.playerInterface_.video.paused) {
      shaka.log.v2(logPrefix, 'video paused');

      // Do not try to predict the next update.  Just poll according to
      // configuration (seconds).
      return updateIntervalSeconds / 2;
    }

    // If we've buffered to the buffering goal then schedule an update.
    if (bufferedAhead >= bufferingGoal || bufferedBytesLimitMet) {
      shaka.log.v2(logPrefix, 'buffering goal met');

      // Do not try to predict the next update.  Just poll according to
      // configuration (seconds).
      return updateIntervalSeconds / 2;
    }

    // Lack of segment iterator is the best indicator stream has changed.
    const streamChanged = !mediaState.segmentIterator;
    const reference = this.getSegmentReferenceNeeded_(
        mediaState, presentationTime, bufferEnd);
    if (!reference) {
      // When close to end but no buffer exists and no segment
      // reference found, mark as end of stream instead of
      // retrying indefinitely. Only for static content.
      if (!this.manifest_.presentationTimeline.isDynamic() &&
          timeUntilEnd < oneMicrosecond) {
        shaka.log.info(logPrefix,
            'Close to end with no buffer and no segment reference.',
            'Marking as end of stream.');
        mediaState.endOfStream = true;

        if (mediaState.type == ContentType.VIDEO) {
          // Since the text stream of CEA closed captions doesn't have update
          // timer, we have to set the text endOfStream based on the video
          // stream's endOfStream state.
          const textState = this.mediaStates_.get(ContentType.TEXT);
          if (textState &&
              shaka.media.StreamingEngine.isEmbeddedText_(textState)) {
            textState.endOfStream = true;
          }
        }
        return null;
      }

      // The segment could not be found, does not exist, or is not available.
      // In any case just try again... if the manifest is incomplete or is not
      // being updated then we'll idle forever; otherwise, we'll end up getting
      // a SegmentReference eventually.
      let lastSegmentDuration = Infinity;
      const lastSegmentReference = mediaState.lastSegmentReference;
      if (lastSegmentReference) {
        lastSegmentDuration =
            lastSegmentReference.endTime - lastSegmentReference.startTime;
      }
      return Math.min(lastSegmentDuration / 2, updateIntervalSeconds);
    }

    // Update some values mid stream for the initSegmentReference.
    const lastInitSegRef = mediaState.lastInitSegmentReference;
    const initSegRef = reference.initSegmentReference;
    if (lastInitSegRef && initSegRef &&
        shaka.media.InitSegmentReference.equal(initSegRef, lastInitSegRef)
    ) {
      // During live, the boundaryEnd of the last period as we do not know the
      // full duration. When live to VOD, we suddenly do know.
      // Make sure we update the boundaryEnd or else we'll discard the
      // segments due to a mismatch.
      lastInitSegRef.boundaryEnd = initSegRef.boundaryEnd;
    }

    // Get media state adaptation and reset this value. By guarding it during
    // actual stream change we ensure it won't be cleaned by accident on regular
    // append.
    let adaptation = false;
    if (streamChanged && mediaState.adaptation) {
      adaptation = true;
      mediaState.adaptation = false;
    }

    // Do not let any one stream get far ahead of any other.
    let minTimeNeeded = Infinity;
    let maxTimeNeeded = -Infinity;
    for (const otherState of this.mediaStates_.values()) {
      // Do not consider embedded captions or muxed audio in this calculation.
      // It could lead to hangs in streaming.
      if (shaka.media.StreamingEngine.isEmbeddedText_(otherState) ||
          otherState.stream.isAudioMuxedInVideo) {
        continue;
      }
      // Nor streams that don't buffer anything else.
      if (otherState.detachedAt != null ||
          this.isMissingFromVariant_(otherState.type)) {
        continue;
      }
      // If there is no next segment, ignore this stream.  This happens with
      // text when there's a Period with no text in it.
      if (otherState.segmentIterator && !otherState.segmentIterator.current()) {
        continue;
      }

      const timeNeeded = this.getTimeNeeded_(otherState, presentationTime);
      minTimeNeeded = Math.min(minTimeNeeded, timeNeeded);
      maxTimeNeeded = Math.max(maxTimeNeeded, timeNeeded);
    }

    const maxSegmentDuration =
        this.manifest_.presentationTimeline.getMaxSegmentDuration();
    // Counting segments assumes a segment is a meaningful slice of time. On
    // packagings where one reference is one frame the allowance collapses to
    // tens of milliseconds, so a stream is throttled the instant it appends
    // anything and pays updateIntervalSeconds for it. The media types then
    // ping-pong, each appending a frame or two and sleeping, which pins the
    // COMBINED append rate far below what either of them needs.
    //
    // The floor is expressed in seconds because that is what the rule is
    // actually about — how far apart the streams may drift — and it binds
    // only when a segment is shorter than it, so multi-second segments are
    // unaffected.
    const maxRunAhead = Math.max(
        maxSegmentDuration *
            shaka.media.StreamingEngine.MAX_RUN_AHEAD_SEGMENTS_,
        shaka.media.StreamingEngine.MIN_RUN_AHEAD_SECONDS_);
    // When playing in reverse, "ahead" means earlier in time, so a stream that
    // has buffered further back has a smaller timeNeeded.  Compare against the
    // stream that is buffered the furthest in the direction of playback.
    const runAhead = reverse ?
        maxTimeNeeded - timeNeeded :
        timeNeeded - minTimeNeeded;
    if (runAhead >= maxRunAhead) {
      // Wait and give other media types time to catch up to this one.
      // For example, let video buffering catch up to audio buffering before
      // fetching another audio segment.
      shaka.log.v2(logPrefix, 'waiting for other streams to buffer');
      return updateIntervalSeconds;
    }

    if (mediaState.segmentPrefetch && mediaState.segmentIterator &&
        !this.audioPrefetchMap_.has(mediaState.stream)) {
      // This will prevent duplicate segments from being downloaded when we
      // are close to the live edge.
      const fudgeTime = 0.001;
      mediaState.segmentPrefetch.evict(reference.startTime + fudgeTime);
      mediaState.segmentPrefetch.prefetchSegmentsByTime(reference.startTime)
          // We're treating this call as sync here, so ignore async errors
          // to not propagate them further.
          .catch(() => {});
    }

    if (this.shouldUseCrossBoundaryLogic_() &&
        this.discardReferenceByBoundary_(mediaState, reference)) {
      // Return null as we do not want to fetch and append segments outside
      // of the current boundary.
      return null;
    }

    const p = this.fetchAndAppend_(mediaState, presentationTime, reference,
        adaptation);
    p.catch(() => {});  // TODO(#1993): Handle asynchronous errors.
    if (mediaState.dependencyMediaState) {
      this.fetchAndAppendDependency_(
          mediaState.dependencyMediaState, presentationTime,
          scaledBufferingGoal);
    }
    return null;
  }


  /**
   * Gets the end time of a stream that ends before the other audio or video
   * stream, so its SourceBuffer can be detached to let the other one play on.
   * Returns null otherwise.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @return {?number}
   * @private
   */
  getEarlyEndTime_(mediaState) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    if (this.manifest_.presentationTimeline.isDynamic() ||
        mediaState.stream.isAudioMuxedInVideo ||
        (mediaState.type != ContentType.AUDIO &&
            mediaState.type != ContentType.VIDEO)) {
      return null;
    }
    const audioState = this.mediaStates_.get(ContentType.AUDIO);
    if (mediaState.type == ContentType.VIDEO && audioState &&
        audioState.stream.isAudioMuxedInVideo) {
      // The video stream carries the audio too.
      return null;
    }
    const endTime = shaka.media.StreamingEngine.getStreamEndTime_(
        mediaState.stream);
    if (endTime == null) {
      return null;
    }
    const otherType = mediaState.type == ContentType.AUDIO ?
        ContentType.VIDEO : ContentType.AUDIO;
    const otherState = this.mediaStates_.get(otherType);
    if (!otherState || otherState.stream.isAudioMuxedInVideo ||
        this.isMissingFromVariant_(otherType)) {
      return null;
    }
    const otherEndTime = shaka.media.StreamingEngine.getStreamEndTime_(
        otherState.stream);
    if (otherEndTime == null || otherEndTime <= endTime + 1e-3) {
      return null;
    }
    // Segment indexes of multi-Period presentations span all the Periods, so
    // this also ensures the stream does not come back in a later Period.
    return endTime;
  }


  /**
   * @param {shaka.extern.Stream} stream
   * @return {?number} The end time of the last segment, or null if unknown.
   * @private
   */
  static getStreamEndTime_(stream) {
    const index = stream.segmentIndex;
    if (!index) {
      return null;
    }
    /** @type {?number} */
    let endTime = null;
    /** @param {!shaka.media.SegmentIndex} segmentIndex */
    const updateEndTime = (segmentIndex) => {
      const numReferences = segmentIndex.getNumReferences();
      const reference = numReferences ? segmentIndex.get(
          segmentIndex.getNumEvicted() + numReferences - 1) : null;
      if (reference) {
        endTime = reference.endTime;
      }
    };
    if (index instanceof shaka.media.MetaSegmentIndex) {
      // Its own list of references is empty. The last one is in the last
      // index with any.
      index.forEachIndex(updateEndTime);
    } else {
      updateEndTime(index);
    }
    return endTime;
  }


  /**
   * Updates a stream that has appended its last segment while the other audio
   * or video stream goes on. Once the playhead reaches the end of its buffer,
   * its SourceBuffer is detached, since MSE would otherwise wait for it
   * forever. This avoids appending synthetic samples, which would not be valid
   * for every codec, nor for encrypted content.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {number} presentationTime
   * @param {number} endTime
   * @param {number} updateIntervalSeconds
   * @return {?number}
   * @private
   */
  updateEndedEarly_(
      mediaState, presentationTime, endTime, updateIntervalSeconds) {
    const StreamingEngine = shaka.media.StreamingEngine;
    const logPrefix = StreamingEngine.logPrefix_(mediaState);
    // Let MSE end once the other stream has appended its last segment too.
    mediaState.endOfStream = true;

    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    const otherType = mediaState.type == ContentType.AUDIO ?
        ContentType.VIDEO : ContentType.AUDIO;
    const otherState = this.mediaStates_.get(otherType);
    const otherEndTime = otherState &&
        StreamingEngine.getStreamEndTime_(otherState.stream);
    if (otherEndTime == null ||
        otherEndTime - endTime <= StreamingEngine.MIN_DETACH_TAIL_) {
      // The other stream goes on so little that it is all buffered by the
      // time the playhead gets here, and endOfStream() lets it play out.
      shaka.log.debug(logPrefix, 'ended slightly before the other stream');
      return null;
    }

    const playbackRate =
        Math.max(1, Math.abs(this.playerInterface_.getPlaybackRate()));
    const tolerance = this.getDetachTolerance_();
    const bufferEnd =
        this.playerInterface_.mediaSourceEngine.bufferEnd(mediaState.type);
    if (bufferEnd != null && presentationTime < bufferEnd - tolerance) {
      // Play out what is buffered first. The playhead can stop slightly
      // before the buffer end due to codec padding, so do not wait for it.
      return Math.min((bufferEnd - tolerance - presentationTime) /
          playbackRate, updateIntervalSeconds);
    }

    if (this.playerInterface_.mediaSourceEngine.ended()) {
      // The other stream has appended its last segment too, and an ended
      // MediaSource plays it out on its own. Safari stalls if a SourceBuffer
      // is removed from it.
      shaka.log.debug(logPrefix, 'ended before the other stream');
      return null;
    }

    this.detach_(mediaState, presentationTime, endTime);
    return null;
  }


  /**
   * Updates the stream of a type that the current variant doesn't have (e.g.
   * the video after switching to an audio-only variant). It plays out what
   * is buffered, and its SourceBuffer is then detached, since MSE would
   * otherwise wait for it forever.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {number} presentationTime
   * @param {number} updateIntervalSeconds
   * @return {?number}
   * @private
   */
  updateMissing_(mediaState, presentationTime, updateIntervalSeconds) {
    mediaState.endOfStream = true;
    if (mediaState.detachedAt != null) {
      // A switch to a variant that has it brings it back.
      return mediaState.detaching ? updateIntervalSeconds / 2 : null;
    }
    const mediaSourceEngine = this.playerInterface_.mediaSourceEngine;
    const playbackRate = this.playerInterface_.getPlaybackRate();
    const rate = Math.max(1, Math.abs(playbackRate));
    const tolerance = this.getDetachTolerance_();
    const buffered = playbackRate < 0 ?
        mediaSourceEngine.bufferedBehindOf(mediaState.type, presentationTime) :
        mediaSourceEngine.bufferedAheadOf(mediaState.type, presentationTime);
    if (buffered > tolerance) {
      // Play out what is buffered first. The playhead can stop slightly
      // before the buffer end due to codec padding, so do not wait for it.
      return Math.min((buffered - tolerance) / rate, updateIntervalSeconds);
    }
    if (mediaSourceEngine.ended()) {
      // An ended MediaSource plays the other streams out on its own, and
      // Safari stalls if a SourceBuffer is removed from it. Check again,
      // since appending after a seek opens it again.
      return updateIntervalSeconds;
    }
    this.detach_(mediaState, presentationTime, presentationTime);
    return null;
  }


  /**
   * Updates a stream whose SourceBuffer is detached.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {number} presentationTime
   * @param {number} updateIntervalSeconds
   * @return {?number}
   * @private
   */
  updateDetached_(mediaState, presentationTime, updateIntervalSeconds) {
    mediaState.endOfStream = true;
    if (mediaState.detaching) {
      return updateIntervalSeconds / 2;
    }
    if (this.shouldReattach_(mediaState, presentationTime)) {
      this.reattach_();
      return null;
    }
    // Keep watching while playing backwards, since the playhead goes back to
    // where the stream has content. Otherwise, a seek or a switch wakes us up.
    return this.playerInterface_.getPlaybackRate() < 0 ?
        updateIntervalSeconds : null;
  }


  /**
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {number} presentationTime
   * @return {boolean} True if the stream is detached and has content to play
   *   at or after the playhead.
   * @private
   */
  shouldReattach_(mediaState, presentationTime) {
    if (mediaState.detachedAt == null || mediaState.detaching ||
        this.isMissingFromVariant_(mediaState.type) ||
        this.playerInterface_.mediaSourceEngine.isReloadingMediaSource()) {
      // While a reset restores the position, the playhead reads 0. A type
      // the current variant doesn't have comes back with a switch.
      return false;
    }
    const StreamingEngine = shaka.media.StreamingEngine;
    const playbackRate =
        Math.max(1, Math.abs(this.playerInterface_.getPlaybackRate()));
    const tolerance = StreamingEngine.DETACH_TOLERANCE_ * playbackRate;
    if (presentationTime < mediaState.detachedAt - tolerance) {
      // We went back to where the stream has content.
      return true;
    }
    // A stream switch may have brought content after the detach point.
    const endTime = StreamingEngine.getStreamEndTime_(mediaState.stream);
    return endTime == null ||
        (endTime > mediaState.detachedEndTime + 1e-3 &&
            endTime > presentationTime + tolerance);
  }


  /**
   * How close to the end of its content the playhead must get before the
   * SourceBuffer of a stream is detached.
   *
   * The playhead can stop slightly before the buffer end due to codec padding.
   * On platforms that need gap padding (e.g. Tizen), it stalls much further
   * before it, so the SourceBuffer is detached as well once playback stops
   * within that padding.
   *
   * @return {number}
   * @private
   */
  getDetachTolerance_() {
    const StreamingEngine = shaka.media.StreamingEngine;
    const playbackRate =
        Math.max(1, Math.abs(this.playerInterface_.getPlaybackRate()));
    const tolerance = StreamingEngine.DETACH_TOLERANCE_ * playbackRate;
    const video = this.playerInterface_.video;
    if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA &&
        !video.seeking) {
      return Math.max(tolerance, this.config_.gapPadding);
    }
    return tolerance;
  }


  /**
   * Removes the SourceBuffer of a stream that has nothing else to play.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {number} presentationTime
   * @param {number} endTime
   * @private
   */
  async detach_(mediaState, presentationTime, endTime) {
    const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);
    shaka.log.debug(logPrefix, 'detaching the SourceBuffer at',
        presentationTime, 'since the stream ends at', endTime);
    mediaState.detachedAt = presentationTime;
    mediaState.detachedEndTime = endTime;
    mediaState.detaching = true;
    try {
      if (!shaka.device.DeviceFactory.getDevice()
          .supportsSourceBufferRemoval()) {
        // Recreate the MediaSource without it instead.
        await this.resetWithoutDetached_();
      } else {
        await this.playerInterface_.mediaSourceEngine.removeSourceBuffer(
            mediaState.type);
      }
    } catch (error) {
      mediaState.detaching = false;
      if (!this.playerInterface_ || mediaState.detachedAt == null) {
        // Destroyed or reattached in the meantime.
        return;
      }
      mediaState.detachedAt = null;
      mediaState.detachedEndTime = null;
      await this.handleStreamingError_(
          mediaState, /** @type {!shaka.util.Error} */ (error));
      return;
    }
    mediaState.detaching = false;
    if (!this.playerInterface_ || mediaState.detachedAt == null) {
      // Destroyed, or reattached by a reset queued after the removal.
      return;
    }
    if (!mediaState.performingUpdate && !mediaState.updateTimer) {
      // Check whether a seek or a switch happened during the removal.
      this.scheduleUpdate_(mediaState, 0);
    }
  }


  /**
   * Recreates the MediaSource without the detached SourceBuffers, and buffers
   * the other streams again from the playhead.
   *
   * @return {!Promise}
   * @private
   */
  async resetWithoutDetached_() {
    for (const mediaState of this.mediaStates_.values()) {
      if (mediaState.detachedAt == null) {
        mediaState.segmentIterator = null;
        mediaState.lastSegmentReference = null;
      }
    }
    await this.resetMediaSource(/* force= */ true);
  }


  /**
   * Recreates the detached SourceBuffers with a MediaSource reset, and
   * buffers again from the playhead.
   *
   * @private
   */
  reattach_() {
    shaka.log.debug('(all): reattaching the detached SourceBuffers');
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    const presentationTime = this.getPresentationTime_();
    // The streams buffer again from the playhead, which reads 0 until the
    // reset restores it.
    this.reattachTime_ = presentationTime;
    for (const type of [ContentType.AUDIO, ContentType.VIDEO]) {
      const stream = this.getVariantStream_(type);
      let mediaState = this.mediaStates_.get(type);
      if (!stream) {
        if (mediaState && mediaState.detachedAt == null) {
          // The reset leaves it out, since the current variant doesn't have
          // it.
          mediaState.detachedAt = presentationTime;
          mediaState.detachedEndTime = presentationTime;
          mediaState.endOfStream = true;
        }
        continue;
      }
      if (!mediaState) {
        mediaState = this.createMediaState_(stream);
        this.mediaStates_.set(type, mediaState);
      }
      mediaState.detachedAt = null;
      mediaState.detachedEndTime = null;
      mediaState.segmentIterator = null;
      mediaState.lastSegmentReference = null;
      mediaState.endOfStream = false;
      mediaState.seeked = true;
    }
    this.resetMediaSource(/* force= */ true).catch((error) => {
      if (this.playerInterface_) {
        this.playerInterface_.onError(
            /** @type {!shaka.util.Error} */ (error));
      }
    });
  }


  /**
   * @return {number} The playhead position, or where it is restored to while
   *   a reset to reattach the SourceBuffers is in progress.
   * @private
   */
  getPresentationTime_() {
    if (this.reattachTime_ != null) {
      if (this.playerInterface_.mediaSourceEngine.isReloadingMediaSource()) {
        return this.reattachTime_;
      }
      this.reattachTime_ = null;
    }
    return this.playerInterface_.getPresentationTime();
  }


  /**
   * Gets the next timestamp needed. Returns the playhead's position if the
   * buffer is empty; otherwise, returns the time at which the last segment
   * appended ends.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {number} presentationTime
   * @return {number} The next timestamp needed.
   * @private
   */
  getTimeNeeded_(mediaState, presentationTime) {
    // Get the next timestamp we need. We must use |lastSegmentReference|
    // to determine this and not the actual buffer for two reasons:
    //   1. Actual segments end slightly before their advertised end times, so
    //      the next timestamp we need is actually larger than |bufferEnd|.
    //   2. There may be drift (the timestamps in the segments are ahead/behind
    //      of the timestamps in the manifest), but we need drift-free times
    //      when comparing times against the presentation timeline.
    if (!mediaState.lastSegmentReference) {
      return this.skipRangeController_.timeNeededPast(presentationTime);
    }

    // When playing in reverse we fill the buffer behind the playhead, so the
    // next timestamp we need is the start of the last appended segment (the
    // point from which we continue fetching earlier segments).  Skip ranges
    // are not applied during reverse playback.
    if (this.playerInterface_.getPlaybackRate() < 0) {
      return mediaState.lastSegmentReference.startTime;
    }

    return this.skipRangeController_.timeNeededPast(
        mediaState.lastSegmentReference.endTime);
  }


  /**
   * Gets the SegmentReference of the next segment needed.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {number} presentationTime
   * @param {?number} bufferEnd
   * @return {shaka.media.SegmentReference} The SegmentReference of the
   *   next segment needed. Returns null if a segment could not be found, does
   *   not exist, or is not available.
   * @private
   */
  getSegmentReferenceNeeded_(mediaState, presentationTime, bufferEnd) {
    const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);
    goog.asserts.assert(
        mediaState.stream.segmentIndex,
        'segment index should have been generated already');

    if (mediaState.segmentIterator) {
      // Something is buffered from the same Stream.  Use the current position
      // in the segment index.  This is updated via next() after each segment is
      // appended.
      let ref = mediaState.segmentIterator.current();
      if (ref && mediaState.lastSegmentReference) {
        // In HLS sometimes the segment iterator adds or removes segments very
        // quickly, so we have to be sure that we do not add the last segment
        // again, tolerating a difference of 2ms.
        const NumberUtils = shaka.util.NumberUtils;
        const lastStartTime = mediaState.lastSegmentReference.startTime;
        const lastEndTime = mediaState.lastSegmentReference.endTime;
        if (NumberUtils.isFloatEqual(lastStartTime, ref.startTime, 0.002) &&
            NumberUtils.isFloatEqual(lastEndTime, ref.endTime, 0.002)) {
          ref = mediaState.segmentIterator.next().value;
        }
      }
      return this.advanceRefPastSkipRanges_(mediaState, ref);
    } else if (mediaState.lastSegmentReference || bufferEnd) {
      // Something is buffered from another Stream.
      const reverse = this.playerInterface_.getPlaybackRate() < 0;
      let time;
      if (reverse) {
        // In reverse we extend the buffer backwards, so we continue from the
        // earliest buffered point.  Subtract a small epsilon so the lookup
        // lands on the segment *before* the current buffer start, rather than
        // the first already-buffered segment.
        const bufferStart = this.playerInterface_.mediaSourceEngine
            .bufferStart(mediaState.type);
        const refStart = mediaState.lastSegmentReference ?
            mediaState.lastSegmentReference.startTime :
            null;
        let frontier = bufferStart;
        if (refStart != null && (frontier == null || refStart < frontier)) {
          frontier = refStart;
        }
        time = frontier != null ? frontier - 1e-3 : bufferEnd;
      } else {
        time = mediaState.lastSegmentReference ?
            mediaState.lastSegmentReference.endTime :
            bufferEnd;
      }
      goog.asserts.assert(time != null, 'Should have a time to search');
      shaka.log.v1(
          logPrefix, 'looking up segment from new stream endTime:', time);

      if (mediaState.stream.segmentIndex) {
        mediaState.segmentIterator =
            mediaState.stream.segmentIndex.getIteratorForTime(
                time, /* allowNonIndependent= */ false, reverse);
      }
      const ref = mediaState.segmentIterator &&
          mediaState.segmentIterator.next().value;
      if (ref == null) {
        shaka.log.warning(logPrefix, 'cannot find segment', 'endTime:', time);
      }
      return this.advanceRefPastSkipRanges_(mediaState, ref);
    } else {
      // Nothing is buffered.  Start at the playhead time.

      // If there's positive drift then we need to adjust the lookup time, and
      // may wind up requesting the previous segment to be safe.
      // inaccurateManifestTolerance should be 0 for low latency streaming.
      let inaccurateTolerance =
          (this.manifest_.sequenceMode || this.shouldUseCrossBoundaryLogic_() ||
          this.manifest_.type === shaka.media.ManifestParser.MSF) ?
          0 : this.config_.inaccurateManifestTolerance;
      let lookupTime = Math.max(presentationTime - inaccurateTolerance, 0);
      const duration = this.playerInterface_.mediaSourceEngine.getDuration();
      const maxDifference =
          shaka.media.StreamingEngine.LOOKUP_TIME_DURATION_THRESHOLD_;
      if (Math.abs(lookupTime - duration) < maxDifference) {
        inaccurateTolerance = maxDifference;
        lookupTime = Math.max(presentationTime - inaccurateTolerance, 0);
      }

      shaka.log.v1(logPrefix, 'looking up segment',
          'lookupTime:', lookupTime,
          'presentationTime:', presentationTime);

      const reverse = this.playerInterface_.getPlaybackRate() < 0;
      let ref = null;
      if (inaccurateTolerance) {
        if (mediaState.stream.segmentIndex) {
          mediaState.segmentIterator =
              mediaState.stream.segmentIndex.getIteratorForTime(
                  lookupTime, /* allowNonIndependent= */ false, reverse);
        }
        ref = mediaState.segmentIterator &&
            mediaState.segmentIterator.next().value;
      }
      if (!ref) {
        // If we can't find a valid segment with the drifted time, look for a
        // segment with the presentation time.
        if (mediaState.stream.segmentIndex) {
          mediaState.segmentIterator =
              mediaState.stream.segmentIndex.getIteratorForTime(
                  presentationTime, /* allowNonIndependent= */ false, reverse);
        }
        ref = mediaState.segmentIterator &&
            mediaState.segmentIterator.next().value;
      }
      // Skip initial missing segments (eg: EXT-X-GAP)
      while (ref?.getStatus() === shaka.media.SegmentReference.Status.MISSING) {
        ref = mediaState.segmentIterator?.next().value ?? null;
      }
      // Skip segments that fall within an active skip range.
      ref = this.advanceRefPastSkipRanges_(mediaState, ref);
      if (ref == null) {
        shaka.log.warning(logPrefix, 'cannot find segment',
            'lookupTime:', lookupTime,
            'presentationTime:', presentationTime);
      }
      return ref;
    }
  }


  /**
   * Fetches and appends the given segment. Sets up the given MediaState's
   * associated SourceBuffer and evicts segments if either are required
   * beforehand. Schedules another update after completing successfully.
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {number} presentationTime
   * @param {!shaka.media.SegmentReference} reference
   * @param {boolean} adaptation
   * @private
   */
  async fetchAndAppend_(mediaState, presentationTime, reference, adaptation) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    const StreamingEngine = shaka.media.StreamingEngine;
    const logPrefix = StreamingEngine.logPrefix_(mediaState);

    shaka.log.v1(logPrefix,
        'fetchAndAppend_:',
        'presentationTime=' + presentationTime,
        'reference.startTime=' + reference.startTime,
        'reference.endTime=' + reference.endTime);

    // Subtlety: The playhead may move while asynchronous update operations are
    // in progress, so we should avoid calling playhead.getTime() in any
    // callbacks. Furthermore, switch() or seeked() may be called at any time,
    // so we store the old iterator.  This allows the mediaState to change and
    // we'll update the old iterator.
    const stream = mediaState.stream;
    const iter = mediaState.segmentIterator;
    const resets = mediaState.resets;
    // A reset recreates the SourceBuffers, which need the init segment again,
    // and aborts the fetch, but a fetch that already finished (e.g. a
    // prefetched segment) still gets here.  Don't append it to the new
    // SourceBuffer.
    const ensureNotReset = () => {
      if (mediaState.resets != resets) {
        throw new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.PLAYER,
            shaka.util.Error.Code.OPERATION_ABORTED);
      }
    };

    mediaState.performingUpdate = true;

    try {
      if (reference.getStatus() ==
          shaka.media.SegmentReference.Status.MISSING) {
        throw new shaka.util.Error(
            shaka.util.Error.Severity.RECOVERABLE,
            shaka.util.Error.Category.NETWORK,
            shaka.util.Error.Code.SEGMENT_MISSING);
      }
      await this.initSourceBuffer_(mediaState, reference, adaptation);
      this.destroyer_.ensureNotDestroyed();
      if (this.fatalError_) {
        return;
      }
      ensureNotReset();

      shaka.log.v2(logPrefix, 'fetching segment');
      const isReadableStreamSupported = window.ReadableStream;
      const lowLatencyMode = this.config_.lowLatencyMode &&
          this.manifest_.isLowLatency;
      let appendBufferInfo = {
        mediaTimestamp: null,
      };
      if (shaka.media.StreamingEngine.isChunkedAppend(
          this.manifest_, this.config_.lowLatencyMode, stream, reference)) {
        let remaining = new Uint8Array(0);
        let processingResult = false;
        let callbackCalled = false;
        let streamDataCallbackError;
        const streamDataCallback = async (data) => {
          if (processingResult) {
            // If the fallback result processing was triggered, don't also
            // append the buffer here.  In theory this should never happen,
            // but it does on some older TVs.
            return;
          }
          callbackCalled = true;
          this.destroyer_.ensureNotDestroyed();
          if (this.fatalError_) {
            return;
          }
          try {
            // Append the data with complete boxes.
            // Every time streamDataCallback gets called, append the new data
            // to the remaining data.
            // Find the last fully completed Mdat box, and slice the data into
            // two parts: the first part with completed Mdat boxes, and the
            // second part with an incomplete box.
            // Append the first part, and save the second part as remaining
            // data, and handle it with the next streamDataCallback call.
            remaining = shaka.util.Uint8ArrayUtils.concat(remaining, data);
            let sawMDAT = false;
            let offset = 0;
            new shaka.util.Mp4Parser()
                .box('mdat', (box) => {
                  offset = box.size + box.start;
                  sawMDAT = true;
                })
                .parse(remaining, /* partialOkay= */ false,
                    /* isChunkedData= */ true);
            if (sawMDAT) {
              const dataToAppend = remaining.subarray(0, offset);
              remaining = remaining.subarray(offset);
              ensureNotReset();
              const nextAppendBufferInfo = await this.append_(
                  mediaState, presentationTime, stream, reference, dataToAppend,
                  /* isChunkedData= */ true, adaptation);
              // Keep the timestamp from the first chunk that exposes one. In
              // low-latency mode, segmentappended describes the whole segment,
              // not the last chunk.
              if (appendBufferInfo.mediaTimestamp == null) {
                appendBufferInfo = nextAppendBufferInfo;
              }

              if (mediaState.segmentPrefetch && mediaState.segmentIterator) {
                mediaState.segmentPrefetch.prefetchSegmentsByTime(
                    reference.startTime, /* skipFirst= */ true);
              }
            }
          } catch (error) {
            streamDataCallbackError = error;
          }
        };

        const result =
            await this.fetch_(mediaState, reference, streamDataCallback);
        if (streamDataCallbackError) {
          throw streamDataCallbackError;
        }
        if (!callbackCalled) {
          // In some environments, we might be forced to use network plugins
          // that don't support streamDataCallback. In those cases, as a
          // fallback, append the buffer here.
          processingResult = true;
          this.destroyer_.ensureNotDestroyed();
          if (this.fatalError_) {
            return;
          }

          // If the text stream gets switched between fetch_() and append_(),
          // the new text parser is initialized, but the new init segment is
          // not fetched yet.  That would cause an error in
          // TextParser.parseMedia().
          // See http://b/168253400
          if (mediaState.waitingToClearBuffer) {
            shaka.log.info(logPrefix, 'waitingToClearBuffer, skip append');
            mediaState.performingUpdate = false;
            this.scheduleUpdate_(mediaState, 0);
            return;
          }

          ensureNotReset();
          appendBufferInfo = await this.append_(
              mediaState, presentationTime, stream, reference, result,
              /* chunkedData= */ false, adaptation);
        }

        if (mediaState.segmentPrefetch && mediaState.segmentIterator) {
          mediaState.segmentPrefetch.prefetchSegmentsByTime(
              reference.startTime, /* skipFirst= */ true);
        }
      } else {
        if (lowLatencyMode && !isReadableStreamSupported) {
          shaka.log.warning('Low latency streaming mode is enabled, but ' +
            'ReadableStream is not supported by the browser.');
        }
        const fetchSegment = this.fetch_(mediaState, reference);
        const result = await fetchSegment;
        this.destroyer_.ensureNotDestroyed();
        if (this.fatalError_) {
          return;
        }
        this.destroyer_.ensureNotDestroyed();

        // If the text stream gets switched between fetch_() and append_(), the
        // new text parser is initialized, but the new init segment is not
        // fetched yet.  That would cause an error in TextParser.parseMedia().
        // See http://b/168253400
        if (mediaState.waitingToClearBuffer) {
          shaka.log.info(logPrefix, 'waitingToClearBuffer, skip append');
          mediaState.performingUpdate = false;
          this.scheduleUpdate_(mediaState, 0);
          return;
        }

        // A skippable skip range may cover this segment (declared before the
        // fetch, or reached while it was in flight); discard it so the next
        // update skips past the range.  (containingActiveRange is buffer-
        // independent by design -- see its doc.)
        if (this.skipRangeController_.containingActiveRange(
            reference.startTime, reference.endTime)) {
          shaka.log.info(
              logPrefix, 'segment now within a skip range, skip append');
          mediaState.performingUpdate = false;
          if (!mediaState.updateTimer) {
            this.scheduleUpdate_(mediaState, 0);
          }
          return;
        }

        ensureNotReset();
        appendBufferInfo = await this.append_(
            mediaState, presentationTime, stream, reference, result,
            /* chunkedData= */ false, adaptation);
      }

      this.destroyer_.ensureNotDestroyed();
      if (this.fatalError_) {
        return;
      }
      // move to next segment after appending the current segment.
      mediaState.lastSegmentReference = reference;
      const newRef = iter.next().value;
      shaka.log.v2(logPrefix, 'advancing to next segment', newRef);

      mediaState.performingUpdate = false;
      mediaState.recovering = false;
      this.updateBytesPerSecond_(mediaState, stream, reference);

      const info = this.playerInterface_.mediaSourceEngine.getBufferedInfo();
      const buffered = info[mediaState.type];
      // Convert the buffered object to a string capture its properties on
      // WebOS.
      shaka.log.v1(logPrefix, 'finished fetch and append',
          JSON.stringify(buffered));

      if (!mediaState.waitingToClearBuffer) {
        this.notifySegmentAppended_(mediaState, reference,
            /* isDependency= */ false, appendBufferInfo.mediaTimestamp);
      }

      // Cancel the update timer, if any.
      this.cancelUpdate_(mediaState);
      // Update right away.
      this.scheduleUpdate_(mediaState, 0);
    } catch (error) {
      this.destroyer_.ensureNotDestroyed(error);
      if (this.fatalError_) {
        return;
      }
      goog.asserts.assert(error instanceof shaka.util.Error,
          'Should only receive a Shaka error');
      if (mediaState.resets != resets) {
        // A reset aborted it, and has already scheduled the next update. The
        // abort can be slow to take effect, e.g. while a response filter runs.
        shaka.log.v1(logPrefix, 'fetch and append aborted by a reset');
        return;
      }

      mediaState.performingUpdate = false;

      if ((error.code == shaka.util.Error.Code.OPERATION_ABORTED ||
          error.category == shaka.util.Error.Category.NETWORK) &&
          mediaState.segmentPrefetch) {
        mediaState.segmentPrefetch.removeReference(reference);
        if (reference.initSegmentReference) {
          mediaState.segmentPrefetch.removeReference(
              reference.initSegmentReference);
        }
      }

      if (error.code == shaka.util.Error.Code.OPERATION_ABORTED) {
        // If the network slows down, abort the current fetch request and start
        // a new one, and ignore the error message.
        mediaState.performingUpdate = false;
        this.cancelUpdate_(mediaState);
        this.scheduleUpdate_(mediaState, 0);
      } else if (mediaState.type == ContentType.TEXT &&
          this.config_.ignoreTextStreamFailures) {
        if (error.code == shaka.util.Error.Code.BAD_HTTP_STATUS) {
          shaka.log.warning(logPrefix,
              'Text stream failed to download. Proceeding without it.');
        } else {
          shaka.log.warning(logPrefix,
              'Text stream failed to parse. Proceeding without it.');
        }
        this.mediaStates_.delete(ContentType.TEXT);
      } else if (error.code == shaka.util.Error.Code.QUOTA_EXCEEDED_ERROR) {
        await this.handleQuotaExceeded_(mediaState, error, reference);
      } else {
        shaka.log.error(logPrefix, 'failed fetch and append: code=' +
            error.code);
        mediaState.hasError = true;

        error.severity = shaka.util.Error.Severity.CRITICAL;
        await this.handleStreamingError_(mediaState, error);
      }
    }
  }


  /**
   * Fetches and appends a dependency media state
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {number} segmentTime
   * @param {number} bufferingGoal
   * @private
   */
  async fetchAndAppendDependency_(mediaState, segmentTime, bufferingGoal) {
    const dependencyStream = mediaState.stream;
    const segmentIndex = dependencyStream.segmentIndex;
    const iterator =
        segmentIndex && segmentIndex.getIteratorForTime(segmentTime);
    let reference = iterator && iterator.next().value;

    // If the reference has already been requested, advance to the next one
    // to avoid requesting the same segment multiple times
    while (reference && this.requestedDependencySegments_.includes(
        reference.startTime)) {
      reference = iterator && iterator.next().value;
    }

    if (reference) {
      const initSegmentReference = reference.initSegmentReference;
      if (initSegmentReference && !shaka.media.InitSegmentReference.equal(
          initSegmentReference, mediaState.lastInitSegmentReference)) {
        mediaState.lastInitSegmentReference = initSegmentReference;
        try {
          const init = await this.fetch_(mediaState, initSegmentReference);
          if (!this.playerInterface_) {
            // Already destroyed.
            return;
          }
          this.playerInterface_.mediaSourceEngine.appendDependency(
              init, 0, dependencyStream);
          this.requestedDependencySegments_ = [];
        } catch (e) {
          mediaState.lastInitSegmentReference = null;
          throw e;
        }
      }
      if (!mediaState.lastSegmentReference ||
          mediaState.lastSegmentReference != reference) {
        mediaState.lastSegmentReference = reference;
        try {
          const result = await this.fetch_(mediaState, reference);
          if (!this.playerInterface_) {
            // Already destroyed.
            return;
          }
          this.playerInterface_.mediaSourceEngine.appendDependency(
              result, 0, dependencyStream);
          this.requestedDependencySegments_.push(reference.startTime);
        } catch (e) {
          mediaState.lastSegmentReference = null;
          throw e;
        }
        if (!this.playerInterface_) {
          // Already destroyed.
          return;
        }

        if (!mediaState.waitingToClearBuffer) {
          this.notifySegmentAppended_(mediaState, reference,
              /* isDependency= */ true, /* mediaTimestamp= */ null);
        }

        const newestRequestedSegment =
            Math.max(0, ...this.requestedDependencySegments_);
        const presentationTime = this.playerInterface_.getPresentationTime();

        // Prefetch dependency segments if the segments we have buffered so far
        // are behind the buffering goal
        if (presentationTime + bufferingGoal > newestRequestedSegment) {
          await this.fetchAndAppendDependency_(mediaState, reference.startTime,
              bufferingGoal);
        }
      }
    }
  }


  /**
   * Clear per-stream error states and retry any failed streams.
   * @param {number} delaySeconds
   * @return {boolean} False if unable to retry.
   */
  retry(delaySeconds) {
    if (this.destroyer_.destroyed()) {
      shaka.log.error('Unable to retry after StreamingEngine is destroyed!');
      return false;
    }

    if (this.fatalError_) {
      shaka.log.error('Unable to retry after StreamingEngine encountered a ' +
                      'fatal error!');
      return false;
    }

    for (const mediaState of this.mediaStates_.values()) {
      const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);
      // Only schedule an update if it has an error, but it's not mid-update
      // and there is not already an update scheduled.
      if (mediaState.hasError && !mediaState.performingUpdate &&
          !mediaState.updateTimer) {
        shaka.log.info(logPrefix, 'Retrying after failure...');
        mediaState.hasError = false;
        this.scheduleUpdate_(mediaState, delaySeconds);
      }
    }

    return true;
  }

  /**
   * Handles a QUOTA_EXCEEDED_ERROR.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {!shaka.util.Error} error
   * @param {!shaka.media.SegmentReference} reference The segment that did not
   *   fit.
   * @return {!Promise}
   * @private
   */
  async handleQuotaExceeded_(mediaState, error, reference) {
    const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);

    // The segment cannot fit into the SourceBuffer. Ideally, MediaSource would
    // have evicted old data to accommodate the segment; however, it may have
    // failed to do this if the segment is very large, or if it could not find
    // a suitable time range to remove.
    //
    // We can overcome the latter by trying to append the segment again;
    // however, to avoid continuous QuotaExceededErrors we must reduce the size
    // of the buffer going forward.
    //
    // If we've recently reduced the buffering goals, wait until the stream
    // which caused the first QuotaExceededError recovers. Doing this ensures
    // we don't reduce the buffering goals too quickly.

    let waitingForAnotherStreamToRecover = false;
    for (const ms of this.mediaStates_.values()) {
      if (ms != mediaState && ms.recovering) {
        waitingForAnotherStreamToRecover = true;
        break;
      }
    }

    if (!waitingForAnotherStreamToRecover) {
      if (this.config_.avoidEvictionOnQuotaExceededError) {
        const maxDisabledTime = this.getDisabledTime_(error);
        if (maxDisabledTime) {
          shaka.log.debug(logPrefix, 'Disabling stream due to quota', error);
        }
        const handled = this.playerInterface_.disableStream(
            mediaState.stream, maxDisabledTime);
        if (handled) {
          return;
        }
        // QuotaExceededError gets thrown if eviction didn't help to make room
        // for a segment. We want to wait for a while (4 seconds is just an
        // arbitrary number) before updating to give the playhead a chance to
        // advance, so we don't immediately throw again.
        this.scheduleUpdate_(mediaState, 4);
        return;
      }
      // This must not await before marking the stream as recovering, or
      // another stream could pass the check above and reduce the goal too.
      const retryDelay = this.reduceBufferingGoalToFit_(mediaState, reference);
      if (retryDelay != null) {
        const presentationTime = this.playerInterface_.getPresentationTime();
        await this.evict_(mediaState, presentationTime);
        this.scheduleUpdate_(mediaState, retryDelay);
        return;
      }
      // What is left is to reduce the goal in seconds step by step, so the
      // streams must not be limited by bytes instead of by that goal.
      this.bufferedBytesLimits_.clear();
      // Reduction schedule: 80%, 60%, 40%, 20%, 16%, 12%, 8%, 4%, fail.
      // Note: percentages are used for comparisons to avoid rounding errors.
      const percentBefore = Math.round(100 * this.bufferingScale_);
      if (percentBefore > 20) {
        this.bufferingScale_ -= 0.2;
      } else if (percentBefore > 4) {
        this.bufferingScale_ -= 0.04;
      } else {
        const maxDisabledTime = this.getDisabledTime_(error);
        if (maxDisabledTime) {
          shaka.log.debug(logPrefix, 'Disabling stream due to quota', error);
        }
        const handled = this.playerInterface_.disableStream(
            mediaState.stream, maxDisabledTime);
        if (handled) {
          // Reset the buffering scale, cause we've switched to another stream.
          this.bufferingScale_ = 1.0;
          this.bufferedBytesLimits_.clear();
          // Evict the buffer behind current presentation time, to not hit
          // quota exceeded again right away.
          const presentationTime = this.playerInterface_.getPresentationTime();
          await this.evict_(mediaState, presentationTime);
        } else {
          shaka.log.error(
              logPrefix, 'MediaSource threw QuotaExceededError too many times');
          mediaState.hasError = true;
          this.fatalError_ = true;
          this.playerInterface_.onError(error);
        }
        return;
      }
      const percentAfter = Math.round(100 * this.bufferingScale_);
      shaka.log.warning(
          logPrefix,
          'MediaSource threw QuotaExceededError:',
          'reducing buffering goals by ' + (100 - percentAfter) + '%');
      mediaState.recovering = true;
      const presentationTime = this.playerInterface_.getPresentationTime();
      await this.evict_(mediaState, presentationTime);
    } else {
      // The goal is not reduced again, but this still tells how many bytes
      // fit into the SourceBuffer of this stream.
      this.measureWhatFit_(mediaState, reference);
      shaka.log.debug(
          logPrefix,
          'MediaSource threw QuotaExceededError:',
          'waiting for another stream to recover...');
    }

    // QuotaExceededError gets thrown if eviction didn't help to make room
    // for a segment. We want to wait for a while (4 seconds is just an
    // arbitrary number) before updating to give the playhead a chance to
    // advance, so we don't immediately throw again.
    this.scheduleUpdate_(mediaState, 4);
  }

  /**
   * Lowers the buffering goal to what was buffered ahead of the playhead when
   * the segment was rejected, minus that segment, so that the next append
   * brings the buffer back to an amount that is known to fit.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {!shaka.media.SegmentReference} reference The segment that did not
   *   fit.
   * @return {?number} The number of seconds after which to retry the segment,
   *   or null if the goal cannot be derived this way, because not even one
   *   segment fits next to the playhead or playback is backwards.  The caller
   *   should then fall back to the reduction schedule.
   * @private
   */
  reduceBufferingGoalToFit_(mediaState, reference) {
    const fittingGoal = this.measureWhatFit_(mediaState, reference);
    if (fittingGoal == null) {
      return null;
    }
    const playbackRate = this.playerInterface_.getPlaybackRate();
    const segmentDuration = reference.endTime - reference.startTime;

    const unscaledBufferingGoal = Math.max(
        this.config_.rebufferingGoal, this.config_.bufferingGoal);
    // Only ever lower the scale: a later, larger segment lowers it again.
    this.bufferingScale_ = Math.min(
        this.bufferingScale_, fittingGoal / unscaledBufferingGoal);
    shaka.log.warning(
        shaka.media.StreamingEngine.logPrefix_(mediaState),
        'MediaSource threw QuotaExceededError:',
        'reducing buffering goal to ' + fittingGoal.toFixed(1) + ' seconds');
    mediaState.recovering = true;

    // There is room for the segment once the playhead has played the buffer
    // down to the new goal, which takes about one segment.
    return segmentDuration / Math.max(1, playbackRate);
  }

  /**
   * Measures what was buffered ahead of the playhead when a segment was
   * rejected with a QuotaExceededError, which is what fits into the
   * SourceBuffer, and remembers it in bytes as the limit for the content type.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {!shaka.media.SegmentReference} reference The segment that did not
   *   fit.
   * @return {?number} The number of seconds that fit next to the rejected
   *   segment, or null if not even one segment fits next to the playhead or
   *   playback is backwards.
   * @private
   */
  measureWhatFit_(mediaState, reference) {
    if (this.playerInterface_.getPlaybackRate() < 0) {
      return null;
    }
    const presentationTime = this.playerInterface_.getPresentationTime();
    const mediaSourceEngine = this.playerInterface_.mediaSourceEngine;
    const bufferedAhead =
        mediaSourceEngine.bufferedAheadOf(mediaState.type, presentationTime);
    const fittingGoal =
        bufferedAhead - (reference.endTime - reference.startTime);
    if (fittingGoal <= 0) {
      return null;
    }

    const bytesAhead = mediaSourceEngine.bufferedBytes(
        mediaState.type, presentationTime, Infinity);
    if (bytesAhead > 0) {
      // Only ever lower the limit, like the scale.  If the size of a segment
      // was underestimated, this is less than the previous limit.
      const bytesLimit = this.bufferedBytesLimits_.get(mediaState.type);
      this.bufferedBytesLimits_.set(mediaState.type,
          bytesLimit == null ? bytesAhead : Math.min(bytesLimit, bytesAhead));
    }
    return fittingGoal;
  }

  /**
   * Measures how many bytes per second of media the segment that was just
   * appended put into its SourceBuffer.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {shaka.extern.Stream} stream
   * @param {!shaka.media.SegmentReference} reference
   * @private
   */
  updateBytesPerSecond_(mediaState, stream, reference) {
    const bytes = this.playerInterface_.mediaSourceEngine.bufferedBytes(
        mediaState.type, reference.startTime, reference.endTime);
    this.recordBytesPerSecond_(mediaState.type, stream, reference, bytes);
  }

  /**
   * Remembers how many bytes per second of media a segment of the stream
   * takes.
   *
   * @param {shaka.util.ManifestParserUtils.ContentType} contentType
   * @param {shaka.extern.Stream} stream
   * @param {!shaka.media.SegmentReference} reference
   * @param {number} bytes
   * @private
   */
  recordBytesPerSecond_(contentType, stream, reference, bytes) {
    const duration = reference.endTime - reference.startTime;
    if (!(duration > 0) || !(bytes > 0)) {
      return;
    }
    const bytesPerSecond = bytes / duration;
    this.lastBytesPerSecond_.set(contentType, bytesPerSecond);
    // The estimate is only used for the next segment, so being too high
    // costs little, while being too low costs another QuotaExceededError.
    this.bytesPerSecond_.set(stream,
        Math.max(this.bytesPerSecond_.get(stream) || 0, bytesPerSecond));
  }

  /**
   * Estimates how many bytes per second of media the next segment of the
   * stream puts into its SourceBuffer.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @return {number} 0 if there is nothing to estimate it from.
   * @private
   */
  getBytesPerSecond_(mediaState) {
    const stream = mediaState.stream;
    return this.bytesPerSecond_.get(stream) ||
        // The bandwidth is in bits per second.
        (stream.bandwidth || 0) / 8 ||
        this.lastBytesPerSecond_.get(mediaState.type) || 0;
  }


  /**
   * Sets the given MediaState's associated SourceBuffer's timestamp offset,
   * append window, and init segment if they have changed. If an error occurs
   * then neither the timestamp offset or init segment are unset, since another
   * call to switch() will end up superseding them.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {!shaka.media.SegmentReference} reference
   * @param {boolean} adaptation
   * @return {!Promise}
   * @private
   */
  async initSourceBuffer_(mediaState, reference, adaptation) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    const MimeUtils = shaka.util.MimeUtils;
    const StreamingEngine = shaka.media.StreamingEngine;
    const logPrefix = StreamingEngine.logPrefix_(mediaState);
    const nullLastReferences = mediaState.lastSegmentReference == null;

    /** @type {!Array<!Promise>} */
    const operations = [];

    // Rounding issues can cause us to remove the first frame of a Period, so
    // reduce the window start time slightly.
    const appendWindowStart = Math.max(0,
        Math.max(reference.appendWindowStart, this.playRangeStart_) -
        StreamingEngine.APPEND_WINDOW_START_FUDGE_);
    let appendWindowEnd =
        Math.min(reference.appendWindowEnd, this.playRangeEnd_) +
        StreamingEngine.APPEND_WINDOW_END_FUDGE_;
    // When clampAppendWindowToDuration is enabled, cap at presentation
    // duration so the buffer never extends past it (e.g. HLS when one track
    // is longer).
    // Otherwise MediaSource.duration grows and video never reaches "ended"
    // when seeking to end.
    // No cap for live (duration is Infinity).
    if (this.config_.clampAppendWindowToDuration) {
      const presentationDuration =
          this.manifest_.presentationTimeline.getDuration();
      if (presentationDuration < Infinity) {
        appendWindowEnd = Math.min(appendWindowEnd, presentationDuration);
      }
    }

    goog.asserts.assert(
        reference.startTime <= appendWindowEnd,
        logPrefix + ' segment should start before append window end');

    const fullCodecs = (reference.codecs || mediaState.stream.codecs);
    const codecs = MimeUtils.getCodecBase(fullCodecs);
    const mimeType = MimeUtils.getBasicType(
        reference.mimeType || mediaState.stream.mimeType);
    const timestampOffset = reference.timestampOffset;
    if (timestampOffset != mediaState.lastTimestampOffset ||
        appendWindowStart != mediaState.lastAppendWindowStart ||
        appendWindowEnd != mediaState.lastAppendWindowEnd ||
        codecs != mediaState.lastCodecs ||
        mimeType != mediaState.lastMimeType) {
      shaka.log.v1(logPrefix, 'setting timestamp offset to ' + timestampOffset);
      shaka.log.v1(logPrefix,
          'setting append window start to ' + appendWindowStart);
      shaka.log.v1(logPrefix,
          'setting append window end to ' + appendWindowEnd);

      // Dispatching init asynchronously causes the sourceBuffers in
      // the MediaSourceEngine to become detached do to race conditions
      // with mediaSource and sourceBuffers being created simultaneously.
      await this.setProperties_(mediaState, timestampOffset, appendWindowStart,
          appendWindowEnd, reference, codecs, mimeType);
    }

    if (!shaka.media.InitSegmentReference.equal(
        reference.initSegmentReference, mediaState.lastInitSegmentReference)) {
      mediaState.lastInitSegmentReference = reference.initSegmentReference;

      if (reference.isIndependent() && reference.initSegmentReference) {
        shaka.log.v1(logPrefix, 'fetching init segment');

        const fetchInit =
            this.fetch_(mediaState, reference.initSegmentReference);
        const append = async () => {
          try {
            const initSegment = await fetchInit;
            this.destroyer_.ensureNotDestroyed();

            let lastTimescale = null;
            const timescaleMap = new Map();

            const parser = new shaka.util.Mp4Parser();
            const Mp4Parser = shaka.util.Mp4Parser;
            const Mp4BoxParsers = shaka.util.Mp4BoxParsers;
            parser.boxes([
              'moov',
              'trak',
              'mdia',
            ], Mp4Parser.children)
                .fullBox('mdhd', (box) => {
                  goog.asserts.assert(
                      box.version != null,
                      'MDHD is a full box and should have a valid version.');
                  const parsedMDHDBox = Mp4BoxParsers.parseMDHD(
                      box.reader, box.version);
                  lastTimescale = parsedMDHDBox.timescale;
                })
                .fullBox('hdlr', (box) => {
                  goog.asserts.assert(box.version != null,
                      'HDLR is a full box and should have a valid version.');
                  const parsedHDLR = Mp4BoxParsers.parseHDLR(box.reader);
                  switch (parsedHDLR.handlerType) {
                    case 'soun':
                      timescaleMap.set(ContentType.AUDIO, lastTimescale);
                      break;
                    case 'vide':
                      timescaleMap.set(ContentType.VIDEO, lastTimescale);
                      break;
                  }
                  lastTimescale = null;
                });
            parser.parse(initSegment,
                /* partialOkay= */ true, /* stopOnPartial= */ true);

            if (mediaState.type === ContentType.VIDEO) {
              const videoLayout =
                  mediaState.stream ? mediaState.stream.videoLayout : null;
              this.updateSpatialVideoInfo_(
                  Mp4BoxParsers.parseSpatialVideoInfo(
                      initSegment, videoLayout));
            }

            if (timescaleMap.has(mediaState.type)) {
              reference.initSegmentReference.timescale =
                  timescaleMap.get(mediaState.type);
            } else if (lastTimescale != null) {
              // Fallback for segments without HDLR box
              reference.initSegmentReference.timescale = lastTimescale;
            }

            const segmentIndex = mediaState.stream.segmentIndex;
            let continuityTimeline;
            if (segmentIndex instanceof shaka.media.MetaSegmentIndex) {
              continuityTimeline = segmentIndex.getTimelineForTime(
                  reference.startTime);
            }
            shaka.log.v1(logPrefix, 'appending init segment');
            const hasClosedCaptions = mediaState.stream.closedCaptions &&
                mediaState.stream.closedCaptions.size > 0;
            await this.playerInterface_.beforeAppendSegment(
                mediaState.type, initSegment);
            await this.playerInterface_.mediaSourceEngine.appendBuffer(
                mediaState.type, initSegment, /* reference= */ null,
                mediaState.stream, hasClosedCaptions, mediaState.seeked,
                adaptation, /* isChunkedData= */ false, /* fromSplit= */ false,
                continuityTimeline);
          } catch (error) {
            mediaState.lastInitSegmentReference = null;
            throw error;
          }
        };
        let initSegmentTime = reference.startTime;
        if (nullLastReferences) {
          const bufferEnd =
            this.playerInterface_.mediaSourceEngine.bufferEnd(mediaState.type);
          if (bufferEnd != null) {
            // Adjust init segment append time if we have something in
            // a buffer, i.e. due to running switchVariant() with non zero
            // safe margin value.
            initSegmentTime = bufferEnd;
          }
        }
        this.playerInterface_.onInitSegmentAppended(
            initSegmentTime, reference.initSegmentReference);
        operations.push(append());
      }
    }

    const lastDiscontinuitySequence =
        mediaState.lastSegmentReference ?
            mediaState.lastSegmentReference.discontinuitySequence : -1;
    // Across discontinuity bounds, we should resync timestamps.  The next
    // segment appended should land at its theoretical timestamp from the
    // segment index.
    if (reference.discontinuitySequence != lastDiscontinuitySequence) {
      operations.push(this.playerInterface_.mediaSourceEngine.resync(
          mediaState.type, reference.startTime));
    }

    await Promise.all(operations);
  }

  /**
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {number} timestampOffset
   * @param {number} appendWindowStart
   * @param {number} appendWindowEnd
   * @param {!shaka.media.SegmentReference} reference
   * @param {?string=} codecs
   * @param {?string=} mimeType
   * @private
   */
  async setProperties_(mediaState, timestampOffset, appendWindowStart,
      appendWindowEnd, reference, codecs, mimeType) {
    /**
     * @type {!Map<shaka.util.ManifestParserUtils.ContentType,
     *              shaka.extern.Stream>}
     */
    const streamsByType = this.getStreamsByType_();
    try {
      mediaState.lastAppendWindowStart = appendWindowStart;
      mediaState.lastAppendWindowEnd = appendWindowEnd;
      if (codecs) {
        mediaState.lastCodecs = codecs;
      }
      if (mimeType) {
        mediaState.lastMimeType = mimeType;
      }
      mediaState.lastTimestampOffset = timestampOffset;

      const ignoreTimestampOffset = this.manifest_.sequenceMode ||
          this.manifest_.type == shaka.media.ManifestParser.HLS;

      const otherState = this.getOtherAudioVideoState_(mediaState);
      if (otherState &&
          otherState.stream && otherState.stream.isAudioMuxedInVideo) {
        await this.playerInterface_.mediaSourceEngine.setStreamProperties(
            otherState.type, timestampOffset, appendWindowStart,
            appendWindowEnd, ignoreTimestampOffset,
            otherState.stream.mimeType,
            otherState.stream.codecs, streamsByType);
      }

      await this.playerInterface_.mediaSourceEngine.setStreamProperties(
          mediaState.type, timestampOffset, appendWindowStart,
          appendWindowEnd, ignoreTimestampOffset,
          reference.mimeType || mediaState.stream.mimeType,
          reference.codecs || mediaState.stream.codecs, streamsByType,
          () => this.onBeforeMediaSourceReset_(otherState));
    } catch (error) {
      mediaState.lastAppendWindowStart = null;
      mediaState.lastAppendWindowEnd = null;
      mediaState.lastCodecs = null;
      mediaState.lastMimeType = null;
      mediaState.lastTimestampOffset = null;

      throw error;
    }
  }


  /**
   * Called by MediaSourceEngine right before the MediaSource is reset due to a
   * codec switch (either because a reset is required or because changeType
   * failed).
   *
   * @param {?shaka.media.StreamingEngine.MediaState_} otherState
   *   The media state of the other content type (audio/video), if any.
   * @return {!Promise}
   * @private
   */
  async onBeforeMediaSourceReset_(otherState) {
    if (!otherState) {
      return;
    }
    // First, abort all operations in progress on the other stream.
    await this.abortOperations_(otherState).catch(() => {});
    this.resetOtherStateForMediaSourceReload_(otherState);
  }

  /**
   * Clears the cached init segment and append window of the media state.
   * MSE will be reloaded, so no init segment will be there post-reload, and
   * the append window will need to be reapplied by streaming engine.
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @private
   */
  clearSourceBufferCache_(mediaState) {
    mediaState.lastInitSegmentReference = null;
    mediaState.lastAppendWindowStart = null;
    mediaState.lastAppendWindowEnd = null;
  }

  /**
   * Prepares the media state of the other content type (audio/video) for a
   * MediaSource reload caused by this one.  Its operations must have been
   * aborted already.
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} otherState
   * @private
   */
  resetOtherStateForMediaSourceReload_(otherState) {
    this.clearSourceBufferCache_(otherState);
    // Force the existing buffer to be cleared.  It is not necessary to
    // perform the MSE clear operation, but this has the side-effect that our
    // state for that stream will then match MSE's post-reload state.
    this.forceClearBuffer_(otherState);
  }

  /**
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @return {?shaka.media.StreamingEngine.MediaState_} The media state of the
   *   other content type (audio for video and vice versa), if any.
   * @private
   */
  getOtherAudioVideoState_(mediaState) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    if (mediaState.type === ContentType.VIDEO) {
      return this.mediaStates_.get(ContentType.AUDIO) || null;
    } else if (mediaState.type === ContentType.AUDIO) {
      return this.mediaStates_.get(ContentType.VIDEO) || null;
    }
    return null;
  }

  /**
   * Notifies the player that a segment of the media state has been appended.
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {!shaka.media.SegmentReference} reference
   * @param {boolean} isDependency
   * @param {?number} mediaTimestamp
   * @private
   */
  notifySegmentAppended_(mediaState, reference, isDependency, mediaTimestamp) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    const otherState = this.getOtherAudioVideoState_(mediaState);
    const isMuxed = otherState && otherState.type == ContentType.AUDIO ?
        otherState.stream.isAudioMuxedInVideo :
        mediaState.stream.codecs.includes(',');
    this.playerInterface_.onSegmentAppended(reference, mediaState.stream,
        isMuxed, isDependency, mediaTimestamp);
  }

  /**
   * Appends the given segment and evicts content if required to append.
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {number} presentationTime
   * @param {shaka.extern.Stream} stream
   * @param {!shaka.media.SegmentReference} reference
   * @param {BufferSource} segment
   * @param {boolean=} isChunkedData
   * @param {boolean=} adaptation
   * @return {!Promise<!shaka.media.MediaSourceEngine.AppendBufferInfo>}
   * @private
   */
  async append_(mediaState, presentationTime, stream, reference, segment,
      isChunkedData = false, adaptation = false) {
    const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);

    const hasClosedCaptions = stream.closedCaptions &&
        stream.closedCaptions.size > 0;

    if (this.config_.shouldFixTimestampOffset) {
      const isMP4 = stream.mimeType == 'video/mp4' ||
              stream.mimeType == 'audio/mp4';
      let timescale = null;
      if (reference.initSegmentReference) {
        timescale = reference.initSegmentReference.timescale;
      }
      const shouldFixTimestampOffset = isMP4 && timescale &&
          stream.type === shaka.util.ManifestParserUtils.ContentType.VIDEO &&
          this.manifest_.type == shaka.media.ManifestParser.DASH;

      if (shouldFixTimestampOffset) {
        new shaka.util.Mp4Parser()
            .boxes(shaka.util.Mp4Parser.FRAGMENT_PATH,
                shaka.util.Mp4Parser.children)
            .fullBox('tfdt', async (box) => {
              goog.asserts.assert(
                  box.version != null,
                  'TFDT is a full box and should have a valid version.');

              const parsedTFDT = shaka.util.Mp4BoxParsers.parseTFDTInaccurate(
                  box.reader, box.version);

              const baseMediaDecodeTime = parsedTFDT.baseMediaDecodeTime;

              // In case the time is 0, it is not updated
              if (!baseMediaDecodeTime) {
                return;
              }
              goog.asserts.assert(typeof(timescale) == 'number',
                  'Should be an number!');

              const scaledMediaDecodeTime = -baseMediaDecodeTime / timescale;

              const comparison1 = Number(mediaState.lastTimestampOffset) || 0;

              if (comparison1 < scaledMediaDecodeTime) {
                const lastAppendWindowStart = mediaState.lastAppendWindowStart;
                const lastAppendWindowEnd = mediaState.lastAppendWindowEnd;
                goog.asserts.assert(typeof(lastAppendWindowStart) == 'number',
                    'Should be an number!');
                goog.asserts.assert(typeof(lastAppendWindowEnd) == 'number',
                    'Should be an number!');
                await this.setProperties_(mediaState, scaledMediaDecodeTime,
                    lastAppendWindowStart, lastAppendWindowEnd, reference);
              }
            })
            .parse(segment, /* partialOkay= */ false, isChunkedData);
      }
    }

    await this.evict_(mediaState, presentationTime);
    this.destroyer_.ensureNotDestroyed();

    // 'seeked' or 'adaptation' triggered logic applies only to this
    // appendBuffer() call.
    const seeked = mediaState.seeked;
    mediaState.seeked = false;

    await this.playerInterface_.beforeAppendSegment(mediaState.type, segment);
    let appendBufferInfo;
    try {
      appendBufferInfo =
          await this.playerInterface_.mediaSourceEngine.appendBuffer(
              mediaState.type,
              segment,
              reference,
              stream,
              hasClosedCaptions,
              seeked,
              adaptation,
              isChunkedData);
    } catch (error) {
      if (!isChunkedData && error instanceof shaka.util.Error &&
          error.code == shaka.util.Error.Code.QUOTA_EXCEEDED_ERROR) {
        // A segment that did not fit cannot be measured in the SourceBuffer,
        // but its own size is the best estimate for when to try it again.
        // Otherwise the first segment after switching to a stream with a
        // higher bitrate is estimated from the previous stream, and is
        // rejected again on every retry until there is room for it.
        this.recordBytesPerSecond_(
            mediaState.type, stream, reference, segment.byteLength);
      }
      throw error;
    }
    this.destroyer_.ensureNotDestroyed();
    shaka.log.v2(logPrefix, 'appended media segment');
    return appendBufferInfo;
  }

  /**
   * Evicts media to meet the max buffer behind limit.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {number} presentationTime
   * @private
   */
  async evict_(mediaState, presentationTime) {
    if (this.lastTextMediaStateBeforeUnload_ == mediaState) {
      this.lastTextMediaStateBeforeUnload_ = null;
    }
    const segmentIndex = mediaState.stream.segmentIndex;
    /** @type {Array<number>} */
    let continuityTimelines;
    if (segmentIndex instanceof shaka.media.MetaSegmentIndex) {
      segmentIndex.evict(
          this.manifest_.presentationTimeline.getSegmentAvailabilityStart());

      continuityTimelines = [];
      segmentIndex.forEachIndex((index) => {
        continuityTimelines.push(index.continuityTimeline());
      });
    }

    const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);
    shaka.log.v2(logPrefix, 'checking buffer length');

    // Use the max segment duration, if it is longer than the bufferBehind, to
    // avoid accidentally clearing too much data when dealing with a manifest
    // with a long keyframe interval.
    const bufferBehind = Math.max(
        this.config_.bufferBehind * this.bufferingScale_,
        this.manifest_.presentationTimeline.getMaxSegmentDuration());

    const startTime =
        this.playerInterface_.mediaSourceEngine.bufferStart(mediaState.type);
    if (startTime == null) {
      shaka.log.v2(logPrefix,
          'buffer behind okay because nothing buffered:',
          'presentationTime=' + presentationTime,
          'bufferBehind=' + bufferBehind);
      return;
    }
    const bufferedBehind = presentationTime - startTime;

    const evictionGoal = this.config_.evictionGoal;

    const seekRangeStart =
        this.manifest_.presentationTimeline.getSeekRangeStart();
    const seekRangeEnd =
        this.manifest_.presentationTimeline.getSeekRangeEnd();

    const duration = seekRangeEnd - seekRangeStart;

    let overflow = bufferedBehind - bufferBehind;
    if (duration > evictionGoal) {
      overflow = Math.max(bufferedBehind - bufferBehind,
          seekRangeStart - evictionGoal - startTime);
    }
    // See: https://github.com/shaka-project/shaka-player/issues/6240
    if (overflow <= evictionGoal) {
      shaka.log.v2(logPrefix,
          'buffer behind okay:',
          'presentationTime=' + presentationTime,
          'bufferedBehind=' + bufferedBehind,
          'bufferBehind=' + bufferBehind,
          'evictionGoal=' + evictionGoal,
          'underflow=' + Math.abs(overflow));
      return;
    }

    shaka.log.v1(logPrefix,
        'buffer behind too large:',
        'presentationTime=' + presentationTime,
        'bufferedBehind=' + bufferedBehind,
        'bufferBehind=' + bufferBehind,
        'evictionGoal=' + evictionGoal,
        'overflow=' + overflow);

    await this.playerInterface_.mediaSourceEngine.remove(mediaState.type,
        startTime, startTime + overflow, continuityTimelines);

    this.destroyer_.ensureNotDestroyed();
    shaka.log.v1(logPrefix, 'evicted ' + overflow + ' seconds');

    if (this.lastTextMediaStateBeforeUnload_) {
      await this.evict_(this.lastTextMediaStateBeforeUnload_, presentationTime);
      this.destroyer_.ensureNotDestroyed();
    }
  }


  /**
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @return {boolean}
   * @private
   */
  static isEmbeddedText_(mediaState) {
    const MimeUtils = shaka.util.MimeUtils;
    const CEA608_MIME = MimeUtils.CEA608_CLOSED_CAPTION_MIMETYPE;
    const CEA708_MIME = MimeUtils.CEA708_CLOSED_CAPTION_MIMETYPE;
    return mediaState &&
        mediaState.type == shaka.util.ManifestParserUtils.ContentType.TEXT &&
        (mediaState.stream.mimeType == CEA608_MIME ||
         mediaState.stream.mimeType == CEA708_MIME);
  }


  /**
   * Fetches the given segment.
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {(!shaka.media.InitSegmentReference|
   *          !shaka.media.SegmentReference)} reference
   * @param {?function(BufferSource):!Promise=} streamDataCallback
   *
   * @return {!Promise<BufferSource>}
   * @private
   */
  async fetch_(mediaState, reference, streamDataCallback) {
    const segmentData = reference.getSegmentData();
    if (segmentData) {
      return segmentData;
    }
    let op = null;
    if (mediaState.segmentPrefetch) {
      op = mediaState.segmentPrefetch.getPrefetchedSegment(
          reference, streamDataCallback);
    }
    if (!op) {
      op = this.dispatchFetch_(
          reference, mediaState.stream, streamDataCallback);
    }

    let position = 0;
    if (mediaState.segmentIterator) {
      position = mediaState.segmentIterator.currentPosition();
    }

    mediaState.operation = op;
    const response = await op.promise;
    mediaState.operation = null;
    let result = response.data;
    if (reference.aesKey) {
      result = await shaka.media.SegmentUtils.aesDecrypt(
          result, reference.aesKey, position);
    }
    return result;
  }

  /**
   * Fetches the given segment.
   *
   * @param {(!shaka.media.InitSegmentReference|
   *          !shaka.media.SegmentReference)} reference
   * @param {!shaka.extern.Stream} stream
   * @param {?function(BufferSource):!Promise=} streamDataCallback
   * @param {boolean=} isPreload
   *
   * @return {!shaka.net.NetworkingEngine.PendingRequest}
   * @private
   */
  dispatchFetch_(reference, stream, streamDataCallback, isPreload = false) {
    goog.asserts.assert(
        this.playerInterface_.netEngine, 'Must have net engine');
    return shaka.media.StreamingEngine.dispatchFetch(
        reference, stream, streamDataCallback || null,
        this.config_.retryParameters, this.playerInterface_.netEngine);
  }

  /**
   * Fetches the given segment for SegmentPrefetch.
   *
   * @param {(!shaka.media.InitSegmentReference|
   *          !shaka.media.SegmentReference)} reference
   * @param {!shaka.extern.Stream} stream
   * @param {?function(BufferSource):!Promise=} streamDataCallback
   *
   * @return {!shaka.net.NetworkingEngine.PendingRequest}
   * @private
   */
  dispatchPrefetch_(reference, stream, streamDataCallback) {
    if (!shaka.media.StreamingEngine.isChunkedAppend(
        this.manifest_, this.config_.lowLatencyMode, stream, reference)) {
      streamDataCallback = null;
    }
    return this.dispatchFetch_(reference, stream, streamDataCallback);
  }

  /**
   * Whether the data of a segment is appended while it is downloaded.  This is
   * only done for MP4 in low latency mode, for DASH and for HLS with byterange
   * optimization.  For any other segment, a stream data callback is never
   * used, and a prefetch that passes one would only keep a second copy of the
   * data.
   *
   * @param {?shaka.extern.Manifest} manifest
   * @param {boolean} lowLatencyMode The streaming.lowLatencyMode config.
   * @param {shaka.extern.Stream} stream
   * @param {(!shaka.media.InitSegmentReference|
   *          !shaka.media.SegmentReference)} reference
   * @return {boolean}
   */
  static isChunkedAppend(manifest, lowLatencyMode, stream, reference) {
    if (!manifest || !manifest.isLowLatency || !lowLatencyMode ||
        !window.ReadableStream) {
      return false;
    }
    if (!(reference instanceof shaka.media.SegmentReference)) {
      return false;
    }
    if (stream.mimeType != 'video/mp4' && stream.mimeType != 'audio/mp4') {
      return false;
    }
    return manifest.type != shaka.media.ManifestParser.HLS ||
        reference.hasByterangeOptimization();
  }

  /**
   * Fetches the given segment.
   *
   * @param {(!shaka.media.InitSegmentReference|
   *          !shaka.media.SegmentReference)} reference
   * @param {!shaka.extern.Stream} stream
   * @param {?function(BufferSource):!Promise} streamDataCallback
   * @param {shaka.extern.RetryParameters} retryParameters
   * @param {!shaka.net.NetworkingEngine} netEngine
   * @param {boolean=} isPreload
   *
   * @return {!shaka.net.NetworkingEngine.PendingRequest}
   */
  static dispatchFetch(
      reference, stream, streamDataCallback, retryParameters, netEngine,
      isPreload = false) {
    const requestType = shaka.net.NetworkingEngine.RequestType.SEGMENT;
    const segment = reference instanceof shaka.media.SegmentReference ?
        reference : undefined;
    const type = segment ?
        shaka.net.NetworkingEngine.AdvancedRequestType.MEDIA_SEGMENT :
        shaka.net.NetworkingEngine.AdvancedRequestType.INIT_SEGMENT;
    const request = shaka.net.NetworkingUtils.createSegmentRequest(
        reference.getUris(),
        reference.startByte,
        reference.endByte,
        retryParameters,
        streamDataCallback);
    request.contentType = stream.type;

    shaka.log.v2('fetching: reference=', reference);

    return netEngine.request(
        requestType, request, {type, stream, segment, isPreload});
  }

  /**
   * Clears the buffer and schedules another update.
   * The optional parameter safeMargin allows to retain a certain amount
   * of buffer, which can help avoiding rebuffering events.
   * The value of the safe margin should be provided by the ABR manager.
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {boolean} flush
   * @param {number} safeMargin
   * @private
   */
  async clearBuffer_(mediaState, flush, safeMargin) {
    const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);

    goog.asserts.assert(
        !mediaState.performingUpdate && (mediaState.updateTimer == null),
        logPrefix + ' unexpected call to clearBuffer_()');

    mediaState.waitingToClearBuffer = false;
    mediaState.waitingToFlushBuffer = false;
    mediaState.clearBufferSafeMargin = 0;
    mediaState.clearingBuffer = true;
    mediaState.lastSegmentReference = null;
    mediaState.segmentIterator = null;

    shaka.log.debug(logPrefix, 'clearing buffer');
    if (mediaState.segmentPrefetch &&
        !this.audioPrefetchMap_.has(mediaState.stream)) {
      // Keep prefetched init segments: clearing the buffer (e.g. on an
      // unbuffered seek) does not invalidate them, since the stream and its
      // init segment are unchanged and MSE remains initialized with it.
      // Discarding them would cause the same init segment to be downloaded
      // again unnecessarily.
      mediaState.segmentPrefetch.clearAll(/* clearInitSegments= */ flush);
    }

    if (safeMargin) {
      const presentationTime = this.playerInterface_.getPresentationTime();
      const duration = this.playerInterface_.mediaSourceEngine.getDuration();
      await this.playerInterface_.mediaSourceEngine.remove(
          mediaState.type, presentationTime + safeMargin, duration);
    } else {
      await this.playerInterface_.mediaSourceEngine.clear(mediaState.type);
      this.destroyer_.ensureNotDestroyed();

      if (flush) {
        const device = shaka.device.DeviceFactory.getDevice();
        if (device.requiresPlayheadNudgeAfterBufferClear()) {
          await this.playerInterface_.mediaSourceEngine.flush(mediaState.type);
        }
      }
    }

    this.destroyer_.ensureNotDestroyed();

    shaka.log.debug(logPrefix, 'cleared buffer');
    // While the buffer was being cleared, getStreamsByType_() may have looked
    // up a segment for this type on behalf of another one.  That lookup still
    // sees the old buffer, so the iterator it leaves here is at the old
    // position.
    // See https://github.com/shaka-project/shaka-player/issues/11219
    mediaState.segmentIterator = null;
    mediaState.clearingBuffer = false;
    mediaState.endOfStream = false;
    // Since the clear operation was async, check to make sure we're not doing
    // another update and we don't have one scheduled yet.
    if (!mediaState.performingUpdate && !mediaState.updateTimer) {
      this.scheduleUpdate_(mediaState, 0);
    }
  }


  /**
   * Schedules |mediaState|'s next update.
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {number} delay The delay in seconds.
   * @private
   */
  scheduleUpdate_(mediaState, delay) {
    const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);

    // If the text's update is canceled and its mediaState is deleted, stop
    // scheduling another update.
    const type = mediaState.type;
    if (type == shaka.util.ManifestParserUtils.ContentType.TEXT &&
          !this.mediaStates_.has(type)) {
      shaka.log.v1(logPrefix, 'Text stream is unloaded. No update is needed.');
      return;
    }

    // clearBuffer_() schedules the next update once the buffer is cleared.
    if (mediaState.clearingBuffer) {
      return;
    }

    shaka.log.v2(logPrefix, 'updating in ' + delay + ' seconds');
    goog.asserts.assert(mediaState.updateTimer == null,
        logPrefix + ' did not expect update to be scheduled');

    mediaState.updateId++;
    mediaState.updateTimer = new shaka.util.Timer(async () => {
      try {
        await this.onUpdate_(mediaState);
      } catch (error) {
        if (this.playerInterface_) {
          this.playerInterface_.onError(error);
        }
      }
    }).tickAfter(delay);
  }


  /**
   * If |mediaState| is scheduled to update, stop it.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @private
   */
  cancelUpdate_(mediaState) {
    if (mediaState.updateTimer == null) {
      return;
    }

    mediaState.updateTimer.stop();
    mediaState.updateTimer = null;
  }


  /**
   * If |mediaState| holds any in-progress operations, abort them.
   *
   * @return {!Promise}
   * @private
   */
  async abortOperations_(mediaState) {
    if (mediaState.operation) {
      await mediaState.operation.abort();
    }
  }

  /**
   * Handle streaming errors by delaying, then notifying the application by
   * error callback and by streaming failure callback.
   *
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {!shaka.util.Error} error
   * @return {!Promise}
   * @private
   */
  async handleStreamingError_(mediaState, error) {
    const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);

    if (error.code == shaka.util.Error.Code.STREAMING_NOT_ALLOWED) {
      mediaState.performingUpdate = false;
      this.cancelUpdate_(mediaState);
      this.scheduleUpdate_(mediaState, 0);
      return;
    }

    // If we invoke the callback right away, the application could trigger a
    // rapid retry cycle that could be very unkind to the server.  Instead,
    // use the backoff system to delay and backoff the error handling.
    await this.failureCallbackBackoff_.attempt();
    this.destroyer_.ensureNotDestroyed();

    // Try to recover from media source and network errors, but not timeouts.
    // See https://github.com/shaka-project/shaka-player/issues/7368
    if (error.code == shaka.util.Error.Code.MEDIA_SOURCE_OPERATION_THREW ||
        error.code == shaka.util.Error.Code.MEDIA_SOURCE_OPERATION_FAILED ||
        (error.category === shaka.util.Error.Category.NETWORK &&
        error.code != shaka.util.Error.Code.TIMEOUT)) {
      if (mediaState.restoreStreamAfterTrickPlay) {
        this.setTrickPlay(/* on= */ false);
        return;
      }

      const isMediaSourceError =
          error.code == shaka.util.Error.Code.MEDIA_SOURCE_OPERATION_THREW ||
          error.code == shaka.util.Error.Code.MEDIA_SOURCE_OPERATION_FAILED;
      const recoveryAllowed =
          isMediaSourceError && this.isMediaSourceRecoveryAllowed_();

      const maxDisabledTime = this.getDisabledTime_(error);
      if (maxDisabledTime) {
        shaka.log.debug(logPrefix, 'Disabling stream due to error', error);
      }
      const disabledStream = this.playerInterface_.disableStream(
          mediaState.stream, maxDisabledTime);

      if (isMediaSourceError && (disabledStream || recoveryAllowed)) {
        // A native append operation just failed on this SourceBuffer.  Reset
        // the media source (recreating the SourceBuffers) before streaming
        // again, so that we don't append into a SourceBuffer that may already
        // be in a broken state.  Some platforms crash natively,
        // asynchronously, if they receive another append on a SourceBuffer
        // that just failed.  The switch above only schedules updates, and the
        // reset cancels them synchronously, before it schedules its own.
        // See https://github.com/shaka-project/shaka-player/issues/10331
        await this.resetMediaSource(
            /* force= */ true, /* isRecovery= */ recoveryAllowed);
        this.destroyer_.ensureNotDestroyed();
      }

      if (disabledStream) {
        // Decrease the error severity to recoverable
        error.handled = true;
        error.severity = shaka.util.Error.Severity.RECOVERABLE;
      } else if (recoveryAllowed) {
        // There is no other stream to switch to, but the new SourceBuffers
        // let us retry the same one.
        // See https://github.com/shaka-project/shaka-player/issues/11047
        mediaState.hasError = false;
        return;
      }
    }

    if (!error.handled && error.code == shaka.util.Error.Code.SEGMENT_MISSING) {
      const presentationTime = this.playerInterface_.getPresentationTime();
      const bufferEnd =
        this.playerInterface_.mediaSourceEngine.bufferEnd(mediaState.type);
      let reference = this.getSegmentReferenceNeeded_(
          mediaState, presentationTime, bufferEnd);
      while (reference?.getStatus() ===
          shaka.media.SegmentReference.Status.MISSING) {
        // move to next segment after skipping the current segment.
        mediaState.lastSegmentReference = reference;
        reference = this.getSegmentReferenceNeeded_(
            mediaState, presentationTime, bufferEnd);
      }
      if (reference) {
        await this.playerInterface_.mediaSourceEngine.resync(
            mediaState.type, reference.startTime);
        mediaState.performingUpdate = false;
        mediaState.hasError = false;
        this.cancelUpdate_(mediaState);
        this.scheduleUpdate_(mediaState, 0);
        return;
      }
    }

    // First fire an error event.
    if (!error.handled ||
        error.code != shaka.util.Error.Code.SEGMENT_MISSING) {
      this.playerInterface_.onError(error);
    }

    // If the error was not handled by the application, call the failure
    // callback.
    if (!error.handled) {
      this.config_.failureCallback(error);
    }
  }

  /**
   * @param {!shaka.util.Error} error
   * @return {number}
   * @private
   */
  getDisabledTime_(error) {
    if (this.config_.maxDisabledTime === 0 &&
        error.code == shaka.util.Error.Code.SEGMENT_MISSING) {
      // Spec: https://datatracker.ietf.org/doc/html/draft-pantos-hls-rfc8216bis#section-6.3.3
      // The client SHOULD NOT attempt to load Media Segments that have been
      // marked with an EXT-X-GAP tag, or to load Partial Segments with a
      // GAP=YES attribute. Instead, clients are encouraged to look for
      // another Variant Stream of the same Rendition which does not have the
      // same gap, and play that instead.
      return 1;
    }

    if (error.code == shaka.util.Error.Code.MEDIA_SOURCE_OPERATION_FAILED ||
        error.code == shaka.util.Error.Code.MEDIA_SOURCE_OPERATION_THREW) {
      return Infinity;
    }

    return this.config_.maxDisabledTime;
  }

  /**
   * @return {boolean} Whether the configuration allows a media source
   *   recovery now.
   * @private
   */
  isMediaSourceRecoveryAllowed_() {
    const now = Date.now() / 1000;
    return this.config_.allowMediaSourceRecoveries &&
        (now - this.lastMediaSourceReset_) >=
            this.config_.minTimeBetweenRecoveries;
  }

  /**
   * Reset Media Source
   *
   * @param {boolean=} force Reset even if the configuration doesn't allow a
   *   recovery now.
   * @param {boolean=} isRecovery Whether the reset recovers from an error.
   *   If so, a MediaSourceRecovered event is fired once it's done.
   * @return {!Promise<boolean>}
   */
  async resetMediaSource(force = false, isRecovery = false) {
    if (!force && !this.isMediaSourceRecoveryAllowed_()) {
      return false;
    }
    this.lastMediaSourceReset_ = Date.now() / 1000;
    this.restoreSeekPending_ = true;
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    const audioMediaState = this.mediaStates_.get(ContentType.AUDIO);
    const videoMediaState = this.mediaStates_.get(ContentType.VIDEO);
    const mediaStates = [videoMediaState, audioMediaState].filter((m) => !!m);
    for (const mediaState of mediaStates) {
      this.resetMediaStateForMediaSourceReset_(mediaState);
    }
    const pausedBeforeReset = this.playerInterface_.video.paused;
    // Must run after the media states are reset: getStreamsByType_() reads
    // their segment iterators to pick codecs and MIME types.
    const streamsByType = this.getStreamsByType_();
    for (const mediaState of mediaStates) {
      if (mediaState.detachedAt == null &&
          !streamsByType.has(mediaState.type)) {
        // The current variant doesn't have it, so its buffer is lost.
        const presentationTime = this.playerInterface_.getPresentationTime();
        mediaState.detachedAt = presentationTime;
        mediaState.detachedEndTime = presentationTime;
        mediaState.endOfStream = true;
      }
      if (mediaState.detachedAt != null) {
        // Detached streams have nothing to play here.
        streamsByType.delete(mediaState.type);
      }
    }
    await this.playerInterface_.mediaSourceEngine.reset(streamsByType);
    for (const mediaState of mediaStates) {
      if (!mediaState.clearingBuffer && !mediaState.performingUpdate &&
          !mediaState.updateTimer) {
        this.scheduleUpdate_(mediaState, 0);
      }
    }
    if (!pausedBeforeReset) {
      this.playerInterface_.video.play();
    }
    if (isRecovery) {
      this.playerInterface_.onEvent(new shaka.util.FakeEvent(
          shaka.util.FakeEvent.EventName.MediaSourceRecovered));
    }
    return true;
  }

  /**
   * Cancels any pending work on the media state and clears the state tied to
   * the SourceBuffer, so that streaming restarts cleanly after a MediaSource
   * reset.
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @private
   */
  resetMediaStateForMediaSourceReset_(mediaState) {
    mediaState.resets++;
    this.cancelUpdate_(mediaState);
    if (mediaState.operation) {
      mediaState.operation.abort();
      mediaState.operation = null;
    }
    mediaState.lastInitSegmentReference = null;
    mediaState.lastAppendWindowStart = null;
    mediaState.lastAppendWindowEnd = null;
    mediaState.performingUpdate = false;
    mediaState.waitingToClearBuffer = false;
    mediaState.clearBufferSafeMargin = 0;
    mediaState.waitingToFlushBuffer = false;
    mediaState.clearingBuffer = false;
    if (mediaState.segmentIterator) {
      mediaState.segmentIterator.resetToLastIndependent();
    }
  }

  /**
   * Update the spatial video info and notify to the app.
   *
   * @param {shaka.extern.SpatialVideoInfo} info
   * @private
   */
  updateSpatialVideoInfo_(info) {
    if (this.spatialVideoInfo_.projection != info.projection ||
        this.spatialVideoInfo_.hfov != info.hfov ||
        this.spatialVideoInfo_.stereoLayout != info.stereoLayout) {
      const EventName = shaka.util.FakeEvent.EventName;
      let event;
      if (info.projection != null || info.hfov != null ||
          info.stereoLayout != null) {
        const eventName = EventName.SpatialVideoInfoEvent;
        const data = (new Map()).set('detail', info);
        event = new shaka.util.FakeEvent(eventName, data);
      } else {
        const eventName = EventName.NoSpatialVideoInfoEvent;
        event = new shaka.util.FakeEvent(eventName);
      }
      event.cancelable = true;
      this.playerInterface_.onEvent(event);
      this.spatialVideoInfo_ = info;
    }
  }

  /**
   * Update the segment iterator direction.
   *
   * @private
   */
  updateSegmentIteratorReverse_() {
    const reverse = this.playerInterface_.getPlaybackRate() < 0;
    for (const mediaState of this.mediaStates_.values()) {
      if (mediaState.segmentIterator) {
        mediaState.segmentIterator.setReverse(reverse);
      }
      if (mediaState.segmentPrefetch) {
        mediaState.segmentPrefetch.setReverse(reverse);
      }
      if (reverse) {
        // When switching to reverse playback the update loop may have stopped
        // because we had buffered to the end of the presentation (endOfStream).
        // In reverse the relevant boundary is the start, not the end, so we
        // need to resume fetching content *behind* the playhead.  Drop the
        // segment iterator so it is recreated pointing in the new direction,
        // clear the end-of-stream flag, and wake the update loop if it is idle.
        mediaState.segmentIterator = null;
        mediaState.endOfStream = false;
        if (!mediaState.performingUpdate && !mediaState.updateTimer &&
            !mediaState.clearingBuffer && !mediaState.waitingToClearBuffer) {
          this.scheduleUpdate_(mediaState, 0);
        }
      }
    }
    for (const prefetch of this.audioPrefetchMap_.values()) {
      prefetch.setReverse(reverse);
    }
  }

  /**
   * @return {shaka.config.CrossBoundaryStrategy}
   * @private
   */
  getCrossBoundaryStrategy_() {
    const CrossBoundaryStrategy = shaka.config.CrossBoundaryStrategy;
    const strategy = this.config_.crossBoundaryStrategy;
    if (strategy === CrossBoundaryStrategy.RESET_TO_ENCRYPTED &&
        this.crossBoundaryHasEncryptedInit_) {
      return CrossBoundaryStrategy.KEEP;
    }
    return strategy;
  }

  /**
   * @return {boolean}
   * @private
   */
  shouldUseCrossBoundaryLogic_() {
    const CrossBoundaryStrategy = shaka.config.CrossBoundaryStrategy;
    if (this.getCrossBoundaryStrategy_() !== CrossBoundaryStrategy.KEEP) {
      return true;
    }
    const device = shaka.device.DeviceFactory.getDevice();
    const keySystem = this.playerInterface_.getKeySystem();
    if (!device.supportsSmoothCodecSwitching(keySystem)) {
      for (const type of this.mediaStates_.keys()) {
        const mediaState = this.mediaStates_.get(type);
        const ContentType = shaka.util.ManifestParserUtils.ContentType;
        if (mediaState.type === ContentType.TEXT) {
          continue;
        }
        const stream = mediaState.stream;
        if (stream && stream.fullMimeTypes && stream.fullMimeTypes.size > 1) {
          return true;
        }
      }
    } else if (!device.supportsContainerChangeType()) {
      for (const type of this.mediaStates_.keys()) {
        const mediaState = this.mediaStates_.get(type);
        const ContentType = shaka.util.ManifestParserUtils.ContentType;
        if (mediaState.type === ContentType.TEXT) {
          continue;
        }
        const stream = mediaState.stream;
        if (stream && stream.fullMimeTypes && stream.fullMimeTypes.size > 1) {
          const containersType = new Set();
          for (const mimeType of stream.fullMimeTypes) {
            containersType.add(shaka.util.MimeUtils.getContainerType(mimeType));
          }
          return containersType.size > 1;
        }
      }
    }
    return false;
  }

  /**
   * @private
   */
  setupCrossBoundaryListeners_() {
    this.crossBoundaryEventManager_.removeAll();
    if (this.shouldUseCrossBoundaryLogic_()) {
      this.crossBoundaryEventManager_.listenMulti(
          this.playerInterface_.video,
          [
            'waiting',
            'timeupdate',
          ], () => {
            this.forwardTimeForCrossBoundary_();
          });
    }
  }

  /**
   * Checks if need to push time forward to cross a boundary. If so,
   * an MSE reset will happen. If the strategy is KEEP, this logic is skipped.
   * Called on timeupdate to schedule a theoretical, future, offset or on
   * waiting, which is another indicator we might need to cross a boundary.
   * @private
   */
  forwardTimeForCrossBoundary_() {
    if (!this.shouldUseCrossBoundaryLogic_()) {
      // When crossBoundaryStrategy changed to keep mid stream, we can bail
      // out early.
      return;
    }

    // Stop timer first, in case someone seeked back during the time a timer
    // was scheduled.
    this.crossBoundaryTimer_.stop();

    const presentationTime = this.playerInterface_.getPresentationTime();

    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    const mediaState = this.mediaStates_.get(ContentType.VIDEO) ||
      this.mediaStates_.get(ContentType.AUDIO);
    if (!mediaState) {
      return;
    }

    const lastInitRef = mediaState.lastInitSegmentReference;
    if (!lastInitRef || lastInitRef.boundaryEnd === null) {
      return;
    }

    const threshold = shaka.media.StreamingEngine.CROSS_BOUNDARY_END_THRESHOLD_;
    const tolerance =
        shaka.media.StreamingEngine.CROSS_BOUNDARY_SEEK_TOLERANCE_;
    const fromEnd = lastInitRef.boundaryEnd - presentationTime;
    // Check if within threshold and not past the boundary, which would mean
    // a seek away from it.  Some platforms (e.g. Chromecast) report a playhead
    // a few milliseconds past the end of the buffer once it runs dry, so allow
    // a small overshoot.  Otherwise the timer stopped above would never be
    // rescheduled and playback would stall at the boundary.
    if (fromEnd < -tolerance || fromEnd > threshold) {
      return;
    }

    // Set the intended time to seek to in order to cross the boundary.
    this.boundaryTime_ = lastInitRef.boundaryEnd +
        shaka.media.StreamingEngine.APPEND_WINDOW_END_FUDGE_;
    // Schedule a time tick when the boundary theoretically should be reached,
    // else we'd risk getting stalled if a waiting event doesn't come due to
    // a segment misalignment near a boundary.
    this.crossBoundaryTimer_.tickAfter(Math.max(0, fromEnd));
  }

  /**
   * Returns whether the reference should be discarded. If the segment crosses
   * a boundary, we'll discard it based on the crossBoundaryStrategy.
   *
   * @param {!shaka.media.StreamingEngine.MediaState_} mediaState
   * @param {!shaka.media.SegmentReference} reference
   * @private
   */
  discardReferenceByBoundary_(mediaState, reference) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    if (mediaState.type === ContentType.TEXT) {
      return false;
    }

    const lastInitRef = mediaState.lastInitSegmentReference;
    if (!lastInitRef) {
      return false;
    }

    const CrossBoundaryStrategy = shaka.config.CrossBoundaryStrategy;
    const logPrefix = shaka.media.StreamingEngine.logPrefix_(mediaState);

    const initRef = reference.initSegmentReference;
    const crossesBoundary =
        lastInitRef.boundaryEnd !== initRef.boundaryEnd;
    let discard = crossesBoundary;
    // Some devices can play plain data when initialized with an encrypted
    // init segment. We can keep the MediaSource in this case.
    if (this.getCrossBoundaryStrategy_() ===
          CrossBoundaryStrategy.RESET_TO_ENCRYPTED) {
      if (!lastInitRef.encrypted && !initRef.encrypted) {
        // We're crossing a plain to plain boundary, allow the reference.
        discard = false;
      }
      if (lastInitRef.encrypted) {
        // We initialized MediaSource with an encrypted init segment, from
        // now on, we can keep the buffer.
        shaka.log.debug(logPrefix, 'stream is encrypted, ' +
          'discard crossBoundaryStrategy');
        this.crossBoundaryHasEncryptedInit_ = true;
      }
    }
    const strategy = this.getCrossBoundaryStrategy_();
    if (strategy === CrossBoundaryStrategy.RESET_ON_ENCRYPTION_CHANGE) {
      if (lastInitRef.encrypted == initRef.encrypted) {
        // We're crossing a plain to plain boundary or we're crossing a
        // encrypted to encrypted boundary, allow the reference.
        discard = false;
      }
    }
    if (strategy === CrossBoundaryStrategy.KEEP &&
        lastInitRef.mimeType && initRef.mimeType) {
      const MimeUtils = shaka.util.MimeUtils;
      const oldCodec = MimeUtils.getNormalizedCodec(
          MimeUtils.getCodecs(lastInitRef.mimeType));
      const newCodec = MimeUtils.getNormalizedCodec(
          MimeUtils.getCodecs(initRef.mimeType));
      if (lastInitRef.mimeType == initRef.mimeType &&
          oldCodec == newCodec) {
        discard = false;
      }
    }

    // This function discards both audio and video references. When a
    // reset is triggered later, it does not need to be invoked per
    // content type. Instead, we only check whether the leading content
    // type can reset MSE.
    const leadingMediaState = (this.mediaStates_.get(ContentType.VIDEO) ||
        this.mediaStates_.get(ContentType.AUDIO)) === mediaState;

    const crossBoundaryReset =
        leadingMediaState && crossesBoundary &&
        this.crossBoundaryResetPending_;

    if (crossBoundaryReset) {
      // The next boundary reference completes the internal seek operation,
      // whether KEEP accepts the reference or a reset is required.
      this.crossBoundaryResetPending_ = false;
    }

    // crossBoundaryReset is used when a seek occurs due to crossing the
    // boundary without user interaction. mediaState.seeked occurs when the
    // user explicitly seeks.
    // If discarded & seeked across a boundary, reset MediaSource.
    if (leadingMediaState && discard &&
        (crossBoundaryReset || mediaState.seeked)) {
      shaka.log.debug(logPrefix, 'reset mediaSource',
          'from=', mediaState.lastInitSegmentReference,
          'to=', reference.initSegmentReference);

      this.resetMediaSource(/* force= */ true).then(() => {
        const eventName = shaka.util.FakeEvent.EventName.BoundaryCrossed;
        const data = new Map()
            .set('oldEncrypted', lastInitRef.encrypted)
            .set('newEncrypted', initRef.encrypted);
        this.playerInterface_.onEvent(
            new shaka.util.FakeEvent(eventName, data));
      });
    }
    return discard;
  }

  /**
   * @param {boolean=} includeText
   * @return {!Map<shaka.util.ManifestParserUtils.ContentType,
   *               shaka.extern.Stream>}
   * @private
   */
  getStreamsByType_(includeText = false) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;

    const updateCodecsAndMimeType = (stream) => {
      if (stream.fullMimeTypes && stream.fullMimeTypes.size > 1) {
        if (this.mediaStates_.has(stream.type)) {
          const mediaState = this.mediaStates_.get(stream.type);
          const bufferEnd =
            this.playerInterface_.mediaSourceEngine.bufferEnd(mediaState.type);
          const presentationTime = this.playerInterface_.getPresentationTime();
          const reference = this.getSegmentReferenceNeeded_(
              mediaState, presentationTime, bufferEnd);
          if (reference && reference.codecs && reference.mimeType) {
            stream.codecs = reference.codecs;
            stream.mimeType = reference.mimeType;
          }
        }
      }
    };

    /**
     * @type {!Map<shaka.util.ManifestParserUtils.ContentType,
     *              shaka.extern.Stream>}
     */
    const streamsByType = new Map();
    const audio = this.currentVariant_.audio;
    if (audio) {
      updateCodecsAndMimeType(audio);
      streamsByType.set(ContentType.AUDIO, audio);
    }
    const video = this.currentVariant_.video;
    if (video) {
      updateCodecsAndMimeType(video);
      streamsByType.set(ContentType.VIDEO, video);
    }
    if (includeText && this.currentTextStream_) {
      streamsByType.set(ContentType.TEXT, this.currentTextStream_);
    }
    return streamsByType;
  }

  /**
   * @param {shaka.media.StreamingEngine.MediaState_} mediaState
   * @return {string} A log prefix of the form ($CONTENT_TYPE:$STREAM_ID), e.g.,
   *   "(audio:5)" or "(video:hd)".
   * @private
   */
  static logPrefix_(mediaState) {
    return '(' + mediaState.type + ':' + mediaState.stream.id + ')';
  }
};


/**
 * @typedef {{
 *   getPresentationTime: function():number,
 *   getBandwidthEstimate: function():number,
 *   getPlaybackRate: function():number,
 *   video: !HTMLMediaElement,
 *   mediaSourceEngine: !shaka.media.MediaSourceEngine,
 *   netEngine: shaka.net.NetworkingEngine,
 *   onError: function(!shaka.util.Error),
 *   onEvent: function(!Event),
 *   onSegmentAppended: function(!shaka.media.SegmentReference,
 *     !shaka.extern.Stream, boolean, boolean, ?number),
 *   onInitSegmentAppended: function(!number,!shaka.media.InitSegmentReference),
 *   beforeAppendSegment: function(
 *     shaka.util.ManifestParserUtils.ContentType,!BufferSource):Promise,
 *   disableStream: function(!shaka.extern.Stream, number):boolean,
 *   shouldPrefetchNextSegment: function(!shaka.media.SegmentReference,
 *     !shaka.extern.Stream):boolean,
 *   getKeySystem: function():string,
 * }}
 *
 * @property {function():number} getPresentationTime
 *   Get the position in the presentation (in seconds) of the content that the
 *   viewer is seeing on screen right now.
 * @property {function():number} getBandwidthEstimate
 *   Get the estimated bandwidth in bits per second.
 * @property {function():number} getPlaybackRate
 *   Get the playback rate.
 * @property {!HTMLVideoElement} video
 *   Get the video element.
 * @property {!shaka.media.MediaSourceEngine} mediaSourceEngine
 *   The MediaSourceEngine. The caller retains ownership.
 * @property {shaka.net.NetworkingEngine} netEngine
 *   The NetworkingEngine instance to use. The caller retains ownership.
 * @property {function(!shaka.util.Error)} onError
 *   Called when an error occurs. If the error is recoverable (see
 *   {@link shaka.util.Error}) then the caller may invoke either
 *   StreamingEngine.switch*() or StreamingEngine.seeked() to attempt recovery.
 * @property {function(!Event)} onEvent
 *   Called when an event occurs that should be sent to the app.
 * @property {function(!shaka.media.SegmentReference,
 *     !shaka.extern.Stream, boolean, boolean, ?number)} onSegmentAppended
 *   Called after a segment is successfully appended to a MediaSource.
 * @property {function(!number,
 *                     !shaka.media.InitSegmentReference)} onInitSegmentAppended
 *   Called when an init segment is appended to a MediaSource.
 * @property {!function(shaka.util.ManifestParserUtils.ContentType,
 *   !BufferSource):Promise} beforeAppendSegment
 *   A function called just before appending to the source buffer.
 * @property {function(!shaka.extern.Stream, number):boolean} disableStream
 *   Called to temporarily disable a stream i.e. disabling all variant
 *   containing said stream.
 * @property {function(!shaka.media.SegmentReference,
 *     !shaka.extern.Stream):boolean} shouldPrefetchNextSegment
 * @property {function():string} getKeySystem
 *   Gets currently used key system or empty if not used.
 */
shaka.media.StreamingEngine.PlayerInterface;


/**
 * @typedef {{
 *   type: shaka.util.ManifestParserUtils.ContentType,
 *   stream: shaka.extern.Stream,
 *   segmentIterator: shaka.media.SegmentIterator,
 *   lastSegmentReference: shaka.media.SegmentReference,
 *   lastInitSegmentReference: shaka.media.InitSegmentReference,
 *   lastTimestampOffset: ?number,
 *   lastAppendWindowStart: ?number,
 *   lastAppendWindowEnd: ?number,
 *   lastCodecs: ?string,
 *   lastMimeType: ?string,
 *   restoreStreamAfterTrickPlay: ?shaka.extern.Stream,
 *   endOfStream: boolean,
 *   performingUpdate: boolean,
 *   updateTimer: shaka.util.Timer,
 *   updateId: number,
 *   waitingToClearBuffer: boolean,
 *   waitingToFlushBuffer: boolean,
 *   clearBufferSafeMargin: number,
 *   clearingBuffer: boolean,
 *   seeked: boolean,
 *   adaptation: boolean,
 *   recovering: boolean,
 *   hasError: boolean,
 *   operation: shaka.net.NetworkingEngine.PendingRequest,
 *   segmentPrefetch: shaka.media.SegmentPrefetch,
 *   dependencyMediaState: ?shaka.media.StreamingEngine.MediaState_,
 *   detachedAt: ?number,
 *   detachedEndTime: ?number,
 *   detaching: boolean,
 *   resets: number,
 * }}
 *
 * @description
 * Contains the state of a logical stream, i.e., a sequence of segmented data
 * for a particular content type. At any given time there is a Stream object
 * associated with the state of the logical stream.
 *
 * @property {shaka.util.ManifestParserUtils.ContentType} type
 *   The stream's content type, e.g., 'audio', 'video', or 'text'.
 * @property {shaka.extern.Stream} stream
 *   The current Stream.
 * @property {shaka.media.SegmentIndexIterator} segmentIterator
 *   An iterator through the segments of |stream|.
 * @property {shaka.media.SegmentReference} lastSegmentReference
 *   The SegmentReference of the last segment that was appended.
 * @property {shaka.media.InitSegmentReference} lastInitSegmentReference
 *   The InitSegmentReference of the last init segment that was appended.
 * @property {?number} lastTimestampOffset
 *   The last timestamp offset given to MediaSourceEngine for this type.
 * @property {?number} lastAppendWindowStart
 *   The last append window start given to MediaSourceEngine for this type.
 * @property {?number} lastAppendWindowEnd
 *   The last append window end given to MediaSourceEngine for this type.
 * @property {?string} lastCodecs
 *   The last append codecs given to MediaSourceEngine for this type.
 * @property {?string} lastMimeType
 *   The last append mime type given to MediaSourceEngine for this type.
 * @property {?shaka.extern.Stream} restoreStreamAfterTrickPlay
 *   The Stream to restore after trick play mode is turned off.
 * @property {boolean} endOfStream
 *   True indicates that the end of the buffer has hit the end of the
 *   presentation.
 * @property {boolean} performingUpdate
 *   True indicates that an update is in progress.
 * @property {shaka.util.Timer} updateTimer
 *   A timer used to update the media state.
 * @property {number} updateId
 *   Incremented each time an update is scheduled, so that an update that
 *   awaited something can tell whether a newer one took over.
 * @property {boolean} waitingToClearBuffer
 *   True indicates that the buffer must be cleared after the current update
 *   finishes.
 * @property {boolean} waitingToFlushBuffer
 *   True indicates that the buffer must be flushed after it is cleared.
 * @property {number} clearBufferSafeMargin
 *   The amount of buffer to retain when clearing the buffer after the update.
 * @property {boolean} clearingBuffer
 *   True indicates that the buffer is being cleared.
 * @property {boolean} seeked
 *   True indicates that the presentation just seeked.
 * @property {boolean} adaptation
 *   True indicates that the presentation just automatically switched variants.
 * @property {boolean} recovering
 *   True indicates that the last segment was not appended because it could not
 *   fit in the buffer.
 * @property {boolean} hasError
 *   True indicates that the stream has encountered an error and has stopped
 *   updating.
 * @property {shaka.net.NetworkingEngine.PendingRequest} operation
 *   Operation with the number of bytes to be downloaded.
 * @property {?shaka.media.SegmentPrefetch} segmentPrefetch
 *   A prefetch object for managing prefetching. Null if unneeded
 *   (if prefetching is disabled, etc).
 * @property {?shaka.media.StreamingEngine.MediaState_} dependencyMediaState
 *   A dependency media state.
 * @property {?number} detachedAt
 *   The presentation time at which the SourceBuffer for this type was
 *   detached, since the stream had nothing else to play while the other one
 *   went on. Null while the SourceBuffer is attached.
 * @property {?number} detachedEndTime
 *   The end time of the stream when its SourceBuffer was detached.
 * @property {boolean} detaching
 *   True while the SourceBuffer is being removed.
 * @property {number} resets
 *   The number of MediaSource resets, so that updates started before one
 *   don't change the state of those started after it.
 * @private
 */
shaka.media.StreamingEngine.MediaState_;


/**
 * The fudge factor for appendWindowStart.  By adjusting the window backward, we
 * avoid rounding errors that could cause us to remove the keyframe at the start
 * of the Period.
 *
 * NOTE: This was increased as part of the solution to
 * https://github.com/shaka-project/shaka-player/issues/1281
 *
 * @const {number}
 * @private
 */
shaka.media.StreamingEngine.APPEND_WINDOW_START_FUDGE_ = 0.1;


/**
 * The fudge factor for appendWindowEnd.  By adjusting the window backward, we
 * avoid rounding errors that could cause us to remove the last few samples of
 * the Period.  This rounding error could then create an artificial gap and a
 * stutter when the gap-jumping logic takes over.
 *
 * https://github.com/shaka-project/shaka-player/issues/1597
 *
 * @const {number}
 * @private
 */
shaka.media.StreamingEngine.APPEND_WINDOW_END_FUDGE_ = 0.1;


/**
 * The maximum number of segments by which a stream can get ahead of other
 * streams.
 *
 * Introduced to keep StreamingEngine from letting one media type get too far
 * ahead of another.  For example, audio segments are typically much smaller
 * than video segments, so in the time it takes to fetch one video segment, we
 * could fetch many audio segments.  This doesn't help with buffering, though,
 * since the intersection of the two buffered ranges is what counts.
 *
 * @const {number}
 * @private
 */
shaka.media.StreamingEngine.MAX_RUN_AHEAD_SEGMENTS_ = 1;


/**
 * The minimum amount a stream may get ahead of the others, in seconds,
 * regardless of segment duration.
 *
 * MAX_RUN_AHEAD_SEGMENTS_ counts segments, which collapses to nothing when a
 * reference is a single frame.  This floor keeps the rule expressed in the
 * quantity it is really about — how far the streams may drift apart — and
 * binds only when a segment is shorter than it.
 *
 * @const {number}
 * @private
 */
shaka.media.StreamingEngine.MIN_RUN_AHEAD_SECONDS_ = 0.5;


/**
 * The threshold to decide if we're close to a boundary. If presentation time
 * is before this offset, boundary crossing logic will be skipped.
 *
 * @const {number}
 * @private
 */
shaka.media.StreamingEngine.CROSS_BOUNDARY_END_THRESHOLD_ = 1;


/**
 * Tolerance for matching the playhead to an internally requested boundary
 * seek, in seconds. This accounts for browsers rounding or clamping the media
 * element's currentTime value.
 *
 * @const {number}
 * @private
 */
shaka.media.StreamingEngine.CROSS_BOUNDARY_SEEK_TOLERANCE_ = 0.1;


/**
 * How long, in wall-clock seconds, before the end of its buffer a stream that
 * ends early is detached, since the playhead can stop slightly before it.
 * Scaled by the playback rate when compared with media times.
 *
 * @const {number}
 * @private
 */
shaka.media.StreamingEngine.DETACH_TOLERANCE_ = 0.1;


/**
 * The minimum time, in seconds, that a stream must go on after the other one
 * ends to detach the other one's SourceBuffer. Shorter tails are left to
 * endOfStream().
 *
 * @const {number}
 * @private
 */
shaka.media.StreamingEngine.MIN_DETACH_TAIL_ = 1;


/**
 * The threshold to decide if we are in the end or not when we need find a
 * segment.
 *
 * @const {number}
 * @private
 */
shaka.media.StreamingEngine.LOOKUP_TIME_DURATION_THRESHOLD_ = 1;
