/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @fileoverview
 */

goog.provide('shaka.text.NativeTextDisplayer');

goog.require('mozilla.LanguageMapping');
goog.require('shaka.device.DeviceFactory');
goog.require('shaka.device.IDevice');
goog.require('shaka.text.Utils');
goog.require('shaka.util.EventManager');
goog.require('shaka.util.FakeEvent');
goog.require('shaka.util.LanguageUtils');
goog.require('shaka.util.ManifestParserUtils');
goog.require('shaka.util.StreamUtils');
goog.require('shaka.util.Timer');
goog.requireType('shaka.Player');

/**
 * A text displayer plugin using the browser's native VTTCue interface.
 *
 * @implements {shaka.extern.TextDisplayer}
 * @export
 */
shaka.text.NativeTextDisplayer = class {
  /**
   * @param {shaka.Player} player
   */
  constructor(player) {
    /** @private {?shaka.Player} */
    this.player_ = player;

    /** @private {shaka.util.EventManager} */
    this.eventManager_ = new shaka.util.EventManager();

    /** @private {shaka.util.EventManager} */
    this.loadEventManager_ = new shaka.util.EventManager();

    /** @private {?shaka.extern.TextDisplayerConfiguration} */
    this.config_ = null;

    /** @private {?HTMLMediaElement} */
    this.video_ = null;

    /** @private {Map<number, !HTMLTrackElement>} */
    this.trackNodes_ = new Map();

    /**
     * ID of the currently active text track. -1 means no track is active.
     * @private {number}
     */
    this.trackId_ = -1;

    /**
     * ID of the player's active text track (-1 if none) when the <track>
     * elements were last synchronised, or null if they were never
     * synchronised.  The player dispatches 'textchanged' asynchronously, so
     * this tells whether its selection changed since the last sync.
     *
     * This is not the same as trackId_, which is the <track> element active in
     * the media element.  They differ when the user disables the track from
     * the browser's subtitle menu (trackId_ is -1, but the player's track is
     * still active, only hidden), and in src= mode when the player's active
     * track is a native TextTrack with no <track> element of ours.
     *
     * @private {?number}
     */
    this.lastSyncedPlayerTrackId_ = null;

    /** @private {boolean} */
    this.visible_ = false;

    /**
     * Timer used to debounce the textTracks 'change' event.
     * @private {?shaka.util.Timer}
     */
    this.timer_ = null;

    this.eventManager_.listen(player,
        shaka.util.FakeEvent.EventName.Loaded, () => this.syncTextTracks_());

    // In src= mode the player creates the displayer before it can list its
    // text tracks, so the tracks are synchronised on first use instead.
    if (this.isSrcEqualsMode_()) {
      this.attach_();
    } else {
      this.syncTextTracks_();
    }
  }

  /**
   * @override
   * @export
   */
  configure(config) {
    this.config_ = config;
  }

  /**
   * Removes cues whose time range overlaps with [start, end).
   * Returns false only if this instance has already been destroyed.
   *
   * @override
   * @export
   */
  remove(start, end) {
    if (!this.player_) {
      return false;
    }

    const activeTrack = this.getActiveTrack_();
    if (activeTrack) {
      shaka.text.Utils.removeCuesFromTextTrack(
          activeTrack, (cue) => cue.startTime < end && cue.endTime > start);
    }

    return true;
  }

  /**
   * Appends cues to the active track, applying the subtitle delay if set.
   *
   * @override
   * @export
   */
  append(cues) {
    this.syncIfSelectionChanged_();
    const activeTrack = this.getActiveTrack_();
    if (!activeTrack) {
      return;
    }

    const delay = this.config_?.subtitleDelay ?? 0;
    const adjustedCues = delay !== 0 ?
      cues.map((cue) => {
        const shifted = cue.clone();
        shifted.startTime = Math.max(0, shifted.startTime + delay);
        shifted.endTime = Math.max(0, shifted.endTime + delay);
        return shifted;
      }) :
      cues;

    shaka.text.Utils.appendCuesToTextTrack(activeTrack, adjustedCues);
  }

  /**
   * @override
   * @export
   */
  destroy() {
    if (this.player_) {
      if (this.video_) {
        this.onUnloading_();
      }
      this.player_ = null;
    }

    this.timer_?.stop();
    this.timer_ = null;
    this.eventManager_?.release();
    this.eventManager_ = null;
    this.loadEventManager_?.release();
    this.loadEventManager_ = null;

    return Promise.resolve();
  }

  /**
   * @override
   * @export
   */
  isTextVisible() {
    return this.visible_;
  }

  /**
   * Shows or hides subtitles. Handles both MSE and SRC_EQUALS playback modes.
   *
   * @override
   * @export
   */
  setTextVisibility(on) {
    this.visible_ = on;
    this.syncIfSelectionChanged_();

    const activeTrack = this.getActiveTrack_();
    if (activeTrack) {
      this.applyVisibilityToTrack_(activeTrack, on);
      return;
    }

    if (this.isSrcEqualsMode_()) {
      this.applyVisibilityToSrcEqualsTracks_(on);
    }
  }

  /**
   * @override
   * @export
   */
  setTextLanguage(_language) {
    // unused
  }

  /**
   * Cleans up internal state when the player starts unloading content.
   * Registered with listenOnce, so it fires at most once per playback session.
   *
   * @private
   */
  onUnloading_() {
    this.timer_?.stop();
    this.timer_ = null;

    this.loadEventManager_?.removeAll();

    for (const trackNode of this.trackNodes_.values()) {
      trackNode.remove();
    }
    this.trackNodes_.clear();
    this.trackId_ = -1;
    this.lastSyncedPlayerTrackId_ = null;
    this.video_ = null;
  }

  /**
   * Starts tracking the media element once the player is loaded.
   *
   * @private
   */
  attach_() {
    if (this.video_ || !this.player_) {
      return;
    }
    const LoadMode = shaka.text.NativeTextDisplayer.LoadMode_;
    const loadMode = this.player_.getLoadMode();
    if (loadMode !== LoadMode.MEDIA_SOURCE &&
        loadMode !== LoadMode.SRC_EQUALS) {
      return;
    }
    this.video_ = this.player_.getMediaElement();
    const EventName = shaka.util.FakeEvent.EventName;
    this.eventManager_.listenOnce(this.player_,
        EventName.Unloading, () => this.onUnloading_());
    this.loadEventManager_.listen(this.player_, EventName.TextChanged, () => {
      // A pending 'change' carries a selection the player doesn't know yet,
      // and it will notify the player when it is handled.
      if (!this.timer_) {
        this.syncTextTracks_();
      }
    });
    this.loadEventManager_.listen(this.video_.textTracks,
        'change', () => this.onChange_());
  }

  /**
   * The player selects tracks synchronously but announces it asynchronously
   * with 'textchanged'.  Synchronise before using the active track, so cues
   * and visibility go to the newly selected track.
   *
   * @private
   */
  syncIfSelectionChanged_() {
    if (!this.player_) {
      return;
    }
    this.attach_();
    if (!this.video_) {
      return;
    }
    const active = this.player_.getTextTracks().find((t) => t.active);
    if ((active ? active.id : -1) !== this.lastSyncedPlayerTrackId_) {
      this.syncTextTracks_();
    }
  }

  /**
   * Synchronises the DOM <track> elements with the player's track list.
   * Creates elements for new tracks, reuses existing ones, and removes
   * any that are no longer present.
   *
   * @private
   */
  syncTextTracks_() {
    this.attach_();
    if (!this.video_) {
      return;
    }

    /** @type {Map<number, !HTMLTrackElement>} */
    const newTrackNodes = new Map();
    const tracks = this.player_.getTextTracks();
    const nativeTrackIds = this.getNativeTrackIds_();
    const previousTrackId = this.trackId_;
    const previousNode = this.trackNodes_.get(previousTrackId);

    this.trackId_ = -1;
    this.lastSyncedPlayerTrackId_ = -1;
    for (const track of tracks) {
      if (track.active) {
        this.lastSyncedPlayerTrackId_ = track.id;
      }
      // The browser already displays tracks that have a native TextTrack.
      if (nativeTrackIds.has(track.id)) {
        continue;
      }
      const trackNode = this.trackNodes_.has(track.id) ?
          this.reuseTrackNode_(track) : this.createTrackNode_(track);

      newTrackNodes.set(track.id, trackNode);

      if (track.active) {
        this.trackId_ = track.id;
      }
    }

    // Remove from the DOM any tracks no longer in the player's list.
    for (const trackNode of this.trackNodes_.values()) {
      trackNode.remove();
    }

    this.trackNodes_ = newTrackNodes;
    // A selected track the user disabled (e.g. from the browser's subtitle
    // menu) stays disabled: its 'change' event tells the player.
    if (this.trackId_ !== previousTrackId ||
        this.trackNodes_.get(this.trackId_) !== previousNode) {
      this.activateCurrentTrack_();
    }
  }

  /**
   * Returns the IDs of the player's tracks that already have a TextTrack of
   * their own, which happens in src= mode.
   *
   * @return {!Set<number>}
   * @private
   */
  getNativeTrackIds_() {
    const ids = new Set();
    if (this.isSrcEqualsMode_()) {
      const Displayer = shaka.text.NativeTextDisplayer;
      for (const textTrack of Array.from(this.video_.textTracks)) {
        if (!textTrack.id.startsWith(Displayer.TRACK_ID_PREFIX)) {
          ids.add(shaka.util.StreamUtils.html5TrackId(textTrack));
        }
      }
    }
    return ids;
  }

  /**
   * Handles manual changes to the video's textTracks (e.g. the user enables a
   * track through the browser's native subtitle menu). Applies debounce because
   * the 'change' event can fire multiple times in quick succession.
   *
   * @private
   */
  onChange_() {
    if (!this.trackNodes_.size || this.timer_) {
      // A tick is already queued; the debounce absorbs additional events.
      return;
    }

    // Snapshot the current video reference so we can detect if it changes
    // while the timer is pending (e.g. an unload happens in the meantime).
    const videoSnapshot = this.video_;

    this.timer_ = new shaka.util.Timer(() => {
      this.timer_ = null;

      if (this.video_ !== videoSnapshot) {
        return;
      }

      const resolvedTrackId = this.resolveActiveTrackId_();
      this.disableAllTracksExcept_(resolvedTrackId);

      if (this.trackId_ !== resolvedTrackId) {
        // Cues removed while the player switches tracks belong to the previous
        // track. Keep it active until selectTextTrack() returns.
        this.syncTrackSelectionWithPlayer_(resolvedTrackId);
        this.trackId_ = resolvedTrackId;
      }
    }).tickAfter(0);
  }

  /**
   * Returns the active TextTrack, or null if none is currently active.
   *
   * @return {?TextTrack}
   * @private
   */
  getActiveTrack_() {
    return this.trackNodes_.has(this.trackId_) ?
        this.trackNodes_.get(this.trackId_).track : null;
  }

  /**
   * Applies the visibility mode to a specific track without touching tracks
   * that are already 'disabled' (e.g. manually turned off by the user).
   *
   * @param {TextTrack} track
   * @param {boolean} visible
   * @private
   */
  applyVisibilityToTrack_(track, visible) {
    if (track.mode === 'disabled') {
      return;
    }
    const targetMode = visible ? 'showing' : 'hidden';
    if (track.mode !== targetMode) {
      track.mode = targetMode;
    }
  }

  /**
   * Returns true if the player is currently in SRC_EQUALS mode.
   *
   * @return {boolean}
   * @private
   */
  isSrcEqualsMode_() {
    if (!this.player_) {
      return false;
    }
    const LoadMode = shaka.text.NativeTextDisplayer.LoadMode_;
    return this.player_.getLoadMode() === LoadMode.SRC_EQUALS;
  }

  /**
   * Manages subtitle visibility in SRC_EQUALS mode, where tracks are controlled
   * directly by the HTMLMediaElement rather than MSE.
   *
   * @param {boolean} on
   * @private
   */
  applyVisibilityToSrcEqualsTracks_(on) {
    const textTracks = Array.from(this.player_.getMediaElement().textTracks)
        .filter((track) =>
          ['captions', 'subtitles', 'forced'].includes(track.kind));

    if (on) {
      // If a track is already 'showing', do nothing to avoid disrupting state.
      const alreadyShowing = textTracks.some((t) => t.mode === 'showing');
      if (!alreadyShowing) {
        const firstHidden = textTracks.find((t) => t.mode === 'hidden');
        if (firstHidden) {
          firstHidden.mode = 'showing';
        }
      }
    } else {
      for (const track of textTracks) {
        if (track.mode === 'showing') {
          track.mode = 'hidden';
        }
      }
    }
  }

  /**
   * Reuses an existing <track> DOM node for a known track.
   * Disables the node if the track is no longer active, and removes the entry
   * from the original map so that onTextChanged_ can detect orphaned nodes.
   *
   * @param {!shaka.extern.TextTrack} track
   * @return {!HTMLTrackElement}
   * @private
   */
  reuseTrackNode_(track) {
    const trackNode = this.trackNodes_.get(track.id);
    if (!track.active && trackNode.track.mode !== 'disabled') {
      trackNode.track.mode = 'disabled';
    }
    this.trackNodes_.delete(track.id);
    return trackNode;
  }

  /**
   * Creates a new <track> DOM element for the given track and appends it to
   * the video element.
   *
   * @param {!shaka.extern.TextTrack} track
   * @return {!HTMLTrackElement}
   * @private
   */
  createTrackNode_(track) {
    const trackNode = /** @type {!HTMLTrackElement} */ (
      this.video_.ownerDocument.createElement('track'));

    trackNode.id = shaka.text.NativeTextDisplayer.TRACK_ID_PREFIX + track.id;
    trackNode.kind = this.getTrackKind_(track);
    trackNode.label = this.getTrackLabel_(track);
    trackNode.srclang = this.resolveTrackLanguage_(track);

    // Chrome may refuse to list tracks without a src in its built-in caption
    // menu. In Safari, toggling a track from 'disabled'/'hidden' back to
    // 'showing' without a src causes a visible flash. The minimal WEBVTT data
    // URL prevents both issues.
    trackNode.src = 'data:,WEBVTT';

    this.video_.appendChild(trackNode);

    // The player owns the track selection, so the browser must not run its
    // automatic text track selection over these tracks.  WebKit skips that
    // selection only for tracks whose mode was changed by script after they
    // were added to the media element; a track left untouched is selected by
    // the user's system language and replaces the player's choice (which
    // onChange_ then reports back to the player).  Setting 'disabled' alone
    // is a no-op, so go through 'hidden' to mark the track as configured.
    trackNode.track.mode = 'hidden';
    trackNode.track.mode = 'disabled';
    return trackNode;
  }

  /**
   * Resolves the appropriate srclang value for a track based on its declared
   * language. Falls back to 'und' (undetermined) if the language is unknown.
   *
   * @param {!shaka.extern.TextTrack} track
   * @return {string}
   * @private
   */
  resolveTrackLanguage_(track) {
    if (!track.language) {
      return 'und';
    }
    if (track.language in mozilla.LanguageMapping) {
      return track.language;
    }
    return shaka.util.LanguageUtils.getBase(track.language) ?? 'und';
  }

  /**
   * Activates the track identified by this.trackId_ among the newly built
   * nodes, respecting the current mode if it was changed manually by the user.
   *
   * @private
   */
  activateCurrentTrack_() {
    if (this.trackId_ <= -1) {
      return;
    }

    if (!this.trackNodes_.has(this.trackId_)) {
      this.trackId_ = -1;
      return;
    }

    const track = this.trackNodes_.get(this.trackId_).track;
    // Only update the mode when the track is 'disabled'. If the user changed
    // it manually (e.g. hid it), we respect that choice; onChange_ will update
    // visible_ accordingly.
    if (track.mode === 'disabled') {
      track.mode = this.visible_ ? 'showing' : 'hidden';
    }
  }

  /**
   * Determines which track should be active after a 'change' event.
   * Prefers the previously selected track; otherwise picks the first 'showing'
   * track, and falls back to the first 'hidden' track.
   *
   * @return {number} The ID of the track to activate, or -1 if none.
   * @private
   */
  resolveActiveTrackId_() {
    let trackId = -1;

    // Prefer the previously active track.
    if (this.trackNodes_.has(this.trackId_)) {
      const mode = this.trackNodes_.get(this.trackId_).track.mode;
      if (mode === 'showing') {
        return this.trackId_;
      }
      if (mode === 'hidden') {
        trackId = this.trackId_;
      }
    }

    // Fallback: find any 'showing' track, or the first 'hidden' one.
    for (const id of this.trackNodes_.keys()) {
      const trackNode = /** @type {!HTMLTrackElement} */ (
        this.trackNodes_.get(id));
      if (trackNode.track.mode === 'showing') {
        return id;
      }
      if (trackId < 0 && trackNode.track.mode === 'hidden') {
        trackId = id;
      }
    }

    return trackId;
  }

  /**
   * Sets all tracks except the specified one to 'disabled', avoiding
   * unnecessary change events on tracks that are already disabled.
   *
   * @param {number} keepTrackId
   * @private
   */
  disableAllTracksExcept_(keepTrackId) {
    const keepNode = this.trackNodes_.get(keepTrackId);
    for (const trackNode of this.trackNodes_.values()) {
      if (trackNode !== keepNode && trackNode.track.mode !== 'disabled') {
        trackNode.track.mode = 'disabled';
      }
    }
  }

  /**
   * Notifies the player of the newly selected track, or clears the selection
   * if trackId is -1.
   *
   * @param {number} trackId
   * @private
   */
  syncTrackSelectionWithPlayer_(trackId) {
    if (trackId > -1) {
      const textTrack =
          this.player_.getTextTracks().find((t) => t.id === trackId);
      if (textTrack) {
        this.player_.selectTextTrack(textTrack);
        return;
      }
    }
    // Keep a selected track that the browser displays (src= mode).
    const nativeTrack = this.player_.getTextTracks().find(
        (t) => t.active && !this.trackNodes_.has(t.id));
    this.player_.selectTextTrack(nativeTrack || null);
  }

  /**
   * Returns the appropriate `kind` value for a <track> element.
   * WebKit requires the 'forced' kind for forced tracks; other browsers use
   * 'captions' for closed captions and 'subtitles' as the default.
   *
   * @param {!shaka.extern.TextTrack} track
   * @return {string}
   * @private
   */
  getTrackKind_(track) {
    const device = shaka.device.DeviceFactory.getDevice();
    if (track.forced && device.getBrowserEngine() ===
        shaka.device.IDevice.BrowserEngine.WEBKIT) {
      return 'forced';
    }
    const ManifestParserUtils = shaka.util.ManifestParserUtils;
    if (track.kind === ManifestParserUtils.TextStreamKind.CLOSED_CAPTION) {
      return 'captions';
    }
    return 'subtitles';
  }

  /**
   * Builds a human-readable label for a track. Priority order:
   * 1. track.label (if explicitly set)
   * 2. Intl.DisplayNames resolution (when available)
   * 3. Full language name from LanguageMapping (exact match)
   * 4. Base language name from LanguageMapping with variant in parentheses
   * 5. originalTextId with the language code in parentheses if they differ
   *
   * @param {!shaka.extern.TextTrack} track
   * @return {string}
   * @private
   */
  getTrackLabel_(track) {
    if (track.label) {
      return track.label;
    }

    if (track.language) {
      const base = shaka.util.LanguageUtils.getBase(track.language);

      // 1. Intl.DisplayNames — preferred when available: provides OS-level
      //    resolution for any valid BCP-47 tag in the user's UI locale without
      //    relying on a hand-maintained mapping.
      const displayName =
          shaka.util.LanguageUtils.getIntlDisplayName(track.language);
      if (displayName) {
        return displayName;
      }

      // 2. Exact match in mozilla.LanguageMapping.
      const exactMatch = mozilla.LanguageMapping[track.language];
      if (exactMatch) {
        return exactMatch;
      }

      // 3. Base-language match in mozilla.LanguageMapping, with the full tag
      //    shown in parentheses so the variant is still visible to the user.
      const baseMatch = base && mozilla.LanguageMapping[base];
      if (baseMatch) {
        return base === track.language ?
            baseMatch : `${baseMatch} (${track.language})`;
      }
    }

    // Last resort: use originalTextId, coercing nullish values to an empty
    // string.
    const fallback = String(track.originalTextId ?? '');
    if (track.language && track.language !== track.originalTextId) {
      return `${fallback} (${track.language})`;
    }

    return fallback;
  }
};

/**
 * Prefix of the IDs of the TextTracks this displayer creates.
 * @const {string}
 */
shaka.text.NativeTextDisplayer.TRACK_ID_PREFIX = 'shaka-native-text-displayer-';

/**
 * Named constants mirroring shaka.Player.LoadMode to avoid magic numbers.
 * @enum {number}
 * @private
 */
shaka.text.NativeTextDisplayer.LoadMode_ = {
  MEDIA_SOURCE: 2,
  SRC_EQUALS: 3,
};
