/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('SpeechToText', () => {
  /** @type {!HTMLVideoElement} */
  let video;
  /** @type {!shaka.Player} */
  let player;
  /** @type {shaka.extern.SpeechToTextConfiguration} */
  let config;
  /** @type {!shaka.text.SpeechToText} */
  let speechToText;

  /** @type {!shaka.text.UITextDisplayer} */
  let displayer;
  /** @type {!HTMLElement} */
  let container;
  const originalSpeechRecognition = window.SpeechRecognition;
  const originalTranslator = window.Translator;

  beforeEach(async () => {
    container = shaka.util.Dom.createHTMLElement('div');
    video = shaka.test.UiUtils.createVideoElement();
    container.appendChild(video);
    document.body.appendChild(container);
    player = new shaka.Player();
    await player.attach(video, /* initializeMediaSource= */ false);
    player.setVideoContainer(container);
    displayer = new shaka.text.UITextDisplayer(player);
    const defaults = shaka.util.PlayerConfiguration.createDefault();
    defaults.textDisplayer.suspendRenderingWhenHidden = false;
    displayer.configure(defaults.textDisplayer);
    displayer.setTextVisibility(true);
    config = defaults.accessibility.speechToText;
    speechToText = new shaka.text.SpeechToText(player);
    speechToText.setTextDisplayer(displayer);
    speechToText.configure(config);
    window.SpeechRecognition = /** @type {?} */ (MockSpeechRecognition);
  });

  afterEach(async () => {
    speechToText.release();
    await displayer.destroy();
    await player.destroy();
    container.remove();
    window.SpeechRecognition = originalSpeechRecognition;
    window.Translator = originalTranslator;
  });

  it('offers translation tracks when the Translator API is available', () => {
    window.Translator = /** @type {?} */ (MockTranslator);
    config.languagesToTranslate = ['en', 'es'];
    speechToText.configure(config);
    expect(speechToText.getTextTracks().map((t) => t.language))
        .toEqual(['', 'en', 'es']);
  });

  it('offers only the transcription without the Translator API', () => {
    delete window.Translator;
    config.languagesToTranslate = ['en', 'es'];
    speechToText.configure(config);
    expect(speechToText.getTextTracks().map((t) => t.language)).toEqual(['']);
  });

  /** @return {!MockSpeechRecognition} */
  function mockRecognition() {
    spyOn(Object.getPrototypeOf(speechToText), 'getAudioTrackFromMediaElement_')
        .and.returnValue(/** @type {?} */ ({}));
    return mockRecognitionOnly();
  }

  /**
   * Mocks recognition, but not the capture of the audio.
   * @return {!MockSpeechRecognition}
   */
  function mockRecognitionOnly() {
    spyOn(player, 'getAudioTracks').and.returnValue([]);
    const recognition = new MockSpeechRecognition();
    spyOn(window, 'SpeechRecognition').and.returnValue(recognition);
    return recognition;
  }

  it('keeps live cues on their own native track across displayer changes',
      async () => {
        spyOn(shaka.text.SpeechToText.isMediaStreamTrackSupported, 'value')
            .and.returnValue(true);
        player.configure({
          accessibility: {speechToText: {enabled: true}},
          textDisplayFactory: (p) => new shaka.text.NativeTextDisplayer(p),
        });
        await player.load('/base/test/test/assets/hls-raw-mp3/' +
            'media_w905519204_0.mp3', 0, 'audio/mpeg');
        // load() resolves with metadata, but Safari only adds the audio track
        // with the first data. Its 'audiotrackschanged' would then restart
        // recognition and, since the element never plays, stop it.
        if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
          await new Promise((resolve) => {
            const eventManager = new shaka.util.EventManager();
            eventManager.listenOnce(video, 'loadeddata', () => {
              eventManager.release();
              resolve();
            });
          });
          // Let the delayed 'audiotrackschanged' be dispatched first.
          await shaka.test.Util.shortDelay();
        }
        const ordinary = video.addTextTrack('subtitles', 'English', 'en');
        ordinary.mode = 'showing';
        const original = new VTTCue(0, 10, 'Original');
        ordinary.addCue(original);
        const tracks = player.getTextTracks();
        const speech = tracks.find(
            (t) => t.originalLanguage == 'speech-to-text');
        const authored = tracks.find((t) => t.label == 'English');
        const recognition = mockRecognition();

        player.selectTextTrack(authored);
        player.selectTextTrack(speech);
        video.dispatchEvent(new Event('play'));
        await shaka.test.Util.shortDelay();
        recognition.simulateResult('Good');
        await shaka.test.Util.shortDelay();
        const selected = () => Array.from(video.textTracks).find(
            (t) => t.mode == 'showing');
        const cueText = () => Array.from(selected()?.cues || [], (c) => c.text);
        expect(cueText()).withContext('first result').toEqual(['Good']);
        recognition.simulateResult('Good morning');
        await shaka.test.Util.shortDelay();
        expect(cueText()).withContext('interim result')
            .toEqual(['Good morning']);

        const custom = new shaka.test.FakeTextDisplayer();
        player.configure('textDisplayFactory', () => custom);
        expect(custom.appendSpy).toHaveBeenCalledWith([
          jasmine.objectContaining({payload: 'Good morning'}),
        ]);
        recognition.simulateResult('Good morning everyone');
        await shaka.test.Util.shortDelay();
        expect(custom.removeSpy).toHaveBeenCalled();
        expect(custom.appendSpy.calls.mostRecent().args[0][0].payload)
            .toBe('Good morning everyone');

        player.configure('textDisplayFactory',
            (p) => new shaka.text.UITextDisplayer(p));
        expect(container.textContent).toBe('Good morning everyone');
        player.configure('textDisplayFactory',
            (p) => new shaka.text.NativeTextDisplayer(p));
        expect(cueText()).withContext('restored cue')
            .toEqual(['Good morning everyone']);
        expect(player.getTextTracks().length).toBe(2);

        // Simulate switching back through the browser's subtitle menu.
        // The displayer reacts to the async 'change' event and then debounces
        // with a zero-delay timer, so a fixed delay is too short on slow
        // devices. Wait for the event, then let the debounce timer run first.
        // 'trackschanged' is not usable here: the configure() above already
        // queued one, which would resolve before the browser fires 'change'.
        const changed = new Promise((resolve) => {
          const eventManager = new shaka.util.EventManager();
          eventManager.listenOnce(video.textTracks, 'change', () => {
            eventManager.release();
            resolve();
          });
        });
        selected().mode = 'disabled';
        ordinary.mode = 'showing';
        await changed;
        await shaka.test.Util.shortDelay();
        expect(player.getTextTracks().filter((t) => t.active).map((t) => t.id))
            .toEqual([authored.id]);
        expect(Array.from(ordinary.cues || [])).toEqual([original]);
        await player.unload();
        expect(Array.from(video.textTracks).some(
            (t) => t.label == 'Auto-generated')).toBe(false);
      });

  it('stops pending recognition when the track is released', async () => {
    const recognition = mockRecognition();
    const start = spyOn(recognition, 'start');
    speechToText.enable(speechToText.getTextTracks()[0]);
    video.dispatchEvent(new Event('play'));
    speechToText.release();
    await shaka.test.Util.shortDelay();
    expect(start).not.toHaveBeenCalled();
  });

  it('replaces interim cues and clears the last one on disable', async () => {
    const recognition = mockRecognition();
    const append = spyOn(displayer, 'append').and.callThrough();
    const track = speechToText.getTextTracks()[0];
    speechToText.enable(track);
    video.dispatchEvent(new Event('play'));
    await shaka.test.Util.shortDelay();

    recognition.simulateResult('Good');
    await shaka.test.Util.shortDelay();
    const firstCue = append.calls.mostRecent().args[0][0];
    expect(firstCue).toEqual(jasmine.any(shaka.text.Cue));
    expect(firstCue.region).toEqual(jasmine.objectContaining({
      id: 'shaka-speech-to-text',
      width: 90,
      height: 2,
      heightUnits: shaka.text.CueRegion.units.LINES,
      viewportAnchorX: 5,
      viewportAnchorY: 95,
      regionAnchorY: 100,
    }));
    expect(container.textContent).toBe('Good');

    recognition.simulateResult('Good morning');
    await shaka.test.Util.shortDelay();
    expect(append.calls.mostRecent().args[0][0].region).toBe(firstCue.region);
    expect(container.textContent).toBe('Good morning');
    video.dispatchEvent(new Event('pause'));
    expect(container.textContent).toBe('Good morning');

    speechToText.disable();
    expect(container.textContent).toBe('');
    expect(speechToText.getTextTracks()[0].active).toBe(false);
  });

  describe('captions', () => {
    /** @type {!MockSpeechRecognition} */
    let recognition;
    /** @type {!shaka.test.FakeTextDisplayer} */
    let fakeDisplayer;
    /** @type {string} */
    let shown;
    /** @type {!jasmine.Spy} */
    let start;
    const realSetTimeout = window.setTimeout;

    /**
     * Lets the result handlers and the translation finish.
     * @return {!Promise}
     */
    function flush() {
      return shaka.test.Util.shortDelay(realSetTimeout);
    }

    /** Ten seconds of continuous speech, without pauses. */
    async function speakForTenSeconds() {
      let transcript = '';
      for (let i = 0; i < 20; i++) {
        transcript += ' word';
        recognition.simulateResult(transcript);
        await flush(); // eslint-disable-line no-await-in-loop
        jasmine.clock().tick(500);
      }
    }

    beforeEach(async () => {
      jasmine.clock().install();
      jasmine.clock().mockDate(new Date(2026, 0, 1));
      shown = '';
      fakeDisplayer = new shaka.test.FakeTextDisplayer();
      fakeDisplayer.appendSpy.and.callFake((cues) => {
        shown = cues[0].payload;
      });
      fakeDisplayer.removeSpy.and.callFake(() => {
        shown = '';
      });
      speechToText.setTextDisplayer(fakeDisplayer);
      recognition = mockRecognition();
      start = spyOn(recognition, 'start').and.callThrough();
      speechToText.enable(speechToText.getTextTracks()[0]);
      video.dispatchEvent(new Event('play'));
      await flush();
      expect(start).toHaveBeenCalledTimes(1);
    });

    afterEach(() => {
      jasmine.clock().uninstall();
    });

    it('clears the caption in a pause without restarting', async () => {
      recognition.simulateResult('Good');
      await flush();
      jasmine.clock().tick(500);
      recognition.simulateResult('Good morning');
      await flush();
      jasmine.clock().tick(500);
      expect(shown).toBe('Good morning');

      jasmine.clock().tick(250);
      expect(shown).toBe('');
      // A young session isn't restarted.
      await flush();
      expect(start).toHaveBeenCalledTimes(1);

      // The next words start a new caption.
      recognition.simulateResult('Good morning everyone');
      await flush();
      expect(shown).toBe('everyone');
    });

    it('ignores results that repeat the same words', async () => {
      recognition.simulateResult('Good');
      await flush();
      for (let i = 0; i < 4; i++) {
        jasmine.clock().tick(250);
        recognition.simulateResult('Good');
        await flush(); // eslint-disable-line no-await-in-loop
      }
      expect(shown).toBe('');
    });

    it('restarts an old remote session in a pause', async () => {
      await speakForTenSeconds();
      expect(start).toHaveBeenCalledTimes(1);
      jasmine.clock().tick(250);
      await flush();
      expect(shown).toBe('');
      expect(start).toHaveBeenCalledTimes(2);
    });

    it('never restarts a local session', async () => {
      const SpeechRecognition = /** @type {?} */ (window.SpeechRecognition);
      SpeechRecognition.available = () => Promise.resolve('available');
      SpeechRecognition.install = () => Promise.resolve(true);
      config.processLocally = true;
      speechToText.configure(config);
      speechToText.disable();
      speechToText.enable(speechToText.getTextTracks()[0]);
      video.dispatchEvent(new Event('play'));
      await flush();
      expect(recognition.processLocally).toBe(true);
      start.calls.reset();

      await speakForTenSeconds();
      jasmine.clock().tick(250);
      await flush();
      expect(shown).toBe('');
      expect(start).not.toHaveBeenCalled();
    });

    it('starts a new caption after a finalized phrase', async () => {
      recognition.simulateResults([['Good morning', true]]);
      await flush();
      expect(shown).toBe('Good morning');
      recognition.simulateResults([['Good morning', true], [' how', false]]);
      await flush();
      expect(shown).toBe('how');
    });
  });

  describe('SpeechCaptionSegmenter', () => {
    /** @type {!shaka.text.SpeechCaptionSegmenter} */
    let segmenter;

    beforeEach(() => {
      segmenter = new shaka.text.SpeechCaptionSegmenter();
    });

    /**
     * @param {!Array<!Array<?>>} results
     * @return {?{text: string, isNew: boolean}}
     */
    function update(results) {
      const list = results.map(([transcript, isFinal]) => {
        return Object.assign([{transcript}], {isFinal});
      });
      return segmenter.update(/** @type {?} */ (list));
    }

    it('returns null when the words do not change', () => {
      expect(update([['Hello world', false]]))
          .toEqual({text: 'Hello world', isNew: true});
      expect(update([['Hello  world ', false]])).toBeNull();
      expect(update([['Hello world again', false]]))
          .toEqual({text: 'Hello world again', isNew: false});
    });

    it('rolls up captions longer than two lines of 42 columns', () => {
      const words = [];
      for (let i = 0; i < 20; i++) {
        words.push('word' + i);
      }
      // The first line fits words 0-6, the second one words 7-12.
      const say = (count) => update([[words.slice(0, count).join(' '), false]]);
      expect(say(13))
          .toEqual({text: words.slice(0, 13).join(' '), isNew: true});
      // A third line pushes the first one out of the same caption.
      expect(say(14))
          .toEqual({text: words.slice(7, 14).join(' '), isNew: false});
      expect(say(20)).toEqual({text: words.slice(13).join(' '), isNew: false});
    });

    it('counts CJK characters as two columns', () => {
      const text = '天'.repeat(50);
      // 21 characters fill a line.
      expect(update([[text, false]]))
          .toEqual({text: '天'.repeat(29), isNew: true});
      segmenter.endCaption();
      expect(update([[text + '天'.repeat(42) + ' ok', false]]))
          .toEqual({text: '天'.repeat(21) + 'ok', isNew: true});
    });

    it('breaks captions into lines of 42 columns', () => {
      const word = 'abcdefgh';
      // Four words take 35 columns, five would take 44.
      expect(shaka.text.SpeechCaptionSegmenter.format(
          Array(8).fill(word).join(' ')))
          .toBe(Array(4).fill(word).join(' ') + '\n' +
              Array(4).fill(word).join(' '));
      // Only the last two lines are kept.
      expect(shaka.text.SpeechCaptionSegmenter.format(
          Array(9).fill(word).join(' ') + ' end'))
          .toBe(Array(4).fill(word).join(' ') + '\n' + word + ' end');
      expect(shaka.text.SpeechCaptionSegmenter.format('Short text'))
          .toBe('Short text');
      expect(shaka.text.SpeechCaptionSegmenter.format('天'.repeat(30)))
          .toBe('天'.repeat(21) + '\n' + '天'.repeat(9));
    });

    it('joins CJK characters without spaces', () => {
      const words = shaka.text.SpeechCaptionSegmenter.split('東京 Tokyo です');
      expect(words).toEqual(['東', '京', 'Tokyo', 'で', 'す']);
      expect(shaka.text.SpeechCaptionSegmenter.join(words))
          .toBe('東京Tokyoです');
    });

    it('starts a new caption after a finalized phrase', () => {
      expect(update([['Good morning', true]]))
          .toEqual({text: 'Good morning', isNew: true});
      expect(update([['Good morning', true], [' how', false]]))
          .toEqual({text: 'how', isNew: true});
      expect(update([['Good morning', true], [' how are', false]]))
          .toEqual({text: 'how are', isNew: false});
    });

    it('starts a new caption after endCaption()', () => {
      update([['Good morning', false]]);
      segmenter.endCaption();
      expect(update([['Good morning everyone', false]]))
          .toEqual({text: 'everyone', isNew: true});
    });
  });

  describe('audio capture', () => {
    /** @type {!MockSpeechRecognition} */
    let recognition;
    /** @type {!jasmine.Spy} */
    let start;
    /** @type {!jasmine.Spy} */
    let captureStream;
    /** @type {!jasmine.Spy} */
    let audioContext;
    /** @type {!jasmine.Spy} */
    let resume;

    beforeEach(() => {
      recognition = mockRecognitionOnly();
      start = spyOn(recognition, 'start');
      captureStream = jasmine.createSpy('captureStream');
      video.captureStream = shaka.test.Util.spyFunc(captureStream);
      resume = jasmine.createSpy('resume').and.resolveTo();
      const webAudioTrack = new FakeTrack('audio');
      const fakeContext = {
        destination: {},
        createMediaElementSource: () => ({connect: () => {}}),
        createMediaStreamDestination: () => ({
          stream: {getAudioTracks: () => [webAudioTrack]},
        }),
        resume: shaka.test.Util.spyFunc(resume),
      };
      audioContext = spyOn(window, 'AudioContext').and.returnValue(
          /** @type {?} */ (fakeContext));
    });

    afterEach(() => {
      delete video.captureStream;
    });

    async function enableAndPlay() {
      speechToText.enable(speechToText.getTextTracks()[0]);
      video.dispatchEvent(new Event('play'));
      await shaka.test.Util.shortDelay();
    }

    it('copies the audio of the element', async () => {
      const stream = new FakeStream([new FakeTrack('audio'),
        new FakeTrack('audio'), new FakeTrack('video')]);
      captureStream.and.returnValue(stream);
      await enableAndPlay();
      const [audio, otherAudio, frames] = stream.tracks;
      expect(start).toHaveBeenCalledWith(audio);
      // Only the audio track that recognition uses is captured.
      expect(otherAudio.stop).toHaveBeenCalled();
      expect(frames.stop).toHaveBeenCalled();
      expect(audio.stop).not.toHaveBeenCalled();
      expect(audioContext).not.toHaveBeenCalled();

      speechToText.disable();
      expect(audio.stop).toHaveBeenCalled();
    });

    it('starts when the element gets audio', async () => {
      const stream = new FakeStream([]);
      captureStream.and.returnValue(stream);
      await enableAndPlay();
      expect(start).not.toHaveBeenCalled();

      const later = new FakeStream([new FakeTrack('audio')]);
      captureStream.and.returnValue(later);
      stream.dispatchEvent(new Event('addtrack'));
      await shaka.test.Util.shortDelay();
      expect(start).toHaveBeenCalledWith(later.tracks[0]);
    });

    it('uses Web Audio for protected media', async () => {
      captureStream.and.throwError(
          new DOMException('EME', 'NotSupportedError'));
      await enableAndPlay();
      expect(audioContext).toHaveBeenCalled();
      expect(start).toHaveBeenCalledWith(jasmine.any(FakeTrack));
      expect(resume).toHaveBeenCalled();

      // Turning the sound on lets a suspended context play the element.
      resume.calls.reset();
      video.dispatchEvent(new Event('volumechange'));
      expect(resume).toHaveBeenCalled();
    });

    it('copies the audio of clear media after protected media', async () => {
      captureStream.and.throwError(
          new DOMException('EME', 'NotSupportedError'));
      await enableAndPlay();
      expect(audioContext).toHaveBeenCalledTimes(1);

      const stream = new FakeStream([new FakeTrack('audio')]);
      captureStream.and.returnValue(stream);
      video.dispatchEvent(new Event('play'));
      await shaka.test.Util.shortDelay();
      expect(start).toHaveBeenCalledWith(stream.tracks[0]);
      expect(audioContext).toHaveBeenCalledTimes(1);
    });

    it('does not capture cross-origin media', async () => {
      captureStream.and.throwError(new DOMException('CORS', 'SecurityError'));
      await enableAndPlay();
      expect(audioContext).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    });
  });
});

