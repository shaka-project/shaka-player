/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @externs
 * @suppress {duplicate} To prevent compiler errors with the namespace
 *   being declared both here and by goog.provide in the library.
 */

/** @namespace */
var shaka = {};

/** @namespace */
shaka.extern = {};

/**
 * @typedef {{
 *   base: string,
 *   buffered: string,
 *   played: string,
 *   adBreaks: string,
 *   chapters: string,
 * }}
 *
 * @property {string} base
 *   The CSS background color applied to the base of the seek bar, on top of
 *   which the buffer level and playback position are shown.
 * @property {string} buffered
 *   The CSS background color applied to the portion of the seek bar showing
 *   what has been buffered ahead of the playback position.
 * @property {string} played
 *   The CSS background color applied to the portion of the seek bar showing
 *   what has been played already.
 * @property {string} adBreaks
 *   The CSS background color applied to the portion of the seek bar showing
 *   when the ad breaks are scheduled to occur on the timeline.
 * @property {string} chapters
 *   The CSS background color applied to the portion of the seek bar showing
 *   when a chapter appears on the timeline.
 * @exportDoc
 */
shaka.extern.UISeekBarColors;

/**
 * @typedef {{
 *   base: string,
 *   level: string
 * }}
 *
 * @property {string} base
 *   The CSS background color applied to the base of the volume bar, on top of
 *   which the volume level is shown.
 * @property {string} level
 *   The CSS background color applied to the portion of the volume bar showing
 *   the volume level.
 * @exportDoc
 */
shaka.extern.UIVolumeBarColors;

/**
 * @typedef {{
 *   base: string,
 *   level: string,
 * }}
 *
 * @property {string} base
 *   The CSS background color applied to the base of the playback rate bar, on
 *   top of which the current playback rate level is shown.
 * @property {string} level
 *   The CSS background color applied to the portion of the playback rate bar
 *   showing the current playback rate level.
 * @exportDoc
 */
shaka.extern.UIPlaybackRateBarColors;

/**
 * @typedef {{
 *   720: string,
 *   1080: string,
 *   1440: string,
 *   2160: string,
 *   4320: string
 * }}
 *
 * @property {string} 720
 *   The mark that will be displayed when the quality is 720p.
 *   <br>
 *   Defaults to ''.
 * @property {string} 1080
 *   The mark that will be displayed when the quality is 1080p.
 *   <br>
 *   Defaults to 'HD'.
 * @property {string} 1440
 *   The mark that will be displayed when the quality is 1440p.
 *   <br>
 *   Defaults to '2K'.
 * @property {string} 2160
 *   The mark that will be displayed when the quality is 2160p.
 *   <br>
 *   Defaults to '4K'.
 * @property {string} 4320
 *   The mark that will be displayed when the quality is 4320p.
 *   <br>
 *   Defaults to '8K'.
 * @exportDoc
 */
shaka.extern.UIQualityMarks;

