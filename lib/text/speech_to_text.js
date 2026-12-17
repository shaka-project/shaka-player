/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

goog.provide('shaka.text.SpeechToText');

goog.require('goog.asserts');
goog.require('shaka.log');
goog.require('shaka.text.Cue');
goog.require('shaka.text.CueRegion');
goog.require('shaka.util.ArrayUtils');
goog.require('shaka.util.Dom');
goog.require('shaka.util.EventManager');
goog.require('shaka.util.FakeEvent');
goog.require('shaka.util.IReleasable');
goog.require('shaka.util.LanguageUtils');
goog.require('shaka.util.ManifestParserUtils');
goog.require('shaka.util.Lazy');
goog.require('shaka.util.Timer');
goog.requireType('shaka.Player');


/**
 * @implements {shaka.util.IReleasable}
 */
shaka.text.SpeechToText = class {
  /**
   * @param {shaka.Player} player
   */
  constructor(player) {
    /** @private {?shaka.Player} */
    this.player_ = player;

    /** @private {?shaka.extern.SpeechToTextConfiguration} */
    this.config_ = null;

    /** @private {!shaka.util.EventManager} */
    this.eventManager_ = new shaka.util.EventManager();

    /** @private {shaka.extern.TextDisplayer} */
    this.displayer_ = null;

    /** @private {?shaka.text.Cue} */
    this.cue_ = null;

    /** @private {number} */
    this.recognitionVersion_ = 0;

    /**
     * The stream captured from the media element for recognition.
     * @private {?MediaStream}
     */
    this.capturedStream_ = null;

    /** @private {!shaka.text.SpeechTranslatorController} */
    this.translatorController_ =
        new shaka.text.SpeechTranslatorController();

    /** @private {shaka.util.Timer} */
    this.recognitionTimer_ = new shaka.util.Timer(() => {
      this.initRecognition_();
    });

    /** @private {number} */
    this.nextTextTrackId_ = 1e15;

    /** @private {shaka.extern.TextTrack} */
    this.basicTextTrack_ = this.createTextTrack_();

    /** @private {!Array<shaka.extern.TextTrack>} */
    this.textTracks_ = [
      this.basicTextTrack_,
    ];

    /** @private {?number} */
    this.activeTrackId_ = null;

    /** @private {?string} */
    this.lastSourceLanguage_ = null;

    /** @private {?string} */
    this.lastTargetLanguage_ = null;

    /** @private {!shaka.text.SpeechRecognitionController} */
    this.recognitionController_ =
        new shaka.text.SpeechRecognitionController(
            this.translatorController_,
            this.recognitionTimer_,
            (text) => {
              if (!this.isEnabled()) {
                return;
              }
              const start = this.cue_?.startTime ??
                  this.player_.getMediaElement().currentTime;
              this.clearCue_();
              if (text) {
                // Interim results revise the same cue until recognition
                // clears it. A finite end allows remove(start, Infinity).
                this.cue_ = new shaka.text.Cue(start, Number.MAX_VALUE, text);
                this.cue_.region = shaka.text.SpeechToText.region_.value();
                this.displayer_.append([this.cue_]);
              }
            },
            () => this.clearCue_());
  }

  /**
   * @param {shaka.extern.SpeechToTextConfiguration} config
   */
  configure(config) {
    this.config_ = config;
    this.checkTextTrackChanges_();
  }

  /** @param {!shaka.extern.TextDisplayer} displayer */
  setTextDisplayer(displayer) {
    if (displayer != this.displayer_ && this.cue_) {
      displayer.append([this.cue_]);
    }
    this.displayer_ = displayer;
  }

  /**
   * @override
   */
  release() {
    this.disable();
    this.player_ = null;
    this.displayer_ = null;
    this.eventManager_.release();
  }

  /**
   * Enable speech to text.
   *
   * @param {!shaka.extern.TextTrack} track
   */
  enable(track) {
    if (track.id == this.activeTrackId_) {
      return;
    }

    const mediaElement = this.player_.getMediaElement();
    if (!this.isEnabled()) {
      const restart = () => {
        if (mediaElement.paused) {
          this.stopRecognition_();
        } else {
          this.initRecognition_();
        }
      };
      this.eventManager_.listen(this.player_, 'audiotrackschanged', restart);
      this.eventManager_.listen(mediaElement, 'seeking', restart);
      this.eventManager_.listen(mediaElement, 'pause', () => {
        this.stopRecognition_(/* clearRendered= */ false);
      });
      this.eventManager_.listen(mediaElement, 'play', () => {
        this.initRecognition_();
      });
      // Web Audio plays the audio of the element, so a context created before
      // any user interaction would keep it silent. Turning the sound on is one.
      this.eventManager_.listen(mediaElement, 'volumechange', () => {
        shaka.text.SpeechToText.audioObjectMap_.get(
            /** @type {!HTMLMediaElement} */ (mediaElement))
            ?.audioContext.resume();
      });
    }

    this.activeTrackId_ = track.id;
    if (mediaElement.paused) {
      this.clearCue_();
    } else {
      this.initRecognition_();
    }
  }


  /**
   * Disable speech to text.
   */
  disable() {
    if (!this.isEnabled()) {
      return;
    }
    this.activeTrackId_ = null;
    this.eventManager_.removeAll();
    this.stopRecognition_();
    this.translatorController_.release();
  }

  /**
   * @return {boolean}
   */
  isEnabled() {
    return this.activeTrackId_ != null;
  }

  /**
   * @return {!Array<shaka.extern.TextTrack>}
   */
  getTextTracks() {
    for (const textTrack of this.textTracks_) {
      textTrack.active = textTrack.id == this.activeTrackId_;
    }
    return this.textTracks_;
  }

  /**
   * @private
   */
  async initRecognition_() {
    goog.asserts.assert(this.config_, 'Config must not be null!');

    this.clearCue_();

    if (this.player_.isPlayingVideoOnly()) {
      return;
    }

    // The element can capture src= audio even without a native audioTracks
    // list.
    const activeAudioTrack =
        this.player_.getAudioTracks().find((t) => t.active);
    let sourceLanguage = 'en';
    if (activeAudioTrack && activeAudioTrack.language &&
        activeAudioTrack.language != 'und') {
      sourceLanguage = activeAudioTrack.language;
    }

    const activeTextTrack =
        this.textTracks_.find((t) => t.id == this.activeTrackId_);
    let targetLanguage = '';
    if (activeTextTrack && activeTextTrack.language &&
        activeTextTrack.language != 'und') {
      targetLanguage = activeTextTrack.language;
    }

    if (this.recognitionController_.isActive() &&
        this.lastSourceLanguage_ === sourceLanguage &&
        this.lastTargetLanguage_ !== targetLanguage) {
      this.lastTargetLanguage_ = targetLanguage;
      await this.translatorController_.setup(sourceLanguage, targetLanguage);
      return;
    }

    this.stopRecognition_();
    const version = this.recognitionVersion_;

    try {
      await this.translatorController_.setup(sourceLanguage, targetLanguage);
    } catch (err) {
      if (err.name == 'NotSupportedError') {
        return;
      }
    }

    if (version != this.recognitionVersion_) {
      return;
    }
    const mediaStreamTrack = this.getAudioTrackFromMediaElement_();
    if (!mediaStreamTrack) {
      return;
    }
    await this.recognitionController_.start(
        mediaStreamTrack,
        sourceLanguage,
        this.config_.processLocally);

    this.lastSourceLanguage_ = sourceLanguage;
    this.lastTargetLanguage_ = targetLanguage;
  }

  /**
   * @param {boolean=} clearRendered
   * @private
   */
  stopRecognition_(clearRendered = true) {
    this.recognitionVersion_++;
    this.recognitionController_.stop(clearRendered);
    if (this.capturedStream_) {
      for (const track of this.capturedStream_.getTracks()) {
        track.stop();
      }
      this.capturedStream_ = null;
    }
  }

  /**
   * Captures the audio of the media element. A captured stream copies the
   * audio, so it works even with the element muted and doesn't change what
   * the user hears. Browsers don't capture protected (EME) media, so that
   * falls back to Web Audio, which plays the audio of the element through an
   * AudioContext from then on: closing it would silence the element.
   *
   * @return {?MediaStreamTrack}
   * @private
   */
  getAudioTrackFromMediaElement_() {
    const mediaElement = this.player_.getMediaElement();
    if (!mediaElement) {
      return null;
    }
    // This works even after Web Audio, while its context plays the element.
    if (mediaElement.captureStream) {
      try {
        const stream = mediaElement.captureStream();
        this.capturedStream_ = stream;
        // Recognition only needs one audio track: don't capture the rest.
        const audioTrack = stream.getAudioTracks()[0];
        for (const track of stream.getTracks()) {
          if (track != audioTrack) {
            track.stop();
          }
        }
        if (!audioTrack) {
          // The element has no audio yet: start once it has.
          const version = this.recognitionVersion_;
          this.eventManager_.listenOnce(stream, 'addtrack', () => {
            if (version == this.recognitionVersion_) {
              this.initRecognition_();
            }
          });
        }
        return audioTrack || null;
      } catch (e) {
        if (e.name == 'SecurityError') {
          // Media from another origin without CORS. Web Audio would capture
          // silence from it, and silence the element too.
          shaka.log.warning('Speech to text can\'t capture cross-origin ' +
              'media without CORS');
          return null;
        }
        // NotSupportedError: protected media. Use Web Audio.
      }
    }
    const audioObject =
        shaka.text.SpeechToText.audioObjectMap_.getOrInsertComputed(
            mediaElement,
            () => {
              const AudioContext =
                  window.AudioContext || window.webkitAudioContext;
              const audioContext = new AudioContext();
              goog.asserts.assert(mediaElement, 'MediaElement should be null');
              const sourceNode =
                  audioContext.createMediaElementSource(mediaElement);
              const destinationNode =
                  audioContext.createMediaStreamDestination();
              sourceNode.connect(destinationNode);
              sourceNode.connect(audioContext.destination);
              const audioTrack = destinationNode.stream.getAudioTracks()[0];
              return {
                audioContext,
                sourceNode,
                destinationNode,
                audioTrack,
              };
            });
    // Without a user interaction, the context starts suspended.
    audioObject.audioContext.resume();
    return audioObject.audioTrack;
  }

  /** @private */
  clearCue_() {
    if (this.cue_) {
      this.displayer_.remove(this.cue_.startTime, Infinity);
      this.cue_ = null;
    }
  }

  /** @private */
  checkTextTrackChanges_() {
    goog.asserts.assert(this.config_, 'Config must not be null!');

    const existingTrackLanguages =
        this.textTracks_.map((t) => t.language).filter((t) => t);
    const languageChanges = !shaka.util.ArrayUtils.hasSameElements(
        this.config_.languagesToTranslate, existingTrackLanguages);

    if (languageChanges && 'Translator' in window) {
      this.textTracks_ = this.textTracks_.filter((t) => {
        if (t.id == this.basicTextTrack_.id) {
          return true;
        }
        if (this.config_.languagesToTranslate.includes(t.language)) {
          return true;
        }
        if (t.id == this.activeTrackId_) {
          this.player_.selectTextTrack(null);
        }
        return false;
      });
      for (const language of this.config_.languagesToTranslate) {
        let track = this.textTracks_.find((t) => t.language == language);
        if (!track) {
          track = this.createTextTrack_(language);
          this.textTracks_.push(track);
        }
      }

      const event = new shaka.util.FakeEvent(
          shaka.util.FakeEvent.EventName.TextChanged);
      this.player_.dispatchEvent(event);
    }
  }

  /**
   * @param {string=} language The translation language, if any.
   * @return {shaka.extern.TextTrack}
   * @private
   */
  createTextTrack_(language = '') {
    let label = 'Auto-generated';
    if (language) {
      const name =
          shaka.util.LanguageUtils.getIntlDisplayName(language) || language;
      label = name + ' (auto-generated)';
    }
    return {
      id: this.nextTextTrackId_++,
      active: false,
      type: shaka.util.ManifestParserUtils.ContentType.TEXT,
      bandwidth: 0,
      language,
      label,
      kind: null,
      mimeType: null,
      codecs: null,
      primary: false,
      roles: [],
      accessibilityPurpose: null,
      forced: false,
      originalTextId: null,
      originalLanguage: 'speech-to-text',
    };
  }
};