/**
 * @implements {EventTarget}
 */
class MockSpeechRecognition {
  constructor() {
    /** @type {string} */
    this.lang = 'en-US';
    /** @type {boolean} */
    this.continuous = false;
    /** @type {boolean} */
    this.interimResults = false;
    /** @type {boolean} */
    this.processLocally = false;

    /** @type {?function()} */
    this.onstart = null;
    /** @type {?function(!SpeechRecognitionEvent)} */
    this.onresult = null;
    /** @type {?function(!SpeechRecognitionError)} */
    this.onerror = null;
    /** @type {?function():void} */
    this.onend = null;

    /** @private {!EventTarget} */
    this.eventTarget_ = document.createDocumentFragment(); // Safe EventTarget
  }

  /**
   * @param {!MediaStreamTrack=} mediaStreamTrack
   */
  start(mediaStreamTrack) {
    if (mediaStreamTrack !== undefined &&
        typeof mediaStreamTrack !== 'object') {
      throw new TypeError();
    }
    if (this.onstart) {
      this.onstart();
    }
    this.eventTarget_.dispatchEvent(new Event('start'));
  }

  stop() {
    if (this.onend) {
      this.onend();
    }
    this.eventTarget_.dispatchEvent(new Event('end'));
  }

  /**
   * @param {string} transcript
   */
  simulateResult(transcript) {
    this.simulateResults([[transcript, false]]);
  }

