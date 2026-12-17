describe('shaka.ads.InterstitialPreloadTask', () => {
  const fakeUri = 'https://example.com/ad.mp4';
  const fakeMimeType = 'video/mp4';

  /** @type {!shaka.ads.Interstitial} */
  const fakeInterstitial = {
    id: null,
    groupId: null,
    startTime: 10,
    endTime: null,
    uri: fakeUri,
    mimeType: fakeMimeType,
    isSkippable: true,
    skipOffset: 10,
    skipFor: null,
    canJump: false,
    resumeOffset: null,
    playoutLimit: null,
    once: true,
    pre: false,
    post: false,
    timelineRange: false,
    loop: false,
    layouts: [],
    clickThroughUrl: null,
    tracking: [],
  };

  /** @type {!shaka.ads.Interstitial} */
  const fakeInterstitial2 = {
    id: null,
    groupId: null,
    startTime: 10,
    endTime: null,
    uri: fakeUri,
    mimeType: null,
    isSkippable: true,
    skipOffset: 10,
    skipFor: null,
    canJump: false,
    resumeOffset: null,
    playoutLimit: null,
    once: true,
    pre: false,
    post: false,
    timelineRange: false,
    loop: false,
    layouts: [],
    clickThroughUrl: null,
    tracking: [],
  };

  /** @type {!shaka.ads.InterstitialPreloadTask} */
  let task;

  /**
   * @return {!shaka.media.PreloadManager}
   */
  function createFakePreloadManager() {
    return /** @type {!shaka.media.PreloadManager} */ (/** @type {?} */ ({
      destroy: jasmine.createSpy('destroy'),
    }));
  }

  /**
   * @param {!Promise<?>} preloadPromise
   * @return {!shaka.Player}
   */
  function createFakePlayer(preloadPromise) {
    const player = /** @type {!shaka.Player} */ (/** @type {?} */ ({
      preload: jasmine.createSpy('preload').and.returnValue(preloadPromise),
    }));

    return player;
  }

  afterEach(() => {
    if (task) {
      task.release();
    }
  });

  it('stores preloadManager on successful preload', async () => {
    const preloadManager = createFakePreloadManager();
    const player = createFakePlayer(Promise.resolve(preloadManager));

    task = new shaka.ads.InterstitialPreloadTask(
        () => player, fakeInterstitial);

    await shaka.test.Util.shortDelay();

    expect(player.preload).toHaveBeenCalledWith(fakeUri, null, fakeMimeType);

    expect(task.getInitialError()).toBeNull();
    expect(task.getPreloadManager()).toBe(preloadManager);
  });

  it('stores initial error when preload fails', async () => {
    const error = new shaka.util.Error(
        shaka.util.Error.Severity.CRITICAL,
        shaka.util.Error.Category.NETWORK,
        shaka.util.Error.Code.BAD_HTTP_STATUS);

    const player = createFakePlayer(Promise.reject(error));

    task = new shaka.ads.InterstitialPreloadTask(
        () => player, fakeInterstitial);

    await shaka.test.Util.shortDelay();

    expect(task.getInitialError()).toBe(error);
    expect(task.getPreloadManager()).toBeNull();
  });

  it('ignores non-shaka errors', async () => {
    const player = createFakePlayer(Promise.reject(new Error('boom')));

    task = new shaka.ads.InterstitialPreloadTask(
        () => player, fakeInterstitial);

    await shaka.test.Util.shortDelay();

    expect(task.getInitialError()).toBeNull();
    expect(task.getPreloadManager()).toBeNull();
  });

  it('destroys preloadManager on release()', async () => {
    const preloadManager = createFakePreloadManager();
    const player = createFakePlayer(Promise.resolve(preloadManager));

    task = new shaka.ads.InterstitialPreloadTask(
        () => player, fakeInterstitial);

    await shaka.test.Util.shortDelay();

    task.release();

    expect(preloadManager.destroy).toHaveBeenCalled();
    expect(task.getPreloadManager()).toBeNull();
  });

  it('destroys preloadManager if preload finishes after release', async () => {
    let resolvePreload;
    const preloadPromise = new Promise((resolve) => {
      resolvePreload = resolve;
    });

    const preloadManager = createFakePreloadManager();
    const player = createFakePlayer(preloadPromise);

    task = new shaka.ads.InterstitialPreloadTask(
        () => player, fakeInterstitial);

    task.release();

    resolvePreload(preloadManager);

    await shaka.test.Util.shortDelay();

    expect(preloadManager.destroy).toHaveBeenCalled();
    expect(task.getPreloadManager()).toBeNull();
  });

  it('release() is idempotent', async () => {
    const preloadManager = createFakePreloadManager();
    const player = createFakePlayer(Promise.resolve(preloadManager));

    task = new shaka.ads.InterstitialPreloadTask(
        () => player, fakeInterstitial);

    await shaka.test.Util.shortDelay();

    task.release();
    task.release();

    expect(preloadManager.destroy).toHaveBeenCalledTimes(1);
  });

  it('passes undefined mimeType when not provided', async () => {
    const preloadManager = createFakePreloadManager();
    const player = createFakePlayer(Promise.resolve(preloadManager));

    task = new shaka.ads.InterstitialPreloadTask(
        () => player, fakeInterstitial2);

    await shaka.test.Util.shortDelay();

    expect(player.preload).toHaveBeenCalledWith(
        fakeUri, null, undefined);
  });

  describe('with images', () => {
    // A 1x1 PNG image.
    const imageUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB' +
        'CAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const brokenUri = 'data:image/png;base64,AAAA';

    /** @type {!jasmine.Spy} */
    let createElement;

    /**
     * An interstitial over a part of the primary content.
     *
     * @param {!Object} fields
     * @return {!shaka.ads.Interstitial}
     */
    function interstitial(fields) {
      return shaka.ads.PublicInterstitial.toInternal(
          /** @type {shaka.extern.AdInterstitial} */ (Object.assign({
            uri: fakeUri,
            mimeType: fakeMimeType,
            overlay: {
              viewport: {
                x: 1920,
                y: 1080,
              },
              topLeft: {
                x: 0,
                y: 0,
              },
              size: {
                x: 960,
                y: 540,
              },
            },
          }, fields)));
    }

    /** @return {!Array<!HTMLImageElement>} The image elements created. */
    function createdImages() {
      return createElement.calls.all()
          .filter((call) => call.args[0] == 'img')
          .map((call) => call.returnValue);
    }

    /** @return {!Array<?string>} The URIs of the image elements created. */
    function preloadedUris() {
      return createdImages().map((image) => image.getAttribute('src'));
    }

    /**
     * @param {!HTMLImageElement} image
     * @return {!Promise}
     */
    function loaded(image) {
      return new Promise((resolve) => {
        image.addEventListener('load', resolve);
        image.addEventListener('error', resolve);
      });
    }

    beforeEach(() => {
      createElement = spyOn(document, 'createElement').and.callThrough();
    });

    it('preloads an image instead of media', async () => {
      const getPlayer = jasmine.createSpy('getPlayer');
      task = new shaka.ads.InterstitialPreloadTask(
          shaka.test.Util.spyFunc(getPlayer), interstitial({
            uri: imageUri,
            mimeType: 'image/png',
          }));

      expect(getPlayer).not.toHaveBeenCalled();
      expect(preloadedUris()).toEqual([imageUri]);
      expect(await task.getPresentedAds()).toBeNull();
      await loaded(createdImages()[0]);
      const image = task.takeImage(imageUri);
      // The element the image was preloaded in, which is not in the document.
      expect(image).toBe(createdImages()[0]);
      expect(image.parentElement).toBeNull();
      expect(image.complete).toBe(true);
      expect(image.naturalWidth).toBe(1);
      // The element is taken only once.
      expect(task.takeImage(imageUri)).toBeNull();
    });

    it('does not give an image that failed to load', async () => {
      task = new shaka.ads.InterstitialPreloadTask(
          () => createFakePlayer(Promise.resolve(null)),
          interstitial({
            uri: brokenUri,
            mimeType: 'image/png',
          }));
      await loaded(createdImages()[0]);

      expect(task.takeImage(brokenUri)).toBeNull();
    });

    it('is loadable when its images load', async () => {
      task = new shaka.ads.InterstitialPreloadTask(
          () => createFakePlayer(Promise.resolve(null)),
          interstitial({
            uri: imageUri,
            mimeType: 'image/png',
          }));

      expect(await task.isLoadable()).toBe(true);
    });

    it('is not loadable when an image fails to load', async () => {
      task = new shaka.ads.InterstitialPreloadTask(
          () => createFakePlayer(Promise.resolve(null)),
          interstitial({
            uri: brokenUri,
            mimeType: 'image/png',
          }));

      expect(await task.isLoadable()).toBe(false);
    });

    it('stops loading the images when released', () => {
      task = new shaka.ads.InterstitialPreloadTask(
          () => createFakePlayer(Promise.resolve(null)),
          interstitial({
            uri: imageUri,
            mimeType: 'image/png',
            background: 'url("' + imageUri + '")',
          }));
      const images = createdImages();
      task.release();

      expect(images.length).toBe(2);
      expect(images.map((image) => image.hasAttribute('src')))
          .toEqual([false, false]);
      expect(task.takeImage(imageUri)).toBeNull();
    });

    it('keeps a taken image when released', () => {
      task = new shaka.ads.InterstitialPreloadTask(
          () => createFakePlayer(Promise.resolve(null)),
          interstitial({
            uri: imageUri,
            mimeType: 'image/png',
          }));
      const image = task.takeImage(imageUri);
      task.release();

      expect(image.getAttribute('src')).toBe(imageUri);
    });

    it('preloads the image of the background with the media', async () => {
      const player = createFakePlayer(
          Promise.resolve(createFakePreloadManager()));
      task = new shaka.ads.InterstitialPreloadTask(
          () => player, interstitial({
            background: 'center / cover url("' + imageUri + '")',
          }));
      await shaka.test.Util.shortDelay();

      expect(preloadedUris()).toEqual([imageUri]);
      expect(player.preload).toHaveBeenCalled();
      // The interstitial is not an image.
      expect(task.takeImage(fakeUri)).toBeNull();
    });

    it('preloads the images of every layout', () => {
      const otherUri = 'data:image/svg+xml,' + encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg"/>');
      const LayoutRenderer = shaka.ads.LayoutRenderer;
      const slot = shaka.ads.Utils.createInterstitial({
        layouts: [
          LayoutRenderer.createLayout(false, {
            uri: fakeUri,
            mimeType: fakeMimeType,
          }),
          LayoutRenderer.createLayout(false, {
            uri: imageUri,
            mimeType: 'image/png',
          }),
          LayoutRenderer.createLayout(false, {
            uri: otherUri,
            mimeType: 'image/svg+xml',
          }),
        ],
      });
      const getPlayer = jasmine.createSpy('getPlayer');
      task = new shaka.ads.InterstitialPreloadTask(
          shaka.test.Util.spyFunc(getPlayer), slot);

      expect(preloadedUris()).toEqual([imageUri, otherUri]);
      // A slot without its own media has nothing else to preload.
      expect(getPlayer).not.toHaveBeenCalled();
      expect(task.takeImage(otherUri)).toBe(createdImages()[1]);
    });
  });
});