/**
 * @typedef {{
 *   small_rewind: string,
 *   small_fast_forward: string,
 *   seek_backward: string,
 *   seek_forward: string,
 *   large_rewind: string,
 *   large_fast_forward: string,
 *   home: string,
 *   end: string,
 *   captions: string,
 *   fullscreen: string,
 *   mute: string,
 *   picture_in_picture: string,
 *   increase_video_speed: string,
 *   decrease_video_speed: string,
 *   play: string,
 *   take_screenshot: string,
 *   last_frame: string,
 *   next_frame: string,
 *   previous_video: string,
 *   next_video: string,
 *   previous_chapter: string,
 *   next_chapter: string,
 *   increase_captions_size: string,
 *   decrease_captions_size: string,
 *   vr_look_left: string,
 *   vr_look_right: string,
 *   vr_look_up: string,
 *   vr_look_down: string,
 *   vr_zoom_in: string,
 *   vr_zoom_out: string,
 * }}
 *
 * Each shortcut is the value of <code>KeyboardEvent.key</code> for its key,
 * compared without case.  Modifiers come before the key, joined with a
 * <code>+</code>, such as <code>'Shift+N'</code> or
 * <code>'Ctrl+ArrowRight'</code>.  The modifiers are <code>Ctrl</code>,
 * <code>Alt</code>, <code>Shift</code> and <code>Meta</code>, also written
 * <code>Option</code> and <code>Cmd</code> as on Apple keyboards.
 * <br>
 * A shortcut works only with the modifiers it names, except for
 * <code>Shift</code>, which may also be held for a shortcut without it unless
 * another shortcut uses it with the same key.  <code>Alt</code> is not needed
 * for a character that the keyboard layout types with it, such as
 * <code>'['</code> on some layouts.
 *
 * @property {string} small_rewind
 *   Shortcut for small rewind.
 *   <br>
 *   Defaults to 'ArrowLeft'.
 * @property {string} small_fast_forward
 *   Shortcut for small fast forward.
 *   <br>
 *   Defaults to 'ArrowRight'.
 * @property {string} seek_backward
 *   Shortcut to seek backward by <code>seekButtonDistance</code> seconds.
 *   <br>
 *   Defaults to 'j'.
 * @property {string} seek_forward
 *   Shortcut to seek forward by <code>seekButtonDistance</code> seconds.
 *   <br>
 *   Defaults to 'l'.
 * @property {string} large_rewind
 *   Shortcut for large rewind.
 *   <br>
 *   Defaults to 'PageDown'.
 * @property {string} large_fast_forward
 *   Shortcut for large fast forward.
 *   <br>
 *   Defaults to 'PageUp'.
 * @property {string} home
 *   Shortcut to go home.
 *   <br>
 *   Defaults to 'Home'.
 * @property {string} end
 *   Shortcut to go end.
 *   <br>
 *   Defaults to 'End'.
 * @property {string} captions
 *   Shortcut for toggle last captions.
 *   <br>
 *   Defaults to 'c'.
 * @property {string} fullscreen
 *   Shortcut for toggle fullscreen.
 *   <br>
 *   Defaults to 'f'.
 * @property {string} picture_in_picture
 *   Shortcut for toggle picture in picture.
 *   <br>
 *   Defaults to 'p'.
 * @property {string} increase_video_speed
 *   Shortcut for increase video speed.
 *   <br>
 *   Defaults to '>'.
 * @property {string} decrease_video_speed
 *   Shortcut for decrease video speed.
 *   <br>
 *   Defaults to '<'.
 * @property {string} play
 *   Shortcut for toggle play/pause.
 *   <br>
 *   Defaults to 'k'.
 * @property {string} take_screenshot
 *   Shortcut for take screenshot.
 *   <br>
 *   Defaults to 'u'.
 * @property {string} last_frame
 *   Shortcut for return to previous frame.
 *   <br>
 *   Defaults to ','.
 * @property {string} next_frame
 *   Shortcut for advance to next frame.
 *   <br>
 *   Defaults to '.'.
 * @property {string} previous_video
 *   Shortcut to play the previous item of the queue.
 *   <br>
 *   Defaults to 'Shift+P'.
 * @property {string} next_video
 *   Shortcut to play the next item of the queue.
 *   <br>
 *   Defaults to 'Shift+N'.
 * @property {string} previous_chapter
 *   Shortcut to go to the start of the previous chapter.
 *   <br>
 *   Defaults to 'Option+ArrowLeft' on Apple devices and to
 *   'Ctrl+ArrowLeft' elsewhere.
 * @property {string} next_chapter
 *   Shortcut to go to the start of the next chapter.
 *   <br>
 *   Defaults to 'Option+ArrowRight' on Apple devices and to
 *   'Ctrl+ArrowRight' elsewhere.
 * @property {string} increase_captions_size
 *   Shortcut to choose the next larger size of
 *   <code>captionsFontScaleFactors</code> for the subtitles.
 *   <br>
 *   Defaults to '+'.
 * @property {string} decrease_captions_size
 *   Shortcut to choose the next smaller size of
 *   <code>captionsFontScaleFactors</code> for the subtitles.
 *   <br>
 *   Defaults to '-'.
 * @property {string} vr_look_left
 *   Shortcut to look to the left while VR content is displayed.  Holding it
 *   keeps turning the view.
 *   <br>
 *   Defaults to 'a'.
 * @property {string} vr_look_right
 *   Shortcut to look to the right while VR content is displayed.  Holding it
 *   keeps turning the view.
 *   <br>
 *   Defaults to 'd'.
 * @property {string} vr_look_up
 *   Shortcut to look up while VR content is displayed.  Holding it keeps
 *   turning the view.
 *   <br>
 *   Defaults to 'w'.
 * @property {string} vr_look_down
 *   Shortcut to look down while VR content is displayed.  Holding it keeps
 *   turning the view.
 *   <br>
 *   Defaults to 's'.
 * @property {string} vr_zoom_in
 *   Shortcut to zoom in the view while VR content is displayed.  The
 *   <code>+</code> key of the numeric keypad zooms in as well.
 *   <br>
 *   Defaults to ']'.
 * @property {string} vr_zoom_out
 *   Shortcut to zoom out the view while VR content is displayed.  The
 *   <code>-</code> key of the numeric keypad zooms out as well.
 *   <br>
 *   Defaults to '['.
 * @exportDoc
 */
shaka.extern.UIShortcuts;

/**
 * @typedef {{
 *   enabled: boolean,
 *   handleMetadata: boolean,
 *   handleActions: boolean,
 *   handlePosition: boolean,
 *   supportedActions: !Array<string>,
 *   allowAutoPiP: boolean,
 * }}
 *
 * @property {boolean} enabled
 *   If true, MediaSession controls will be managed by the UI.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {boolean} handleMetadata
 *   Setup MediaSession metadata from the following sources:
 *   <br>
 *   - ID3 with the `TIT2` tag for title
 *   <br>
 *   - ID3 with the `APIC` tag for image
 *   <br>
 *   - HLS with the `#EXT-X-SESSION-DATA` tag with the ID
 *     `com.apple.hls.title` for title
 *   <br>
 *   - HLS with the `#EXT-X-SESSION-DATA` tag with the ID
 *     `com.apple.hls.poster` for image
 *   <br>
 *   - DASH with `ProgramInformation` element and child `Title` field for title.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {boolean} handleActions
 *   If true, MediaSession actions supported will be managed by the UI.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {boolean} handlePosition
 *   If true, MediaSession position will be managed by the UI.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {!Array<string>} supportedActions
 *   List of supported MediaSession actions.
 * @property {boolean} allowAutoPiP
 *   If true, enables handling of browser-initiated Picture-in-Picture (PiP)
 *   requests via the MediaSession <code>enterpictureinpicture</code> action
 *   (e.g. when content is occluded). If false, these automatic PiP requests
 *   will be ignored.
 *   <br>
 *   Defaults to <code>true</code>.
 * @exportDoc
 */
shaka.extern.UIMediaSession;

/**
 * @typedef {{
 *   enabled: boolean,
 *   preferInitialWindowPlacement: boolean,
 *   disallowReturnToOpener: boolean
 * }}
 *
 * @property {boolean} enabled
 *   If true, the Document Picture-in-Picture API is preferred.
 *   <br>
 *   Changing this property mid-playback may produce undesired behavior if
 *   you are already in PiP.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {boolean} preferInitialWindowPlacement
 *   If true, the PiP window will always appear at the position and size it
 *   initially opened at when closed and reopened.
 *   <br>
 *   If false, the PiP window's size and position will be remembered when closed
 *   and reopened (for example, as set by the user).
 *   <br>
 *   Defaults to <code>false</code>.
 * @property {boolean} disallowReturnToOpener
 *   When true, hints the browser not to display a UI control that allows the
 *   user to return to the originating tab when the PiP window is closed.
 *   <br>
 *   Defaults to <code>false</code>.
 * @exportDoc
 */
shaka.extern.UIDocumentPictureInPicture;