  /**
   * @param {!Array<!Array<?>>} results The transcript and whether it is final,
   *   for every result of the session.
   */
  simulateResults(results) {
    const event = new Event('result');
    Object.assign(event, {
      resultIndex: 0,
      results: results.map(([transcript, isFinal]) => {
        return Object.assign([{transcript, confidence: 0.95}], {isFinal});
      }),
    });
    this.dispatchEvent(event);
  }

  /**
   * @override
   */
  addEventListener(type, listener) {
    this.eventTarget_.addEventListener(type, listener);
  }

  /**
   * @override
   */
  removeEventListener(type, listener) {
    this.eventTarget_.removeEventListener(type, listener);
  }

  /**
   * @override
   */
  dispatchEvent(event) {
    return this.eventTarget_.dispatchEvent(event);
  }
}

class FakeTrack {
  /** @param {string} kind */
  constructor(kind) {
    /** @type {string} */
    this.kind = kind;
    /** @type {!jasmine.Spy} */
    this.stop = jasmine.createSpy('stop');
  }
}

/**
 * @implements {EventTarget}
 */
class FakeStream {
  /** @param {!Array<!FakeTrack>} tracks */
  constructor(tracks) {
    /** @type {!Array<!FakeTrack>} */
    this.tracks = tracks;
    /** @private {!EventTarget} */
    this.eventTarget_ = document.createDocumentFragment();
  }

