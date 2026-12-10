/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('QueueManager', () => {
  /** @type {!HTMLVideoElement} */
  let video;
  /** @type {!shaka.Player} */
  let player;
  /** @type {shaka.extern.IQueueManager} */
  let queueManager;

  const resolveUri = (uri) => {
    return new URL(uri, location.href).toString();
  };

  /** @type {shaka.extern.QueueItem} */
  const queueItem = {
    manifestUri: resolveUri('/base/test/test/assets/small.mp4'),
    preloadManager: null,
    startTime: null,
    mimeType: null,
    config: null,
    extraText: [
      {
        uri: resolveUri('/base/test/test/assets/text-clip.vtt'),
        language: 'en',
        kind: 'subtitles',
      },
    ],
    extraThumbnail: [
      resolveUri('/base/test/test/assets/thumbnails.vtt'),
    ],
    extraChapter: [
      {
        uri: resolveUri('/base/test/test/assets/chapters.srt'),
        language: 'en',
      },
    ],
    metadata: null,
  };

  /** @type {shaka.extern.QueueItem} */
  const queueItem2 = {
    manifestUri: resolveUri('/base/test/test/assets/small.mp4'),
    preloadManager: null,
    startTime: null,
    mimeType: null,
    config: null,
    extraText: null,
    extraThumbnail: null,
    extraChapter: null,
    metadata: null,
  };

  beforeEach(async () => {
    video = shaka.test.UiUtils.createVideoElement();
    document.body.appendChild(video);
    player = new shaka.Player();
    await player.attach(video, /* initializeMediaSource= */ false);
    queueManager = player.getQueueManager();
    expect(queueManager instanceof shaka.queue.QueueManager).toBe(true);

    const config = shaka.util.PlayerConfiguration.createDefault().queue;
    queueManager.configure(config);
  });

  afterEach(async () => {
    await queueManager.removeAllItems();
    await player.destroy();
    document.body.removeChild(video);
  });

  it('fire itemsInserted', () => {
    const itemsInserted = jasmine.createSpy('itemsInserted');
    queueManager.addEventListener(
        shaka.util.FakeEvent.EventName.ItemsInserted,
        shaka.test.Util.spyFunc(itemsInserted));
    queueManager.insertItems([queueItem]);
    expect(itemsInserted).toHaveBeenCalledTimes(1);
    queueManager.insertItems([queueItem]);
    expect(itemsInserted).toHaveBeenCalledTimes(2);
    queueManager.insertItems([queueItem, queueItem, queueItem]);
    expect(itemsInserted).toHaveBeenCalledTimes(3);
  });

  it('fire itemsRemoved', () => {
    const itemsRemoved = jasmine.createSpy('itemsRemoved');
    queueManager.addEventListener(
        shaka.util.FakeEvent.EventName.ItemsRemoved,
        shaka.test.Util.spyFunc(itemsRemoved));
    queueManager.insertItems([queueItem]);
    queueManager.removeAllItems();
    expect(itemsRemoved).toHaveBeenCalledTimes(1);
  });

  it('getItems', () => {
    queueManager.insertItems([queueItem]);
    expect(queueManager.getItems().length).toBe(1);
    queueManager.insertItems([queueItem, queueItem]);
    expect(queueManager.getItems().length).toBe(3);
    queueManager.removeAllItems();
    expect(queueManager.getItems().length).toBe(0);
  });

  it('not return anything if not using', () => {
    expect(queueManager.getCurrentItem()).toBeNull();
    expect(queueManager.getCurrentItemIndex()).toBe(-1);
  });

  it('not return anything if not playing', () => {
    queueManager.insertItems([queueItem]);
    expect(queueManager.getCurrentItem()).toBeNull();
    expect(queueManager.getCurrentItemIndex()).toBe(-1);
  });

  it('playItem throws if index out of bounds', async () => {
    const expectedError = shaka.test.Util.jasmineError(new shaka.util.Error(
        shaka.util.Error.Severity.CRITICAL,
        shaka.util.Error.Category.PLAYER,
        shaka.util.Error.Code.QUEUE_INDEX_OUT_OF_BOUNDS));
    queueManager.insertItems([queueItem]);
    await expectAsync(queueManager.playItem(-1))
        .toBeRejectedWith(expectedError);
    await expectAsync(queueManager.playItem(10))
        .toBeRejectedWith(expectedError);
  });

  // eslint-disable-next-line @stylistic/max-len
  it('playItem sets currentItemIndex and fires CurrentItemChanged', async () => {
    const spy = jasmine.createSpy('currentChanged');
    queueManager.addEventListener(
        shaka.util.FakeEvent.EventName.CurrentItemChanged,
        shaka.test.Util.spyFunc(spy));

    queueManager.insertItems([queueItem, queueItem2]);
    await queueManager.playItem(0);

    expect(queueManager.getCurrentItemIndex()).toBe(0);
    expect(queueManager.getCurrentItem()).toEqual(queueItem);
    expect(spy).toHaveBeenCalled();

    await queueManager.playItem(1);
    expect(queueManager.getCurrentItemIndex()).toBe(1);
    expect(queueManager.getCurrentItem()).toEqual(queueItem2);
  });

  it('preloads next item when close to end', async () => {
    queueManager.insertItems([queueItem, queueItem2]);
    await queueManager.playItem(0);

    const fakePreloadManager = {
      isDestroyed: () => false,
      destroy: async () => {},
    };

    const preloadSpy =
        spyOn(player, 'preload').and.callFake(() => fakePreloadManager);

    video.currentTime = 9;
    spyOn(player, 'seekRange').and.returnValue({start: 0, end: 10});

    video.dispatchEvent(new Event('timeupdate'));
    await shaka.test.Util.shortDelay();

    expect(preloadSpy).toHaveBeenCalledWith(
        queueItem2.manifestUri, null, null, null, true);
  });

  it('cleans up previous preload when playing next item', async () => {
    queueManager.insertItems([queueItem, queueItem2]);
    const config = queueManager.getConfiguration();
    config.preloadPrevItem = true;
    queueManager.configure(config);

    spyOn(player, 'getLoadMode')
        .and.returnValue(shaka.Player.LoadMode.MEDIA_SOURCE);

    const fakePreloadManager = {
      destroy: async () => {},
      isDestroyed: () => false,
    };

    const unloadSpy = spyOn(player, 'unloadAndSavePreload')
        .and.returnValue(Promise.resolve(fakePreloadManager));

    await queueManager.playItem(0);
    await queueManager.playItem(1);

    expect(unloadSpy).toHaveBeenCalled();
  });

  // eslint-disable-next-line @stylistic/max-len
  it('does not clean up previous preload when preloadPrevItem is false', async () => {
    queueManager.insertItems([queueItem, queueItem2]);
    const config = queueManager.getConfiguration();
    config.preloadPrevItem = false;
    queueManager.configure(config);

    const unloadSpy = spyOn(player, 'unloadAndSavePreload')
        .and.returnValue(Promise.resolve({
          destroy: async () => {},
          isDestroyed: () => false,
        }));

    await queueManager.playItem(0);
    await queueManager.playItem(1);

    expect(unloadSpy).not.toHaveBeenCalled();
    expect(queueManager.getCurrentItemIndex()).toBe(1);
    expect(queueManager.getCurrentItem()).toEqual(queueItem2);
  });

  it('SINGLE mode repeats current item', async () => {
    queueManager.insertItems([queueItem]);
    const config = queueManager.getConfiguration();
    config.repeatMode = shaka.config.RepeatMode.SINGLE;
    queueManager.configure(config);

    await queueManager.playItem(0);
    video.currentTime = 10;

    const playSpy = spyOn(video, 'play').and.callThrough();

    player.dispatchEvent(new shaka.util.FakeEvent('complete'));

    expect(video.currentTime).toBe(0);
    expect(playSpy).toHaveBeenCalled();
  });

  it('ALL mode moves to next item', async () => {
    queueManager.insertItems([queueItem, queueItem2]);
    const config = queueManager.getConfiguration();
    config.repeatMode = shaka.config.RepeatMode.ALL;
    queueManager.configure(config);

    await queueManager.playItem(0);
    player.dispatchEvent(new shaka.util.FakeEvent('complete'));

    await shaka.test.Util.shortDelay();

    expect(queueManager.getCurrentItemIndex()).toBe(1);
    expect(queueManager.getCurrentItem()).toEqual(queueItem2);
  });

  it('ALL mode repeats single item if length=1', async () => {
    queueManager.insertItems([queueItem]);
    const config = queueManager.getConfiguration();
    config.repeatMode = shaka.config.RepeatMode.ALL;
    queueManager.configure(config);

    await queueManager.playItem(0);
    video.currentTime = 10;

    const playSpy = spyOn(video, 'play').and.callThrough();
    player.dispatchEvent(new shaka.util.FakeEvent('complete'));

    expect(video.currentTime).toBe(0);
    expect(playSpy).toHaveBeenCalled();
  });

  it('does not repeat when repeatMode is OFF', async () => {
    queueManager.insertItems([queueItem, queueItem2]);
    const config = queueManager.getConfiguration();
    config.repeatMode = shaka.config.RepeatMode.OFF;
    queueManager.configure(config);

    await queueManager.playItem(queueManager.getItems().length - 1);

    const initialIndex = queueManager.getCurrentItemIndex();
    const initialItem = queueManager.getCurrentItem();
    video.currentTime = 5;

    const playSpy = spyOn(video, 'play').and.callThrough();

    player.dispatchEvent(new shaka.util.FakeEvent('complete'));

    await shaka.test.Util.shortDelay();

    expect(queueManager.getCurrentItemIndex()).toBe(initialIndex);
    expect(queueManager.getCurrentItem()).toEqual(initialItem);
    expect(video.currentTime).toBe(5);
    expect(playSpy).not.toHaveBeenCalled();
  });

  describe('autoPlayNextDelay', () => {
    /** @type {!jasmine.Spy} */
    let scheduledSpy;
    /** @type {!jasmine.Spy} */
    let cancelledSpy;

    beforeEach(async () => {
      scheduledSpy = jasmine.createSpy('autoPlayNextScheduled');
      cancelledSpy = jasmine.createSpy('autoPlayNextCancelled');
      queueManager.addEventListener(
          shaka.util.FakeEvent.EventName.AutoPlayNextScheduled,
          shaka.test.Util.spyFunc(scheduledSpy));
      queueManager.addEventListener(
          shaka.util.FakeEvent.EventName.AutoPlayNextCancelled,
          shaka.test.Util.spyFunc(cancelledSpy));

      queueManager.insertItems([queueItem, queueItem2]);
      const config = queueManager.getConfiguration();
      config.autoPlayNextDelay = 0.2;
      queueManager.configure(config);
      await queueManager.playItem(0);
    });

    it('waits before moving to the next item', async () => {
      player.dispatchEvent(new shaka.util.FakeEvent('complete'));

      expect(scheduledSpy).toHaveBeenCalledTimes(1);
      const event = scheduledSpy.calls.argsFor(0)[0];
      expect(event['itemIndex']).toBe(1);
      expect(event['delay']).toBe(0.2);

      await shaka.test.Util.shortDelay();
      expect(queueManager.getCurrentItemIndex()).toBe(0);

      await shaka.test.Util.delay(0.4);
      expect(queueManager.getCurrentItemIndex()).toBe(1);
      expect(cancelledSpy).not.toHaveBeenCalled();
    });

    it('does not move when cancelled', async () => {
      player.dispatchEvent(new shaka.util.FakeEvent('complete'));
      queueManager.cancelAutoPlayNext();
      expect(cancelledSpy).toHaveBeenCalledTimes(1);

      // Nothing is pending anymore.
      queueManager.cancelAutoPlayNext();
      expect(cancelledSpy).toHaveBeenCalledTimes(1);

      await shaka.test.Util.delay(0.4);
      expect(queueManager.getCurrentItemIndex()).toBe(0);
    });

    it('can be cancelled from the scheduled event', async () => {
      scheduledSpy.and.callFake(() => queueManager.cancelAutoPlayNext());
      player.dispatchEvent(new shaka.util.FakeEvent('complete'));
      expect(cancelledSpy).toHaveBeenCalledTimes(1);

      await shaka.test.Util.delay(0.4);
      expect(queueManager.getCurrentItemIndex()).toBe(0);
    });

    it('is cancelled by seeking', async () => {
      player.dispatchEvent(new shaka.util.FakeEvent('complete'));
      video.dispatchEvent(new Event('seeking'));
      expect(cancelledSpy).toHaveBeenCalledTimes(1);

      await shaka.test.Util.delay(0.4);
      expect(queueManager.getCurrentItemIndex()).toBe(0);
    });

    it('is cancelled by turning off autoPlayNext', async () => {
      player.dispatchEvent(new shaka.util.FakeEvent('complete'));
      const config = queueManager.getConfiguration();
      config.autoPlayNext = false;
      queueManager.configure(config);
      expect(cancelledSpy).toHaveBeenCalledTimes(1);

      await shaka.test.Util.delay(0.4);
      expect(queueManager.getCurrentItemIndex()).toBe(0);
    });

    it('is cancelled by removeAllItems', async () => {
      player.dispatchEvent(new shaka.util.FakeEvent('complete'));
      await queueManager.removeAllItems();
      expect(cancelledSpy).toHaveBeenCalledTimes(1);

      await shaka.test.Util.delay(0.4);
      expect(queueManager.getCurrentItemIndex()).toBe(-1);
    });

    it('is cancelled by playing another item', async () => {
      player.dispatchEvent(new shaka.util.FakeEvent('complete'));
      await queueManager.playItem(0);
      expect(cancelledSpy).toHaveBeenCalledTimes(1);

      await shaka.test.Util.delay(0.4);
      expect(queueManager.getCurrentItemIndex()).toBe(0);
    });

    it('is completed early by playing the next item', async () => {
      player.dispatchEvent(new shaka.util.FakeEvent('complete'));
      const playItemSpy = spyOn(queueManager, 'playItem').and.callThrough();
      await queueManager.playItem(1);
      expect(queueManager.getCurrentItemIndex()).toBe(1);

      await shaka.test.Util.delay(0.4);
      // The timer does not play the item again.
      expect(playItemSpy).toHaveBeenCalledTimes(1);
      expect(cancelledSpy).not.toHaveBeenCalled();
    });

    it('does not delay repeating the current item', () => {
      const config = queueManager.getConfiguration();
      config.repeatMode = shaka.config.RepeatMode.SINGLE;
      queueManager.configure(config);
      video.currentTime = 10;
      const playSpy = spyOn(video, 'play').and.callThrough();

      player.dispatchEvent(new shaka.util.FakeEvent('complete'));

      expect(scheduledSpy).not.toHaveBeenCalled();
      expect(video.currentTime).toBe(0);
      expect(playSpy).toHaveBeenCalled();
    });

    it('advances immediately when it is 0', async () => {
      const config = queueManager.getConfiguration();
      config.autoPlayNextDelay = 0;
      queueManager.configure(config);

      player.dispatchEvent(new shaka.util.FakeEvent('complete'));
      await shaka.test.Util.shortDelay();

      expect(scheduledSpy).not.toHaveBeenCalled();
      expect(queueManager.getCurrentItemIndex()).toBe(1);
    });

    it('advances immediately when it is unset', async () => {
      const config = queueManager.getConfiguration();
      config.autoPlayNextDelay = NaN;
      queueManager.configure(config);

      player.dispatchEvent(new shaka.util.FakeEvent('complete'));
      await shaka.test.Util.shortDelay();

      expect(scheduledSpy).not.toHaveBeenCalled();
      expect(queueManager.getCurrentItemIndex()).toBe(1);
    });
  });

  it('adds text, thumbnail, and chapter tracks', async () => {
    queueManager.insertItems([queueItem, queueItem2]);
    await queueManager.playItem(0);

    expect(player.getTextTracks().length).toBe(1);
    expect(player.getImageTracks().length).toBe(1);

    const BrowserEngine = shaka.device.IDevice.BrowserEngine;
    if (deviceDetected.getBrowserEngine() === BrowserEngine.WEBKIT) {
      expect(player.getChaptersTracks().length).toBeGreaterThanOrEqual(1);
    } else {
      expect(player.getChaptersTracks().length).toBe(1);
    }

    await queueManager.playItem(1);

    expect(player.getTextTracks().length).toBe(0);
    expect(player.getImageTracks().length).toBe(0);

    if (deviceDetected.getBrowserEngine() === BrowserEngine.WEBKIT) {
      expect(player.getChaptersTracks().length).toBeGreaterThanOrEqual(0);
    } else {
      expect(player.getChaptersTracks().length).toBe(0);
    }
  });

  it('loads items from M3U playlist', async () => {
    const playlist = [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="ch1" tvg-name="Channel 1",Channel 1 Display',
      resolveUri('/base/test/test/assets/small.mp4'),
      '#EXTINF:-1 tvg-id="ch2" tvg-name="Channel 2",Channel 2 Display',
      resolveUri('/base/test/test/assets/small.mp4'),
    ].join('\n');

    const dataUri = 'data:application/x-mpegURL;charset=utf-8,' +
        encodeURIComponent(playlist);

    await queueManager.loadFromM3uPlaylist(dataUri);

    const items = queueManager.getItems();

    expect(items.length).toBe(2);

    expect(items[0].manifestUri)
        .toBe(resolveUri('/base/test/test/assets/small.mp4'));
    expect(items[0].metadata.title).toBe('Channel 1');
    expect(items[0].metadata['tvg-id']).toBe('ch1');

    expect(items[1].metadata.title).toBe('Channel 2');
  });

  it('loads and plays first item from M3U playlist', async () => {
    const playlist = [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="ch1" tvg-name="Channel 1",Channel 1 Display',
      resolveUri('/base/test/test/assets/small.mp4'),
    ].join('\n');

    const dataUri =
        'data:application/x-mpegURL;charset=utf-8,' +
        encodeURIComponent(playlist);

    await queueManager.loadFromM3uPlaylist(dataUri, true);

    expect(queueManager.getCurrentItemIndex()).toBe(0);

    const currentItem = queueManager.getCurrentItem();

    expect(currentItem).not.toBeNull();
    expect(currentItem.manifestUri)
        .toBe(resolveUri('/base/test/test/assets/small.mp4'));
  });

  it('skips duplicated channels by tvg-id', async () => {
    const playlist = [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="dup" tvg-name="Channel 1",Channel 1',
      resolveUri('/base/test/test/assets/small.mp4'),
      '#EXTINF:-1 tvg-id="dup" tvg-name="Channel 1.1",Channel 1.1',
      resolveUri('/base/test/test/assets/small.mp4'),
      '#EXTINF:-1 tvg-id="dup" tvg-name="Channel 1.2",Channel 1.2',
      resolveUri('/base/test/test/assets/small.mp4'),
    ].join('\n');

    const dataUri =
        'data:application/x-mpegURL;charset=utf-8,' +
        encodeURIComponent(playlist);

    await queueManager.loadFromM3uPlaylist(dataUri);

    const items = queueManager.getItems();

    expect(items.length).toBe(1);
    expect(items[0].metadata.title).toBe('Channel 1');
  });
});