/**
 * @typedef {{
 *   audioContext: AudioContext,
 *   sourceNode: MediaElementAudioSourceNode,
 *   destinationNode: MediaStreamAudioDestinationNode,
 *   audioTrack: MediaStreamTrack,
 * }}
 * @private
 */
shaka.text.SpeechToText.AudioObject_;

/**
 * Keep generated captions 5% inside the sides and bottom in displayers that
 * render regions, like UITextDisplayer. Native displayers don't render
 * regions, so they show the captions at the default position.
 * @private {!shaka.util.Lazy<!shaka.text.CueRegion>}
 */
shaka.text.SpeechToText.region_ = new shaka.util.Lazy(() => {
  const region = new shaka.text.CueRegion();
  region.id = 'shaka-speech-to-text';
  region.width = 90;
  region.height = shaka.text.SpeechCaptionSegmenter.MAX_LINES_;
  region.heightUnits = shaka.text.CueRegion.units.LINES;
  region.viewportAnchorX = 5;
  region.viewportAnchorY = 95;
  region.regionAnchorY = 100;
  return region;
});

/**
 * The Web Audio capture of the media elements with protected media.
 * For now, we never clean this up because if we close the context and
 * disconnect from the source, the audio from the video element never
 * works again.
 *
 * @const {!Map<!HTMLMediaElement, shaka.text.SpeechToText.AudioObject_>}
 * @private
 */