  /** @return {!Array<!FakeTrack>} */
  getTracks() {
    return this.tracks;
  }

  /** @return {!Array<!FakeTrack>} */
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind == 'audio');
  }

  /** @return {!Array<!FakeTrack>} */
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind == 'video');
  }

  /** @override */
  addEventListener(type, listener) {
    this.eventTarget_.addEventListener(type, listener);
  }

  /** @override */
  removeEventListener(type, listener) {
    this.eventTarget_.removeEventListener(type, listener);
  }

  /** @override */
  dispatchEvent(event) {
    return this.eventTarget_.dispatchEvent(event);
  }
}

class MockTranslator {
  /**
   * @param {{
   *   sourceLanguage: string,
   *   targetLanguage: string,
   *   signal: (!AbortSignal|undefined)
   * }} options
   */
  constructor(options) {
    this.sourceLanguage = options.sourceLanguage;
    this.targetLanguage = options.targetLanguage;
    this.signal = options.signal || new AbortController().signal;
    this.inputQuota = 100000;
    this.destroyed = false;
  }

  /**
   * @param {string} text
   * @return {!Promise<string>}
   */
  translate(text) {
    if (this.destroyed || this.signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    return Promise.resolve(`[${this.targetLanguage}] ${text}`);
  }

  /**
   * @param {string} text
   * @return {!ReadableStream<string>}
   */
  translateStreaming(text) {
    const chunks = [`[${this.targetLanguage}]`, ...text.split(' ')];
    let index = 0;
    return new ReadableStream({
      // eslint-disable-next-line no-restricted-syntax
      pull(controller) {
        if (index < chunks.length) {
          controller.enqueue(chunks[index++] + ' ');
        } else {
          controller.close();
        }
      },
    });
  }

  /**
   * @param {string} text
   * @return {!Promise<number>}
   */
  measureInputUsage(text) {
    return Promise.resolve(text.length);
  }

  /**
   * @return {void}
   */
  destroy() {
    this.destroyed = true;
  }

  /**
   * @param {Object|null=} options
   * @return {!Promise<string>}
   */
  static availability(options) {
    return Promise.resolve('available');
  }

  /**
   * @param {{
   *   sourceLanguage: string,
   *   targetLanguage: string,
   *   signal: (!AbortSignal|undefined)
   * }} options
   * @return {!Promise<!MockTranslator>}
   */
  static create(options) {
    if (options.signal && options.signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    return Promise.resolve(new MockTranslator(options));
  }
}

