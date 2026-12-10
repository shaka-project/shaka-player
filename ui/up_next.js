/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ui.UpNext');

goog.require('shaka.ads.Utils');
goog.require('shaka.ui.Element');
goog.require('shaka.ui.Locales');
goog.require('shaka.ui.Utils');
goog.require('shaka.util.Dom');
goog.require('shaka.util.Timer');
goog.requireType('shaka.ui.Controls');


/**
 * Shows the next item of the queue while the queue waits
 * <code>queue.autoPlayNextDelay</code> seconds to play it, with a countdown
 * and buttons to cancel it or to play the next item right away.
 *
 * @extends {shaka.ui.Element}
 * @final
 */
shaka.ui.UpNext = class extends shaka.ui.Element {
  /**
   * @param {!HTMLElement} parent
   * @param {!shaka.ui.Controls} controls
   */
  constructor(parent, controls) {
    super(parent, controls);

    /** @private {?shaka.extern.IQueueManager} */
    this.queueManager_ = this.controls.getQueueManager();

    /** @private {!HTMLElement} */
    this.videoContainer_ = this.controls.getVideoContainer();

    /**
     * The index of the item shown, or -1 while hidden.
     * @private {number}
     */
    this.itemIndex_ = -1;

    /** @private {number} */
    this.delay_ = 0;

    /**
     * When the queue plays the next item, in milliseconds.
     * @private {number}
     */
    this.deadline_ = 0;

    /**
     * The URL of a poster that failed to load.
     * @private {string}
     */
    this.failedPoster_ = '';

    /**
     * Whether this element set queue.autoPlayNextDelay, to give the user time
     * to cancel.
     * @private {boolean}
     */
    this.setDelay_ = false;

    /**
     * Updates the countdown, and the layout for the size of the player.
     * @private {?shaka.util.Timer}
     */
    this.countdownTimer_ = new shaka.util.Timer(() => {
      this.updateLayout_();
      this.updateCountdown_();
    });

    const UpNext = shaka.ui.UpNext;
    const Dom = shaka.util.Dom;

    /** @private {!HTMLElement} */
    this.container_ = UpNext.add_(this.parent, 'shaka-up-next');
    // Clicks and taps on it do not play or pause the presentation.
    this.container_.classList.add('shaka-no-propagation');
    this.container_.setAttribute('role', 'dialog');
    shaka.ui.Utils.setDisplay(this.container_, false);

    const box = UpNext.add_(this.container_, 'shaka-up-next-box');

    /** @private {!HTMLElement} */
    this.heading_ = UpNext.add_(box, 'shaka-up-next-heading');
    this.heading_.id = 'shaka-up-next-heading-' + UpNext.nextId_++;
    this.container_.setAttribute('aria-labelledby', this.heading_.id);

    /**
     * The number of seconds left, within the heading.
     * @private {!HTMLElement}
     */
    this.seconds_ = Dom.createHTMLElement('span');

    const item = UpNext.add_(box, 'shaka-up-next-item');

    /** @private {!HTMLElement} */
    this.thumb_ = UpNext.add_(item, 'shaka-up-next-thumb');

    /** @private {!HTMLImageElement} */
    this.poster_ = /** @type {!HTMLImageElement} */ (
      UpNext.add_(this.thumb_, '', Dom.createHTMLElement('img')));
    this.poster_.alt = '';
    this.poster_.draggable = false;

    const text = UpNext.add_(item, 'shaka-up-next-text');

    /** @private {!HTMLElement} */
    this.title_ = UpNext.add_(text, 'shaka-up-next-title');

    /** @private {!HTMLElement} */
    this.position_ = UpNext.add_(text, 'shaka-up-next-position');
    // "2 / 3" reads left to right in right-to-left languages too.
    this.position_.dir = 'ltr';

    const buttons = UpNext.add_(box, 'shaka-up-next-buttons');

    /** @private {!HTMLButtonElement} */
    this.cancelButton_ = /** @type {!HTMLButtonElement} */ (
      UpNext.add_(buttons, 'shaka-up-next-cancel', Dom.createButton()));

    /** @private {!HTMLButtonElement} */
    this.playButton_ = /** @type {!HTMLButtonElement} */ (
      UpNext.add_(buttons, 'shaka-up-next-play', Dom.createButton()));

    /**
     * Fills the play button as the countdown runs.
     * @private {!HTMLElement}
     */
    this.progress_ = UpNext.add_(this.playButton_, 'shaka-up-next-progress',
        Dom.createHTMLElement('span'));

    /** @private {!HTMLElement} */
    this.playLabel_ = UpNext.add_(this.playButton_, '',
        Dom.createHTMLElement('span'));

    // Below the top and bottom controls, so that they stay on top of it.
    const topControls =
        this.parent.getElementsByClassName('shaka-top-controls')[0] ||
        this.parent.getElementsByClassName('shaka-bottom-controls')[0];
    if (topControls) {
      this.parent.insertBefore(this.container_, topControls);
    }

    if (!this.queueManager_) {
      return;
    }

    // Without a delay there is nothing to show.  This also restores it after
    // resetConfiguration(), which the queue calls for items with a config.
    this.applyDefaultDelay_();
    this.eventManager.listen(this.player, 'configurationchanged', () => {
      this.applyDefaultDelay_();
    });

    this.eventManager.listen(this.queueManager_, 'autoplaynextscheduled',
        (event) => {
          this.show_(
              /** @type {number} */ (event['itemIndex']),
              /** @type {number} */ (event['delay']));
        });
    this.eventManager.listenMulti(this.queueManager_, [
      'autoplaynextcancelled',
      'currentitemchanged',
    ], () => this.hide_());

    this.eventManager.listen(this.cancelButton_, 'click', () => {
      this.queueManager_.cancelAutoPlayNext();
    });
    this.eventManager.listen(this.playButton_, 'click', () => {
      if (this.itemIndex_ >= 0) {
        this.queueManager_.playItem(this.itemIndex_).catch(() => {});
      }
    });
    this.eventManager.listen(this.container_, 'keydown', (e) => {
      const event = /** @type {!KeyboardEvent} */ (e);
      if (event.key == 'Escape') {
        event.preventDefault();
        this.queueManager_.cancelAutoPlayNext();
      }
    });

    // A poster that fails to load leaves the title alone.
    this.eventManager.listen(this.poster_, 'error', () => {
      this.failedPoster_ = this.poster_.getAttribute('src') || '';
      if (this.itemIndex_ >= 0) {
        this.updateItem_();
      }
    });

    // Linear ads take the whole player.
    this.eventManager.listen(this.adManager, shaka.ads.Utils.AD_STARTED,
        () => this.updateDisplay_());
    this.eventManager.listen(this.adManager, shaka.ads.Utils.AD_STOPPED,
        () => this.updateDisplay_());

    this.updateLocalizedStrings();
  }

  /** @override */
  release() {
    this.hide_();
    // Unless the app changed it, unset it again, so that the queue advances
    // immediately, as without the UI.  Stop listening first, or the change
    // would be undone.
    this.eventManager.removeAll();
    const UpNext = shaka.ui.UpNext;
    if (this.setDelay_ && this.getDelay_() == UpNext.DEFAULT_DELAY_) {
      this.player.configure('queue.autoPlayNextDelay', NaN);
    }
    this.countdownTimer_.stop();
    this.countdownTimer_ = null;
    this.container_.remove();
    super.release();
  }

  /** @override */
  updateLocalizedStrings() {
    const LocIds = shaka.ui.Locales.Ids;
    this.cancelButton_.textContent = this.localization.resolve(LocIds.CANCEL);
    this.playLabel_.textContent = this.localization.resolve(LocIds.PLAY_NOW);

    // "Up next in [SECONDS]", with the number stressed.
    shaka.util.Dom.removeAllChildren(this.heading_);
    const parts =
        this.localization.resolve(LocIds.UP_NEXT).split('[SECONDS]');
    const doc = this.heading_.ownerDocument;
    // Not append(), which Chrome 38 lacks.
    this.heading_.appendChild(doc.createTextNode(parts[0]));
    this.heading_.appendChild(this.seconds_);
    this.heading_.appendChild(doc.createTextNode(parts[1] || ''));

    if (this.itemIndex_ >= 0) {
      this.updateItem_();
    }
  }

  /**
   * @return {number}
   * @private
   */
  getDelay_() {
    return this.player.getConfiguration().queue.autoPlayNextDelay;
  }

  /**
   * Sets queue.autoPlayNextDelay to the default of the UI while it is unset
   * (NaN).  Apps keep any value they set, 0 included.
   *
   * @private
   */
  applyDefaultDelay_() {
    if (isNaN(this.getDelay_())) {
      this.setDelay_ = true;
      this.player.configure(
          'queue.autoPlayNextDelay', shaka.ui.UpNext.DEFAULT_DELAY_);
    }
  }

  /**
   * @param {number} itemIndex
   * @param {number} delay
   * @private
   */
  show_(itemIndex, delay) {
    this.itemIndex_ = itemIndex;
    this.delay_ = delay;
    this.deadline_ = Date.now() + delay * 1000;

    this.updateItem_();
    this.parent.classList.add('shaka-up-next-shown');
    this.updateDisplay_();
    this.countdownTimer_.tickNow();
    this.countdownTimer_.tickEvery(/* seconds= */ 0.25);

    // Do not take the focus from the rest of the page.
    const doc = this.videoContainer_.ownerDocument;
    const activeElement = doc.activeElement;
    if (!activeElement || activeElement == doc.body ||
        this.videoContainer_.contains(activeElement)) {
      this.playButton_.focus();
    }
  }

  /** @private */
  hide_() {
    if (this.itemIndex_ < 0) {
      return;
    }
    this.itemIndex_ = -1;
    this.countdownTimer_?.stop();

    const hadFocus = this.container_.contains(
        this.videoContainer_.ownerDocument.activeElement);
    this.parent.classList.remove('shaka-up-next-shown');
    this.updateDisplay_();
    // The keyboard shortcuts work while the player has the focus.
    if (hadFocus) {
      this.videoContainer_.focus();
    }
  }

  /** @private */
  updateDisplay_() {
    const isLinearAd = this.ad != null && this.ad.isLinear();
    shaka.ui.Utils.setDisplay(
        this.container_, this.itemIndex_ >= 0 && !isLinearAd);
  }

  /**
   * Fills in the item to play.  Every field is optional: the countdown is
   * shown anyway, because the queue plays the item anyway.
   *
   * @private
   */
  updateItem_() {
    const items = this.queueManager_.getItems();
    const item = items[this.itemIndex_];
    const metadata = item ? item.metadata : null;
    const title = metadata ? metadata['title'] : '';
    let poster = metadata ? metadata['poster'] : '';
    if (poster == this.failedPoster_) {
      poster = '';
    }

    this.container_.classList.toggle('shaka-up-next-no-thumb', !poster);
    if (poster) {
      if (this.poster_.getAttribute('src') != poster) {
        this.poster_.src = poster;
      }
    } else {
      this.poster_.removeAttribute('src');
    }

    // Without a title or a poster, only the position is left.
    shaka.ui.Utils.setDisplay(this.title_, Boolean(title || poster));
    this.title_.textContent = title ||
        this.localization.resolve(shaka.ui.Locales.Ids.SKIP_NEXT);
    this.position_.textContent = (this.itemIndex_ + 1) + ' / ' + items.length;
  }

  /** @private */
  updateCountdown_() {
    const remaining = Math.max(0, this.deadline_ - Date.now()) / 1000;
    this.seconds_.textContent = String(Math.ceil(remaining));
    const done = this.delay_ > 0 ? 1 - remaining / this.delay_ : 1;
    this.progress_.style.width = (done * 100) + '%';
  }

  /**
   * Picks a layout for the size of the player, which can be small on a large
   * screen, and can change while shown.
   *
   * @private
   */
  updateLayout_() {
    const width = this.videoContainer_.clientWidth;
    const height = this.videoContainer_.clientHeight;
    this.container_.classList.toggle('shaka-up-next-small',
        width < 560 || height < 400);
    this.container_.classList.toggle('shaka-up-next-tiny',
        width < 420 || height < 240);

    // Keep the box above the bottom controls, which stay usable.
    const bottomControls = /** @type {HTMLElement} */ (
      this.parent.getElementsByClassName('shaka-bottom-controls')[0]);
    this.container_.style.paddingBottom =
        bottomControls ? bottomControls.offsetHeight + 'px' : '';
  }
};


/**
 * Creates an element in |parent|.
 *
 * @param {?HTMLElement} parent
 * @param {string} className
 * @param {!HTMLElement=} element A new div by default.
 * @return {!HTMLElement}
 * @private
 */
shaka.ui.UpNext.add_ = (parent, className,
    element = shaka.util.Dom.createHTMLElement('div')) => {
  if (className) {
    element.classList.add(className);
  }
  parent.appendChild(element);
  return element;
};


/**
 * The time to cancel the next item, in seconds, unless the app sets another
 * one.
 *
 * @const {number}
 * @private
 */
shaka.ui.UpNext.DEFAULT_DELAY_ = 10;


/**
 * Makes the id of each heading unique, for several players in a page.
 *
 * @private {number}
 */
shaka.ui.UpNext.nextId_ = 0;