/**
 * @typedef {{
 *   fontFamily: (shaka.config.FontFamily|string),
 *   fontVariant: (string|undefined),
 *   label: (string|undefined)
 * }}
 *
 * @description
 *   A font style offered by the <code>captions-font-family</code> menu.
 *   Choosing it sets <code>textDisplayer.fontFamily</code> and
 *   <code>textDisplayer.fontVariant</code>.
 *
 * @property {(shaka.config.FontFamily|string)} fontFamily
 *   A CSS font family, or a preset of <code>shaka.config.FontFamily</code>.
 * @property {(string|undefined)} fontVariant
 *   A CSS font variant (e.g. <code>'small-caps'</code>).  Defaults to
 *   <code>''</code>, which doesn't change the font variant of the subtitles.
 * @property {(string|undefined)} label
 *   The label shown in the menu.  If not given, the presets are shown by
 *   their localized name, and other font families by their first font.
 * @exportDoc
 */
shaka.extern.UIFontStyle;

/**
 * A callback for customizing track labels in the UI.
 *
 * The callback receives the default label (or null if the language was
 * unrecognized), the track object, and a type string ('audio', 'text', or
 * 'video').  Return a string to override the label, or a falsy value to keep
 * the default.
 *
 * @typedef {function(?string,
 *     (shaka.extern.AudioTrack|shaka.extern.TextTrack|
 *      shaka.extern.VideoTrack),
 *     string): ?string}
 * @exportDoc
 */
shaka.extern.UITrackLabelCallback;

/**
 * A callback for customizing the filename used for screenshots
 * and in the save_video_frame button.
 *
 * The callback receives the local video element
 * and the image format (e.g. 'png').
 * Return a string with the filename including the file extension.
 *
 * @typedef {function(!HTMLVideoElement, string): string}
 * @exportDoc
 */
shaka.extern.UIScreenshotNameCallback;