shaka.text.SpeechToText.audioObjectMap_ = new Map();

/**
 * @const {!shaka.util.Lazy.<boolean>}
 */
shaka.text.SpeechToText.isMediaStreamTrackSupported =
    new shaka.util.Lazy(() => {
      // To avoid a permission prompt, we do this test in a temporary iframe.
      // Lazy() will make sure it only happens once, and only on demand.
      /** @type {HTMLIFrameElement} */
      const frame = shaka.util.Dom.asHTMLIFrameElement(
          document.body.appendChild(document.createElement('iframe')));
      const contentWindow = frame.contentWindow;
      const SpeechRecognition = contentWindow.SpeechRecognition ||
          contentWindow.webkitSpeechRecognition;
      if (!SpeechRecognition) {
        frame.remove();
        return false;
      }

      // Run this with the iframe detached from the DOM.
      const recognition = /** @type {ChromeSpeechRecognition} */(
        new SpeechRecognition());
      frame.remove();

      try {
        // If the new parameter is not used, this start() call succeeds,
        // because the 0 gets ignored.  If this were running in the main
        // window, we would get a microphone permission prompt, but the iframe
        // keeps this silent by denying permission immediately.
        recognition.start(/** @type {MediaStreamTrack} */(/** @type {?} */(0)));
        recognition.stop();
        return false;
      } catch (error) {
        // If the new parameter is checked, we get a TypeError because 0 isn't
        // a MediaStreamTrack.
        return error.name == 'TypeError';
      }
    });