/**
 * @description
 * The UI's configuration options.
 *
 * @typedef {{
 *   controlPanelElements: !Array<string>,
 *   topControlPanelElements: !Array<string>,
 *   bigButtons: !Array<string>,
 *   overflowMenuButtons: !Array<string>,
 *   contextMenuElements: !Array<string>,
 *   statisticsList: !Array<string>,
 *   adStatisticsList: !Array<string>,
 *   playbackRates: !Array<number>,
 *   playbackRateSliderMin: number,
 *   playbackRateSliderMax: number,
 *   playbackRateSliderStep: number,
 *   fastForwardRates: !Array<number>,
 *   rewindRates: !Array<number>,
 *   addSeekBar: boolean,
 *   enableSeekBarWheel: boolean,
 *   customContextMenu: boolean,
 *   castReceiverAppId: string,
 *   castAndroidReceiverCompatible: boolean,
 *   clearBufferOnQualityChange: boolean,
 *   showUnbufferedStart: boolean,
 *   seekBarColors: shaka.extern.UISeekBarColors,
 *   volumeBarColors: shaka.extern.UIVolumeBarColors,
 *   playbackRateBarColors: shaka.extern.UIPlaybackRateBarColors,
 *   qualityMarks: shaka.extern.UIQualityMarks,
 *   trackLabelFormat: shaka.ui.Overlay.TrackLabelFormat,
 *   textTrackLabelFormat: shaka.ui.Overlay.TrackLabelFormat,
 *   fadeDelay: number,
 *   closeMenusDelay: number,
 *   doubleClickForFullscreen: boolean,
 *   singleClickForPlayAndPause: boolean,
 *   enableKeyboardPlaybackControls: boolean,
 *   enableFullscreenOnRotation: boolean,
 *   forceLandscapeOnFullscreen: boolean,
 *   enableTooltips: boolean,
 *   keyboardSeekDistance: number,
 *   keyboardLargeSeekDistance: number,
 *   holdToSpeedUpRate: number,
 *   fullScreenElement: HTMLElement,
 *   showAudioChannelCountVariants: boolean,
 *   seekOnTaps: boolean,
 *   tapSeekDistance: number,
 *   seekButtonDistance: number,
 *   refreshTickInSeconds: number,
 *   displayInVrMode: boolean,
 *   defaultVrProjectionMode: string,
 *   defaultVrStereoLayout: string,
 *   vrStereoTextDisparity: number,
 *   preferVideoFullScreenInVisionOS: boolean,
 *   showAudioCodec: boolean,
 *   showVideoCodec: boolean,
 *   castSenderUrl: string,
 *   enableKeyboardPlaybackControlsInWindow: boolean,
 *   alwaysShowVolumeBar: boolean,
 *   shortcuts: shaka.extern.UIShortcuts,
 *   menuOpenUntilUserClosesIt: boolean,
 *   allowTogglePresentationTime: boolean,
 *   showRemainingTimeInPresentationTime: boolean,
 *   enableVrDeviceMotion: boolean,
 *   enableVrWheelZoom: boolean,
 *   enableVrPad: boolean,
 *   showUIAlways: boolean,
 *   showUIAlwaysOnAudioOnly: boolean,
 *   preferIntlDisplayNames: boolean,
 *   mediaSession: shaka.extern.UIMediaSession,
 *   captionsStyles: boolean,
 *   captionsFontScaleFactors: !Array<number>,
 *   captionsFontStyles: !Array<!shaka.extern.UIFontStyle>,
 *   captionsStyleElements: !Array<string>,
 *   captionsStyleDefaults: !Object<string, *>,
 *   documentPictureInPicture: shaka.extern.UIDocumentPictureInPicture,
 *   showUIOnPaused: boolean,
 *   customTrackLabel: shaka.extern.UITrackLabelCallback,
 *   showBufferingSpinner: boolean,
 *   showUpNext: boolean,
 *   saveScreenshotFormat: string,
 *   saveScreenshotQuality: number,
 *   saveScreenshotName: shaka.extern.UIScreenshotNameCallback,
 * }}
 *
 * @property {!Array<string>} controlPanelElements
 *   The ordered list of control panel elements of the UI.
 * @property {!Array<string>} topControlPanelElements
 *   The ordered list of top control panel elements of the UI.
 * @property {!Array<string>} bigButtons
 *   The ordered list of big buttons elements of the UI.
 * @property {!Array<string>} overflowMenuButtons
 *   The ordered list of the overflow menu buttons.
 * @property {!Array<string>} contextMenuElements
 *   The ordered list of buttons in the context menu.
 * @property {!Array<string>} statisticsList
 *   The ordered list of statistics present in the statistics container.
 * @property {!Array<string>} adStatisticsList
 *   The ordered list of ad statistics present in the ad statistics container.
 * @property {!Array<number>} playbackRates
 *   The ordered list of rates for playback selection.
 *   <br>
 *   Defaults to <code>[1, 1.25, 1.5, 2, 3]</code>.
 * @property {number} playbackRateSliderMin
 *   The minimum playback rate available in the playback-rate slider.
 *   This only affects the continuous slider range and does not add a preset
 *   button to the playback-rate menu.
 *   <br>
 *   Defaults to <code>0.5</code>.
 * @property {number} playbackRateSliderMax
 *   The maximum playback rate available in the playback-rate slider.
 *   This only affects the continuous slider range and does not add a preset
 *   button to the playback-rate menu.
 *   <br>
 *   Defaults to <code>3</code>.
 * @property {number} playbackRateSliderStep
 *   Step size used for playback rate slider interaction and the +/- buttons
 *   <br>
 *   Defaults to <code>0.05</code>.
 * @property {!Array<number>} fastForwardRates
 *   The ordered list of rates for fast forward selection.
 *   <br>
 *   Defaults to <code>[2, 4, 8, 1]</code>.
 * @property {!Array<number>} rewindRates
 *   The ordered list of rates for rewind selection.
 *   <br>
 *   Defaults to <code>[-1, -2, -4, -8]</code>.
 * @property {boolean} addSeekBar
 *   Whether or not a seek bar should be part of the UI.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {boolean} enableSeekBarWheel
 *   Enables seeking with the mouse wheel over the seek bar.
 *   <br>
 *   Defaults to <code>false</code>.
 * @property {boolean} customContextMenu
 *   Whether or not a custom context menu replaces the default.
 *   <br>
 *   Defaults to <code>true</code> except on mobile, cast and smart TV whose
 *   default value is <code>false</code>.
 * @property {string} castReceiverAppId
 *   Receiver app id to use for the Chromecast support.
 *   <br>
 *   Defaults to <code>''</code>.
 * @property {boolean} castAndroidReceiverCompatible
 *   Indicates if the app is compatible with an Android Cast Receiver.
 *   <br>
 *   Defaults to <code>false</code>.
 * @property {boolean} clearBufferOnQualityChange
 *   Only applicable if the resolution selection is part of the UI.
 *   Whether buffer should be cleared when changing resolution
 *   via UI. Clearing buffer would result in immediate change of quality,
 *   but playback may flicker/stall for a sec as the content in new
 *   resolution is being buffered. Not clearing the buffer will mean
 *   we play the content in the previously selected resolution that we
 *   already have buffered before switching to the new resolution.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {boolean} showUnbufferedStart
 *   If true, color any unbuffered region at the start of the seek bar as
 *   unbuffered (using the "base" color).  If false, color any unbuffered region
 *   at the start of the seek bar as played (using the "played" color).
 *   <br>
 *   A value of false matches the default behavior of Chrome's native controls
 *   and Shaka Player v3.0+.
 *   <br>
 *   A value of true matches the default behavior of Shaka Player v2.5.
 *   <br>
 *   Defaults to <code>false</code>.
 * @property {shaka.extern.UISeekBarColors} seekBarColors
 *   The CSS colors applied to the seek bar.  This allows you to override the
 *   colors used in the linear gradient constructed in JavaScript, since you
 *   cannot easily do this in pure CSS.
 * @property {shaka.extern.UIVolumeBarColors} volumeBarColors
 *   The CSS colors applied to the volume bar.  This allows you to override the
 *   colors used in the linear gradient constructed in JavaScript, since you
 *   cannot do this in pure CSS.
 * @property {shaka.extern.UIPlaybackRateBarColors} playbackRateBarColors
 *   The CSS colors applied to the playback rate bar.  This allows you to
 *   override the colors used in the linear gradient constructed in JavaScript,
 *   since you cannot do this in pure CSS.
 * @property {shaka.extern.UIQualityMarks} qualityMarks
 *   The name of the quality marks.
 * @property {shaka.ui.Overlay.TrackLabelFormat} trackLabelFormat
 *   An enum that determines what is shown in the labels for audio variant
 *   selection.
 *   LANGUAGE means that only the language of the item is shown.
 *   ROLE means that only the role of the item is shown.
 *   LANGUAGE_ROLE means both language and role are shown, or just language if
 *   there is no role.
 *   LABEL means the non-standard DASH "label" attribute or the standard DASH
 *   "Label" element or the HLS "NAME" attribute are shown.
 *   LABEL_OR_LANGUAGE means that LABEL is preferred; if it does not exist,
 *   LANGUAGE is used.
 *   LANGUAGE_OR_LABEL means that LANGUAGE is preferred; if it does not exist
 *   or is "und" (undefined), LABEL is used instead.
 *   <br>
 *   Defaults to <code>LANGUAGE</code>.
 * @property {shaka.ui.Overlay.TrackLabelFormat} textTrackLabelFormat
 *   An enum that determines what is shown in the labels for text track
 *   selection.
 *   LANGUAGE means that only the language of the item is shown.
 *   ROLE means that only the role of the item is shown.
 *   LANGUAGE_ROLE means both language and role are shown, or just language if
 *   there is no role.
 *   LABEL means the non-standard DASH "label" attribute or the standard DASH
 *   "Label" element or the HLS "NAME" attribute are shown.
 *   LABEL_OR_LANGUAGE means that LABEL is preferred; if it does not exist,
 *   LANGUAGE is used.
 *   LANGUAGE_OR_LABEL means that LANGUAGE is preferred; if it does not exist
 *   or is "und" (undefined), LABEL is used instead.
 *   <br>
 *   Defaults to <code>LANGUAGE</code>.
 * @property {number} fadeDelay
 *   The delay (in seconds) before fading out the controls once the user stops
 *   interacting with them.  We recommend setting this to 3 on your cast
 *   receiver UI.
 *   <br>
 *   Defaults to <code>0</code> except on cast whose default value is
 *   <code>3</code>.
 * @property {number} closeMenusDelay
 *   The delay (in seconds) before close the opened menus when the UI is hidden.
 *   <br>
 *   Defaults to <code>2</code>.
 * @property {boolean} doubleClickForFullscreen
 *   Whether or not double-clicking on the UI should cause it to enter
 *   fullscreen.
 *   <br>
 *   Defaults to <code>true</code> except on cast and smart TV whose
 *   default value is <code>false</code>.
 * @property {boolean} singleClickForPlayAndPause
 *   Whether or not clicking on the video should cause it to play or pause.
 *   It does not work in VR mode.
 *   <br>
 *   Defaults to <code>true</code> except on mobile, cast and smart TV whose
 *   default value is <code>false</code>.
 * @property {boolean} enableKeyboardPlaybackControls
 *   Whether or not playback controls via keyboard is enabled, such as seek
 *   forward, seek backward, jump to the beginning/end of the video.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {boolean} enableFullscreenOnRotation
 *   Whether or not to enter/exit fullscreen mode when the screen is rotated.
 *   <br>
 *   Defaults to <code>false</code> except on Android where the default value
 *   is <code>true</code>
 * @property {boolean} forceLandscapeOnFullscreen
 *   Whether or not the device should rotate to landscape mode when the video
 *   enters fullscreen.  Note that this behavior is based on an experimental
 *   browser API, and may not work on all platforms.
 *   <br>
 *   Defaults to <code>false</code> except on mobile where the default value
 *   is <code>true</code>
 * @property {boolean} enableTooltips
 *   Whether or not buttons in the control panels and big buttons display
 *   tooltips that contain information about their function.
 *   <br>
 *   Defaults to <code>true</code> except on mobile, cast and smart TV whose
 *   default value is <code>false</code>.
 * @property {number} keyboardSeekDistance
 *   The time interval, in seconds, to seek when the user presses the left or
 *   right keyboard keys when the video is selected. If less than or equal to 0,
 *   no seeking will occur.
 *   <br>
 *   Defaults to <code>5</code>.
 * @property {number} keyboardLargeSeekDistance
 *   The time interval, in seconds, to seek when the user presses the page up or
 *   page down keyboard keys when the video is selected. If less than or equal
 *   to 0, no seeking will occur.
 *   <br>
 *   Defaults to <code>60</code>.
 * @property {number} holdToSpeedUpRate
 *   The playback rate to use while the user holds down the space key, or the
 *   main mouse button or a finger on the video.  A short press still plays or
 *   pauses the presentation; for the space key, when the presentation is
 *   playing, the pause happens when the key is released.  A hold on a paused
 *   presentation plays it at this rate.  The previous rate is restored on
 *   release and, if the presentation was paused when the hold started, it is
 *   paused again.  If less than or equal to 0, holding does nothing special
 *   and the space key plays or pauses as soon as it is pressed.
 *   <br>
 *   Defaults to <code>2</code>.
 * @property {HTMLElement} fullScreenElement
 *   DOM element on which fullscreen will be done.
 *   <br>
 *   Defaults to <code>Shaka Player Container</code>.
 * @property {boolean} showAudioChannelCountVariants
 *   Indicates whether the combination of language and channel count should be
 *   displayed or if, on the contrary, only the language should be displayed
 *   regardless of the channel count.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {boolean} seekOnTaps
 *   Indicates whether or not a fast-forward and rewind tap button that seeks
 *   video some seconds.
 *   <br>
 *   Defaults to <code>false</code> except on mobile where the default value
 *   is <code>true</code>
 * @property {number} tapSeekDistance
 *   The time interval, in seconds, to seek when the user presses the left or
 *   right part of the video. If less than or equal to 0,
 *   no seeking will occur.
 *   <br>
 *   Defaults to <code>10</code>.
 * @property {number} seekButtonDistance
 *   The time interval, in seconds, to seek when the user presses the
 *   <code>seek_backward</code> or <code>seek_forward</code> buttons or
 *   shortcuts. If less than or equal to 0, the buttons are hidden and the
 *   shortcuts do nothing.
 *   <br>
 *   Defaults to <code>10</code>.
 * @property {number} refreshTickInSeconds
 *   The time interval, in seconds, to update the seek bar.
 *   <br>
 *   Defaults to <code>0.125</code>.
 * @property {boolean} displayInVrMode
 *   If true, the content will be treated as VR.
 *   If false, it will only be treated as VR if we automatically detect it as
 *   such. (See the Enabling VR section in docs/tutorials/ui.md)
 *   <br>
 *   Defaults to <code>false</code>.
 * @property {string} defaultVrProjectionMode
 *   Indicate the default VR projection mode.
 *   Possible values: <code>'equirectangular'</code>,
 *   <code>'halfequirectangular'</code>, <code>'fisheye'</code> or
 *   <code>'cubemap'</code>.
 *   <br>
 *   Defaults to <code>'equirectangular'</code>.
 * @property {string} defaultVrStereoLayout
 *   Indicate how the views of each eye are stored in the frames of VR content
 *   that does not signal it.
 *   Possible values: <code>'mono'</code>, <code>'top-bottom'</code> (the left
 *   eye on top) or <code>'left-right'</code> (the left eye on the left).
 *   In the stereoscopic mode each eye displays its own view.  Otherwise, the
 *   left eye view is displayed.
 *   The layout signaled in the content, in a <code>st3d</code> or
 *   <code>stri</code> box or in the HLS <code>REQ-VIDEO-LAYOUT</code>
 *   attribute, takes precedence.  MV-HEVC content, such as Apple Immersive
 *   Video, is displayed as mono, since the browser decodes a single view.
 *   <br>
 *   Defaults to <code>'mono'</code>.
 * @property {number} vrStereoTextDisparity
 *   How far in front of the video the text appears in the stereoscopic mode
 *   of VR content, where the text is displayed for each eye.  It is the
 *   horizontal disparity between the text of both eyes, relative to the width
 *   of the view of one eye, from 0 to 1.  Half of it shifts the text of each
 *   eye towards the other eye.  With <code>0</code>, the text is at the same
 *   depth as the screen plane.
 *   <br>
 *   Defaults to <code>0.01</code>.
 * @property {boolean} preferVideoFullScreenInVisionOS
 *   If true, we will use the fullscreen API of the video element itself if it
 *   is available in Vision OS. This is useful to be able to access 3D
 *   experiences that are only allowed with the fullscreen of the video element
 *   itself.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {boolean} showAudioCodec
 *   Show the audio codec if the language has more than one audio codec.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {boolean} showVideoCodec
 *   Show the video codec if the resolution has more than one video codec.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {string} castSenderUrl
 *   URL to load the cast sender if your platform supports it. This URL does not
 *   apply to Smart TVs.
 *   Note: This URL is only used if the cast sender is not previously loaded.
 *   <br>
 *   Defaults to
 *   <code>'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js'</code>.
 * @property {boolean} enableKeyboardPlaybackControlsInWindow
 *   Enable event listening on the window instead of video container for
 *   keyboard controls.
 *   Note: only taken into account when
 *   <code>enableKeyboardPlaybackControls</code> is true.
 *   <br>
 *   Defaults to <code>false</code>.
 * @property {boolean} alwaysShowVolumeBar
 *   Always show the volume bar, even when the volume and mute bars are next to
 *   each other.
 *   <br>
 *   Defaults to <code>false</code>.
 * @property {shaka.extern.UIShortcuts} shortcuts
 *   The UI shortcuts.
 * @property {boolean} allowTogglePresentationTime
 *   Allow change between show progress or remaining time on presentation time,
 *   when playing a VOD.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {boolean} showRemainingTimeInPresentationTime
 *   Show remaining time of presentation time by default, when playing a VOD.
 *   <br>
 *   Defaults to <code>false</code>.
 * @property {boolean} enableVrDeviceMotion
 *   Enables or disables the device motion for VR videos.
 *   <br>
 *   Defaults to <code>true</code> except on Vision OS where the default value
 *   is <code>false</code>
 * @property {boolean} enableVrWheelZoom
 *   Enables zooming the field of view of VR videos with the mouse wheel.
 *   When disabled, the wheel scrolls the page normally, which is usually a
 *   better experience for players embedded in a page. The field of view can
 *   still be changed with a pinch gesture or through the API.
 *   <br>
 *   Defaults to <code>false</code>.
 * @property {boolean} enableVrPad
 *   Shows a pad with arrows below the top controls while VR content is
 *   playing.  Holding an arrow turns the view, and the button in the middle
 *   resets it.  While it is enabled, the <code>recenter_vr</code> button
 *   is not shown in the overflow and context menus.
 *   <br>
 *   Defaults to <code>true</code>, except on mobile devices, smart TVs and
 *   Chromecast, where it defaults to <code>false</code>.
 * @property {boolean} showUIAlways
 *   If true, always keep the UI visible for all content.
 *   <br>
 *   Defaults to <code>false</code>.
 * @property {boolean} showUIAlwaysOnAudioOnly
 *   If true, keep the UI always visible if the content is audio only.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {boolean} preferIntlDisplayNames
 *   Prefer <code>Intl.DisplayNames</code> to display language names if the API
 *   is available.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {shaka.extern.UIMediaSession} mediaSession
 *   Media Session config.
 * @property {boolean} captionsStyles
 *   If true, displays buttons to change caption styles.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {!Array<number>} captionsFontScaleFactors
 *   The ordered list of font scale factor selection.
 *   <br>
 *   Defaults to <code>[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]</code>.
 * @property {!Array<!shaka.extern.UIFontStyle>} captionsFontStyles
 *   The ordered list of font styles in the <code>captions-font-family</code>
 *   menu.  Applications can remove presets, or add their own font families
 *   (for example, a web font loaded with <code>player.addFont()</code>).
 *   <br>
 *   Defaults to "Default" followed by the font styles of the subtitles of
 *   YouTube, which are the presets of <code>shaka.config.FontFamily</code>
 *   (<code>SMALL_CAPITALS</code> with the <code>'small-caps'</code> font
 *   variant).
 * @property {!Array<string>} captionsStyleElements
 *   The ordered list of elements in the subtitle style menu.
 *   <br>
 *   Defaults to <code>['captions-font-family', 'captions-font-color',
 *   'captions-size', 'captions-background-color',
 *   'captions-background-opacity', 'captions-window-color',
 *   'captions-window-opacity', 'captions-character-edge-style',
 *   'captions-font-opacity', 'captions-position',
 *   'captions-style-reset']</code>.
 * @property {!Object<string, *>} captionsStyleDefaults
 *   The subtitle style restored by the <code>captions-style-reset</code>
 *   button, as settings of {@link shaka.extern.TextDisplayerConfiguration}.
 *   Only the style settings are used: <code>fontScaleFactor</code>,
 *   <code>positionArea</code>, <code>fontFamily</code>,
 *   <code>fontVariant</code>, <code>fontColor</code>,
 *   <code>fontOpacity</code>, <code>backgroundColor</code>,
 *   <code>backgroundOpacity</code>, <code>windowColor</code>,
 *   <code>windowOpacity</code> and <code>characterEdgeStyle</code>.  Other
 *   settings are ignored.  A style setting that is not given is restored to
 *   the default value of the player.
 *   <br>
 *   The UI does not apply this style when it starts, so the application
 *   should also give it to the player, for example with
 *   <code>player.configure({textDisplayer:
 *   ui.getConfiguration().captionsStyleDefaults})</code>.
 *   <br>
 *   Defaults to <code>{}</code>.
 * @property {shaka.extern.UIDocumentPictureInPicture} documentPictureInPicture
 *   Document Picture-in-Picture configuration.
 *   <br>
 *   Enables using the Document Picture-in-Picture API, with options to control
 *   initial window placement and whether the PiP window can return focus to
 *   the originating tab.
 * @property {boolean} showUIOnPaused
 *   Whether to show the UI whenever the video is paused.
 *   <br>
 *   Defaults to <code>true</code>.
 * @property {shaka.extern.UITrackLabelCallback} customTrackLabel
 *   A callback for customizing track labels in the UI.  The callback receives
 *   the default label (or <code>null</code> if the language was unrecognized),
 *   the track object, and a type string (<code>'audio'</code>,
 *   <code>'text'</code>, or <code>'video'</code>).  Return a string to override
 *   the label, or a falsy value to keep the default.
 *   <br>
 *   Defaults to a no-op that returns <code>''</code>.
 * @property {boolean} showBufferingSpinner
 *   Whether or not to display a buffering spinner while the media is loading
 *   or temporarily stalled due to insufficient data. When enabled, a visual
 *   indicator is shown to inform the user that playback is waiting for more
 *   content to be buffered.
 *   <br>
 *   Defaults to <code>true</code> except on mobile and smart TV whose
 *   default value is <code>false</code>.
 * @property {boolean} showUpNext
 *   Whether or not to show the next item of the queue, with a countdown and
 *   buttons to cancel it or to play it right away, while the queue waits
 *   <code>queue.autoPlayNextDelay</code> seconds to play it.  While it is
 *   enabled and that player configuration is unset (<code>NaN</code>, its
 *   default), the UI modifies the player configuration to set it to 10.  A
 *   delay set explicitly in the player configuration always takes
 *   precedence: set it to change the length of the countdown, or to
 *   <code>0</code> to play the next item without a countdown.
 *   <br>
 *   Defaults to <code>true</code> except on Chromecast, whose default value
 *   is <code>false</code>.
 * @property {string} saveScreenshotFormat
 *   The image format to use when taking screenshots with the
 *   <code>'take_screenshot'</code> keyboard shortcut and the
 *   <code>'save_video_frame'</code> button.
 *   Known possible values are <code>'png'</code>, <code>'jpg'</code>
 *   and <code>'webp'</code>, the supported image formats vary between browsers.
 *   Copying the video frame to the clipboard always uses PNG.
 *   <br>
 *   Defaults to <code>'png'</code>.
 * @property {number} saveScreenshotQuality
 *   The image quality to use when taking screenshots with the
 *   <code>'take_screenshot'</code> keyboard shortcut and the
 *   <code>'save_video_frame'</code> button.
 *   The value should be between <code>0</code> and <code>1</code>.
 *   It is ignored by formats that do not support a quality setting, such as
 *   <code>'png'</code>.
 *   <br>
 *   Defaults to <code>1</code>.
 * @property {shaka.extern.UIScreenshotNameCallback} saveScreenshotName
 *   A callback to customize the filename to use when taking screenshots with
 *   the <code>'take_screenshot'</code> keyboard shortcut and the
 *   <code>'save_video_frame'</code> button.
 *   The callback receives the local video element and the image format.
 *   <br>
 *   The default callback returns
 *   <code>'videoframe_{timestamp}.{format}'</code>.
 * @exportDoc
 */
shaka.extern.UIConfiguration;


/**
 * Interface for UI elements.  UI elements should inherit from the concrete base
 * class shaka.ui.Element.  The members defined in this extern's constructor are
 * all available from the base class, and are defined here to keep the compiler
 * from renaming them.
 *
 * @extends {shaka.util.IReleasable}
 * @interface
 * @exportDoc
 */
shaka.extern.IUIElement = class {
  /**
   * @param {!HTMLElement} parent
   * @param {!shaka.ui.Controls} controls
   */
  constructor(parent, controls) {
    /**
     * @protected {HTMLElement}
     * @exportDoc
     */
    this.parent;

    /**
     * @protected {shaka.ui.Controls}
     * @exportDoc
     */
    this.controls;

    /**
     * @protected {shaka.util.EventManager}
     * @exportDoc
     */
    this.eventManager;

    /**
     * @protected {shaka.ui.Localization}
     * @exportDoc
     */
    this.localization;

    /**
     * @protected {shaka.Player}
     * @exportDoc
     */
    this.player;

    /**
     * @protected {HTMLMediaElement}
     * @exportDoc
     */
    this.video;

    /**
     * @protected {shaka.extern.IAdManager}
     * @exportDoc
     */
    this.adManager;

    /**
     * @protected {?shaka.extern.IAd}
     * @exportDoc
     */
    this.ad;

    /**
     * @protected {boolean}
     * @exportInterface
     */
    this.isSubMenu;

    /**
     * @protected {boolean}
     * @exportInterface
     */
    this.isSubMenuOpened;

    /**
     * @protected {boolean}
     * @exportInterface
     */
    this.isInMenuGroup;
  }

  /**
   * @override
   */
  release() {}

  /**
   * Called when the locale changes. Override to update UI strings.
   * @protected
   */
  updateLocalizedStrings() {}

  /**
   * Called when a submenu opens or closes. Override to show/hide this element.
   * @protected
   */
  checkAvailability() {}
};