shaka.text.SpeechRecognitionController = class {
  /**
   * @param {!shaka.text.SpeechTranslatorController} translatorController
   * @param {!shaka.util.Timer} timer
   * @param {function(string)} onText
   * @param {function()} onClear
   */
  constructor(translatorController, timer, onText, onClear) {
    /** @private {!shaka.text.SpeechTranslatorController} */
    this.translatorController_ = translatorController;

    /** @private {!shaka.util.Timer} */
    this.timer_ = timer;

    /** @private {function(string)} */
    this.onText_ = onText;

    /** @private {function()} */
    this.onClear_ = onClear;

    /** @private {!shaka.util.EventManager} */
    this.eventManager_ = new shaka.util.EventManager();

    /** @private {?ChromeSpeechRecognition} */
    this.recognition_ = null;

    /** @private {number} */
    this.version_ = 0;

    /** @private {boolean} */
    this.active_ = false;

    /**
     * Ends the caption once the recognized words stop changing.
     * @private {!shaka.util.Timer}
     */
    this.pauseTimer_ = new shaka.util.Timer(() => this.onPause_());

    /** @private {!shaka.text.SpeechCaptionSegmenter} */
    this.segmenter_ = new shaka.text.SpeechCaptionSegmenter();

    /**
     * When the current recognition session started, in milliseconds.
     * @private {number}
     */
    this.sessionStart_ = 0;
  }

  /**
   * @param {!MediaStreamTrack} mediaStreamTrack
   * @param {string} sourceLanguage
   * @param {boolean} processLocally
   * @return {!Promise}
   */
  async start(mediaStreamTrack, sourceLanguage, processLocally) {
    this.stop();

    this.version_++;
    const currentVersion = this.version_;
    this.active_ = true;

    const SpeechRecognition =
        window.SpeechRecognition || window.webkitSpeechRecognition;

    const recognition =
    /** @type {ChromeSpeechRecognition} */(new SpeechRecognition());
    this.recognition_ = recognition;

    recognition.lang = sourceLanguage;
    recognition.continuous = true;
    recognition.interimResults = true;

    if (processLocally &&
        'install' in SpeechRecognition && 'available' in SpeechRecognition) {
      try {
        const status = await SpeechRecognition.available({
          langs: [sourceLanguage],
          processLocally: true,
        });
        switch (status) {
          case 'available':
            recognition.processLocally = true;
            break;
          case 'downloading':
          case 'downloadable':
            await SpeechRecognition.install({
              langs: [sourceLanguage],
              processLocally: true,
            });
            recognition.processLocally = true;
            break;
          case 'unavailable':
          default:
            return;
        }
      } catch (e) {
        shaka.log.error('SpeechRecognition processLocally error', e);
      }
    }

    if (currentVersion !== this.version_) {
      return;
    }

    let recognitionError = false;

    this.eventManager_.listen(recognition, 'start', () => {
      if (currentVersion !== this.version_) {
        return;
      }
      this.timer_.tickAfter(5);
    });

    this.eventManager_.listen(recognition, 'result', async (e) => {
      if (currentVersion !== this.version_) {
        return;
      }

      const event = /** @type {SpeechRecognitionEvent} */(e);
      const caption = this.segmenter_.update(
          /** @type {!SpeechRecognitionResultList} */ (event.results));
      // Recognizers keep repeating the same words, even in silence. Only a
      // change in the words counts as speech, so that pauses end captions.
      if (!caption) {
        return;
      }
      // Recognition is working: cancel the restart for a silent start.
      this.timer_.stop();
      this.pauseTimer_.tickAfter(
          shaka.text.SpeechRecognitionController.PAUSE_);

      const translated =
          await this.translatorController_.translate(caption.text);

      if (translated === null || currentVersion !== this.version_) {
        return;
      }

      if (caption.isNew) {
        this.onClear_();
      }
      this.onText_(shaka.text.SpeechCaptionSegmenter.format(translated));
    });

    this.eventManager_.listen(recognition, 'error', (e) => {
      if (currentVersion !== this.version_) {
        return;
      }

      recognitionError = true;
      this.onClear_();

      const event = /** @type {SpeechRecognitionError} */(e);
      if (event.error == 'network') {
        this.timer_.tickAfter(30);
      }
    });

    this.eventManager_.listen(recognition, 'end', () => {
      if (!this.active_ || currentVersion !== this.version_) {
        return;
      }

      if (!recognitionError) {
        this.start(mediaStreamTrack, sourceLanguage, processLocally);
      }
    });

    this.sessionStart_ = Date.now();
    recognition.start(mediaStreamTrack);
  }

  /**
   * Called when the recognized words haven't changed for a while: the speaker
   * paused, so the caption is complete.
   * @private
   */
  onPause_() {
    this.segmenter_.endCaption();
    this.onClear_();
    // Restarting a session loses the words said while the new one starts, so
    // only do it in a pause. Long sessions in remote services start dropping
    // whole passages, so restart those once they are old enough. Local
    // recognition doesn't need it.
    const age = (Date.now() - this.sessionStart_) / 1000;
    if (!this.recognition_.processLocally &&
        age >= shaka.text.SpeechRecognitionController.MAX_SESSION_AGE_) {
      this.timer_.tickNow();
    }
  }

  /**
   * @param {boolean=} clear
   */
  stop(clear = true) {
    this.version_++;
    this.active_ = false;

    this.eventManager_.removeAll();
    this.timer_.stop();
    this.pauseTimer_.stop();
    this.segmenter_ = new shaka.text.SpeechCaptionSegmenter();

    if (this.recognition_) {
      this.recognition_.stop();
      this.recognition_ = null;
    }

    if (clear) {
      this.onClear_();
    }
  }

  /**
   * @return {boolean}
   */
  isActive() {
    return this.active_;
  }
};