/**
 * A factory for creating a UI element.
 *
 * @interface
 * @exportDoc
 */
shaka.extern.IUIElement.Factory = class {
  /**
   * @param {!HTMLElement} rootElement
   * @param {!shaka.ui.Controls} controls
   * @return {!shaka.extern.IUIElement}
   */
  create(rootElement, controls) {}
};


/**
 * Interface for UI range elements.  UI range elements should inherit from the
 * concrete base class shaka.ui.RangeElement.  The members defined in this
 * extern's constructor are all available from the base class, and are defined
 * here to keep the compiler from renaming them.
 *
 * @extends {shaka.extern.IUIElement}
 * @interface
 * @exportDoc
 */
shaka.extern.IUIRangeElement = class {
  /**
   * @param {!HTMLElement} parent
   * @param {!shaka.ui.Controls} controls
   * @param {!Array<string>} containerClassNames
   * @param {!Array<string>} barClassNames
   * @param {boolean=} enableWheel
   */
  constructor(parent, controls, containerClassNames, barClassNames,
      enableWheel) {
    /**
     * @protected {!HTMLElement}
     * @exportDoc
     */
    this.container;

    /**
     * @protected {!HTMLInputElement}
     * @exportDoc
     */
    this.bar;
  }

  /**
   * @param {number} min
   * @param {number} max
   */
  setRange(min, max) {}

  /**
   * @param {number|string} step
   */
  setStep(step) {}

  /**
   * @return {number}
   */
  getMin() {}

  /**
   * @return {number}
   */
  getMax() {}

  /**
   * @param {string} background
   */
  setBackground(background) {}

  /**
   * Called when user interaction begins.
   * To be overridden by subclasses.
   */
  onChangeStart() {}

  /**
   * Called when a new value is set by user interaction.
   * To be overridden by subclasses.
   */
  onChange() {}

  /**
   * Called when user interaction ends.
   * To be overridden by subclasses.
   */
  onChangeEnd() {}

  /** @return {number} */
  getValue() {}

  /** @param {number} value */
  setValue(value) {}

  /** @param {number} value */
  changeTo(value) {}

  /**
   * Ends an in-progress pointer interaction (mouse, touch or pen), if there
   * is one, so that other controls can take over from a drag that is still in
   * progress.  A keyboard-based change started by changeTo() is ended too.
   */
  endMouseInteraction() {}
};

/**
 * Interface for UI settings menus.  UI settings menus should inherit from the
 * concrete base class shaka.ui.SettingsMenu.  The members defined in this
 * extern's constructor are all available from the base class, and are defined
 * here to keep the compiler from renaming them.
 *
 * @extends {shaka.extern.IUIElement}
 * @interface
 * @exportDoc
 */
shaka.extern.IUISettingsMenu = class {
  /**
   * @param {!HTMLElement} parent
   * @param {!shaka.ui.Controls} controls
   * @param {string} iconText
   */
  constructor(parent, controls, iconText) {
    /**
     * @protected {!HTMLButtonElement}
     * @exportDoc
     */
    this.button;

    /**
     * @protected {!shaka.ui.Icon}
     * @exportDoc
     */
    this.icon;

    /**
     * @protected {!HTMLElement}
     * @exportDoc
     */
    this.nameSpan;

    /**
     * @protected {!HTMLElement}
     * @exportDoc
     */
    this.currentSelection;

    /**
     * @protected {!HTMLElement}
     * @exportDoc
     */
    this.menu;

    /**
     * @protected {!HTMLButtonElement}
     * @exportDoc
     */
    this.backButton;

    /**
     * @protected {!HTMLElement}
     * @exportDoc
     */
    this.backSpan;
  }
};