/**
 * Seconds without new words that end a caption. Recognition results lag the
 * speech, so this matches pauses between subtitle cues.
 * @private
 * @const {number}
 */
shaka.text.SpeechRecognitionController.PAUSE_ = 0.75;

/**
 * Seconds after which a remote recognition session is restarted in the next
 * pause.
 * @private
 * @const {number}
 */
shaka.text.SpeechRecognitionController.MAX_SESSION_AGE_ = 10;


/**
 * Splits the recognized words into captions like live subtitles: a caption
 * ends in a pause or when the recognizer finalizes a phrase, and rolls up
 * when it needs more than two lines.
 */
shaka.text.SpeechCaptionSegmenter = class {
  constructor() {
    /**
     * Words of the finalized results.
     * @private {!Array<string>}
     */
    this.finalWords_ = [];

    /** @private {number} */
    this.finalResults_ = 0;

    /**
     * Index of the first word of the current caption.
     * @private {number}
     */
    this.captionStart_ = 0;

    /** @private {number} */
    this.wordCount_ = 0;

    /** @private {?string} */
    this.lastWords_ = null;

    /** @private {boolean} */
    this.isNew_ = true;
  }

  /**
   * @param {!SpeechRecognitionResultList} results All the results of the
   *   session.
   * @return {?{text: string, isNew: boolean}} The caption to show, and
   *   whether it replaces the previous caption instead of revising it. Null if
   *   the words didn't change.
   */
  update(results) {
    const SpeechCaptionSegmenter = shaka.text.SpeechCaptionSegmenter;
    const finalCount = this.finalWords_.length;
    for (; this.finalResults_ < results.length &&
        results[this.finalResults_].isFinal; this.finalResults_++) {
      this.finalWords_ = this.finalWords_.concat(SpeechCaptionSegmenter.split(
          results[this.finalResults_][0].transcript));
    }
    let words = this.finalWords_;
    for (let i = this.finalResults_; i < results.length; i++) {
      words = words.concat(
          SpeechCaptionSegmenter.split(results[i][0].transcript));
    }
    this.wordCount_ = words.length;

    const key = words.join(' ');
    if (key == this.lastWords_) {
      return null;
    }
    this.lastWords_ = key;

    let caption = words.slice(this.captionStart_);
    const lines = SpeechCaptionSegmenter.wrap_(caption);
    if (lines.length > SpeechCaptionSegmenter.MAX_LINES_) {
      // Roll up, like CEA-608 live captions: the top lines scroll out, so the
      // reader keeps the last line for context.
      caption = [].concat(
          ...lines.slice(-SpeechCaptionSegmenter.MAX_LINES_));
      this.captionStart_ = words.length - caption.length;
    }
    const isNew = this.isNew_ && caption.length > 0;
    if (isNew) {
      this.isNew_ = false;
    }

    // A finalized phrase ends the caption: the next words start a new one.
    if (this.finalWords_.length > Math.max(finalCount, this.captionStart_)) {
      this.captionStart_ = this.finalWords_.length;
      this.isNew_ = true;
    }
    return {text: SpeechCaptionSegmenter.join(caption), isNew};
  }

  /**
   * Ends the current caption: the next words start a new one.
   */
  endCaption() {
    this.captionStart_ = this.wordCount_;
    this.isNew_ = true;
  }

  /**
   * Splits text into words. CJK text has no spaces, so each of its characters
   * is a word.
   * @param {string} text
   * @return {!Array<string>}
   */
  static split(text) {
    return text.replace(shaka.text.SpeechCaptionSegmenter.WIDE_, ' $& ')
        .match(/\S+/g) || [];
  }

  /**
   * @param {!Array<string>} words
   * @return {string}
   */
  static join(words) {
    // No spaces next to wide characters.
    return words.join(' ').replace(
        shaka.text.SpeechCaptionSegmenter.JOIN_, '$1');
  }

  /**
   * Breaks text into lines like subtitles, and keeps the last two. The
   * caption region is wider than a subtitle line, so the lines must be broken
   * explicitly.
   * @param {string} text
   * @return {string}
   */
  static format(text) {
    const SpeechCaptionSegmenter = shaka.text.SpeechCaptionSegmenter;
    return SpeechCaptionSegmenter.wrap_(SpeechCaptionSegmenter.split(text))
        .slice(-SpeechCaptionSegmenter.MAX_LINES_)
        .map((line) => SpeechCaptionSegmenter.join(line)).join('\n');
  }

  /**
   * Fills lines of at most <code>LINE_WIDTH_</code> columns with words.
   * @param {!Array<string>} words
   * @return {!Array<!Array<string>>}
   * @private
   */
  static wrap_(words) {
    const SpeechCaptionSegmenter = shaka.text.SpeechCaptionSegmenter;
    const lines = [];
    let line = [];
    for (const word of words) {
      if (line.length &&
          SpeechCaptionSegmenter.width_(SpeechCaptionSegmenter.join(
              line.concat(word))) > SpeechCaptionSegmenter.LINE_WIDTH_) {
        lines.push(line);
        line = [];
      }
      line.push(word);
    }
    if (line.length) {
      lines.push(line);
    }
    return lines;
  }

  /**
   * The width of text in columns: wide (CJK) characters take two.
   * @param {string} text
   * @return {number}
   * @private
   */
  static width_(text) {
    return text.length +
        (text.match(shaka.text.SpeechCaptionSegmenter.WIDE_) || []).length;
  }
};