/**
 * Interface for UI menu groups: a menu button that opens a submenu holding
 * other UI elements, which may be menu groups too.  UI menu groups should
 * inherit from the abstract base class shaka.ui.MenuGroup.  The methods
 * defined here are defined to keep the compiler from renaming them.
 *
 * @extends {shaka.extern.IUISettingsMenu}
 * @interface
 * @exportDoc
 */
shaka.extern.IUIMenuGroup = class {
  /**
   * Returns the localized name of the group, shown on its button and as the
   * title of its submenu.
   *
   * @return {string}
   */
  getName() {}

  /**
   * Returns the names of the elements inside the group, as registered with
   * shaka.ui.OverflowMenu.registerElement.
   *
   * @return {!Array<string>}
   */
  getChildElementNames() {}

  /**
   * Returns the name of the element, among getChildElementNames(), whose
   * current selection is shown on the group button, or null to show none.
   *
   * @return {?string}
   */
  getSummaryElementName() {}
};

/**
 * Interface for SeekBars. SeekBars should inherit from the concrete base
 * class shaka.ui.Element. If you do not need to totally rebuild the
 * SeekBar, you should consider using shaka.ui.RangeElement or
 * shaka.ui.SeekBar as your base class.
 *
 * @extends {shaka.extern.IUIRangeElement}
 * @interface
 * @exportDoc
 */
shaka.extern.IUISeekBar = class {
  /** @return {number} */
  getValue() {}

  /** @param {number} value */
  setValue(value) {}

  /**
   * Called by Controls on a timer to update the state of the seek bar.
   * Also called internally when the user interacts with the input element.
   */
  update() {}

  /** @return {boolean} */
  isShowing() {}
};

/**
 * A factory for creating a SeekBar element.
 *
 * @interface
 * @exportDoc
 */
shaka.extern.IUISeekBar.Factory = class {
  /**
   * @param {!HTMLElement} rootElement
   * @param {!shaka.ui.Controls} controls
   * @return {!shaka.extern.IUISeekBar}
   */
  create(rootElement, controls) {}
};

/**
 * @typedef {{
 *   path: ?(string | Array<string>),
 *   viewBox: ?string,
 *   url: ?string,
 *   size: ?number,
 * }}
 *
 * @property {?(string | Array<string>)} path
 *   A single SVG path string or an array of multiple path strings.
 *   Used to define the shape(s) of the SVG icon.
 * @property {?string} viewBox
 *   The `viewBox` attribute for the SVG element.
 *   Defaults to `'0 -960 960 960'` if not specified.
 * @property {?string} url
 *   The URL of an external SVG icon.
 *   If this is defined, `viewBox` and `path` will be ignored.
 * @property {?number} size
 *   Custom size for the icon in pixels.
 *   If not provided, the size will be controlled via CSS.
 * @exportDoc
 */
shaka.extern.UIIcon;