/**
 * Lines of a caption, like subtitles.
 * @private
 * @const {number}
 */
shaka.text.SpeechCaptionSegmenter.MAX_LINES_ = 2;

/**
 * Columns of a caption line, the usual limit for subtitles.
 * @private
 * @const {number}
 */
shaka.text.SpeechCaptionSegmenter.LINE_WIDTH_ = 42;

/**
 * Wide characters: Hangul initial consonants, CJK, Hangul syllables and
 * full-width forms.
 * @private
 * @const {!RegExp}
 */
shaka.text.SpeechCaptionSegmenter.WIDE_ =
    // eslint-disable-next-line @stylistic/max-len
    /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/g;

/**
 * A wide character and the spaces around it.
 * @private
 * @const {!RegExp}
 */
shaka.text.SpeechCaptionSegmenter.JOIN_ = new RegExp(
    ' ?(' + shaka.text.SpeechCaptionSegmenter.WIDE_.source + ') ?', 'g');


/**
 * @implements {shaka.util.IReleasable}
 */
shaka.text.SpeechTranslatorController = class {
  constructor() {
    /** @private {?Translator} */
    this.translator_ = null;

    /** @private {?AbortController} */
    this.abortController_ = null;

    /** @private {number} */
    this.setupVersion_ = 0;

    /** @private {number} */
    this.translationVersion_ = 0;

    /** @private {?string} */
    this.lastSource_ = null;

    /** @private {?string} */
    this.lastTarget_ = null;
  }

  /**
   * @param {string} sourceLanguage
   * @param {string} targetLanguage
   * @return {!Promise}
   */
  async setup(sourceLanguage, targetLanguage) {
    if (this.lastSource_ === sourceLanguage &&
        this.lastTarget_ === targetLanguage &&
        this.translator_) {
      return;
    }

    this.release();
    const currentSetup = this.setupVersion_;

    if (!targetLanguage || sourceLanguage == targetLanguage ||
        !('Translator' in window)) {
      return;
    }

    this.abortController_ = new AbortController();

    try {
      const translator = await Translator.create({
        sourceLanguage,
        targetLanguage,
        signal: this.abortController_.signal,
      });

      if (currentSetup !== this.setupVersion_) {
        translator.destroy();
        return;
      }

      this.translator_ = translator;
      this.lastSource_ = sourceLanguage;
      this.lastTarget_ = targetLanguage;
    } catch (err) {
      if (err.name == 'NotSupportedError') {
        throw err;
      }
    }
  }

  /**
   * @param {string} text
   * @return {!Promise<?string>}
   */
  async translate(text) {
    if (!this.translator_) {
      return text;
    }

    this.translationVersion_++;
    const currentVersion = this.translationVersion_;

    try {
      const result = await this.translator_.translate(text);
      if (currentVersion !== this.translationVersion_) {
        return null;
      }
      return result;
    } catch (e) {
      return null;
    }
  }

  /**
   * @override
   */
  release() {
    this.setupVersion_++;
    this.abortController_?.abort();
    this.abortController_ = null;
    this.translator_?.destroy();
    this.translator_ = null;
    this.lastSource_ = null;
    this.lastTarget_ = null;
  }
};
