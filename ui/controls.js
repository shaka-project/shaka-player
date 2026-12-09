/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ui.Controls');
goog.provide('shaka.ui.ControlsPanel');

goog.require('goog.asserts');
goog.require('shaka.ads.Utils');
goog.require('shaka.cast.CastProxy');
goog.require('shaka.Deprecate');
goog.require('shaka.device.DeviceFactory');
goog.require('shaka.device.IDevice');
goog.require('shaka.log');
goog.require('shaka.ui.AdInfo');
goog.require('shaka.ui.ContextMenu');
goog.require('shaka.ui.Enums');
goog.require('shaka.ui.Icon');
goog.require('shaka.ui.HiddenFastForwardButton');
goog.require('shaka.ui.HiddenRewindButton');
goog.require('shaka.ui.HoldToSpeedUp');
goog.require('shaka.ui.Locales');
goog.require('shaka.ui.Localization');
goog.require('shaka.ui.MediaSession');
goog.require('shaka.ui.SeekBar');
goog.require('shaka.ui.SkipAdButton');
goog.require('shaka.ui.TextStylePreview');
goog.require('shaka.ui.UpNext');
goog.require('shaka.ui.Utils');
goog.require('shaka.ui.VRManager');
goog.require('shaka.ui.VRPad');
goog.require('shaka.util.ArrayUtils');
goog.require('shaka.util.Dom');
goog.require('shaka.util.EventManager');
goog.require('shaka.util.FakeEvent');
goog.require('shaka.util.FakeEventTarget');
goog.require('shaka.util.IDestroyable');
goog.require('shaka.util.LanguageUtils');
goog.require('shaka.util.Timer');
goog.require('shaka.util.Functional');

goog.requireType('shaka.Player');
goog.requireType('shaka.cast.CastReceiver');


/**
 * @event shaka.ui.Controls.CastStatusChangedEvent
 * @description Fired upon receiving a 'caststatuschanged' event from
 *    the cast proxy.
 * @property {string} type
 *   'caststatuschanged'
 * @property {boolean} newStatus
 *  The new status of the application. True for 'is casting' and
 *  false otherwise.
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls.SubMenuOpenEvent
 * @description Fired when one of the overflow submenus is opened
 *    (e. g. language/resolution/subtitle selection).
 * @property {string} type
 *   'submenuopen'
 * @property {HTMLElement} container
 *   The element holding the submenu: the overflow menu, the context menu, or
 *   the submenu of a menu group.  Only the elements in this container are
 *   affected.  Not set when every submenu is affected.
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls.SubMenuCloseEvent
 * @description Fired when one of the overflow submenus is closed
 *    (e. g. language/resolution/subtitle selection).
 * @property {string} type
 *   'submenuclose'
 * @property {HTMLElement} container
 *   The element holding the submenu: the overflow menu, the context menu, or
 *   the submenu of a menu group.  Only the elements in this container are
 *   affected.  Not set when every submenu is affected.
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls.CaptionSelectionUpdatedEvent
 * @description Fired when the captions/subtitles menu has finished updating.
 * @property {string} type
 *   'captionselectionupdated'
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls.ResolutionSelectionUpdatedEvent
 * @description Fired when the resolution menu has finished updating.
 * @property {string} type
 *   'resolutionselectionupdated'
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls.LanguageSelectionUpdatedEvent
 * @description Fired when the audio language menu has finished updating.
 * @property {string} type
 *   'languageselectionupdated'
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls.ErrorEvent
 * @description Fired when something went wrong with the controls.
 * @property {string} type
 *   'error'
 * @property {!shaka.util.Error} detail
 *   An object which contains details on the error.  The error's 'category'
 *   and 'code' properties will identify the specific error that occurred.
 *   In an uncompiled build, you can also use the 'message' and 'stack'
 *   properties to debug.
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls.TimeAndSeekRangeUpdatedEvent
 * @description Fired when the time and seek range elements have finished
 *    updating.
 * @property {string} type
 *   'timeandseekrangeupdated'
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls.UIUpdatedEvent
 * @description Fired after a call to ui.configure() once the UI has finished
 *    updating.
 * @property {string} type
 *   'uiupdated'
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls.ChaptersUpdatedEvent
 * @description Fired when the chapters has finished updating.
 * @property {string} type
 *   'chaptersupdated'
 * @exportDoc
 */


/**
 * A container for custom video controls.
 * @implements {shaka.util.IDestroyable}
 * @export
 */
shaka.ui.Controls = class extends shaka.util.FakeEventTarget {
  /**
   * @param {!shaka.Player} player
   * @param {!HTMLElement} videoContainer
   * @param {!HTMLMediaElement} video
   * @param {?HTMLCanvasElement} vrCanvas
   * @param {shaka.extern.UIConfiguration} config
   */
  constructor(player, videoContainer, video, vrCanvas, config) {
    super();

    /** @private {boolean} */
    this.enabled_ = true;

    /** @private {shaka.extern.UIConfiguration} */
    this.config_ = config;

    /** @private {shaka.cast.CastProxy} */
    this.castProxy_ = new shaka.cast.CastProxy(
        video, player, this.config_.castReceiverAppId,
        this.config_.castAndroidReceiverCompatible);

    /** @private {?shaka.cast.CastReceiver} */
    this.castReceiver_ = null;

    /** @private {boolean} */
    this.castAllowed_ = true;

    /** @private {HTMLMediaElement} */
    this.video_ = this.castProxy_.getVideo();

    /** @private {HTMLMediaElement} */
    this.localVideo_ = video;

    /** @private {shaka.Player} */
    this.player_ = this.castProxy_.getPlayer();

    /** @private {shaka.Player} */
    this.localPlayer_ = player;

    /** @private {!HTMLElement} */
    this.videoContainer_ = videoContainer;

    /** @private {?HTMLCanvasElement} */
    this.vrCanvas_ = vrCanvas;

    /** @private {shaka.extern.IAdManager} */
    this.adManager_ = this.castProxy_.getAdManager();

    /** @private {shaka.extern.IQueueManager} */
    this.queueManager_ = this.player_.getQueueManager();

    this.queueManager_.setCustomPlayer(this.player_);

    /** @private {?shaka.extern.IAd} */
    this.ad_ = this.adManager_.getCurrentAd();

    /** @private {!Array<!shaka.extern.AdCuePoint>} */
    this.adCuePoints_ = [];

    /** @private {!Array<!shaka.extern.Chapter>} */
    this.chapters_ = [];

    /** @private {?shaka.extern.IUISeekBar} */
    this.seekBar_ = null;

    /** @private {boolean} */
    this.isSeeking_ = false;

    /** @private {!Array<!HTMLElement>} */
    this.menus_ = [];

    /** @private {?HTMLElement} */
    this.settingsMenuOpener_ = null;

    /** @private {!Array<!HTMLElement>} */
    this.contextMenus_ = [];

    /** @private {?shaka.extern.TextTrack} */
    this.lastSelectedTextTrack_ = null;

    /**
     * Individual controls which, when hovered or tab-focused, will force the
     * controls to be shown.
     * @private {!Array<!Element>}
     */
    this.showOnHoverControls_ = [];

    /** @private {boolean} */
    this.recentMouseMovement_ = false;

    /**
     * This timer is used to detect when the user has stopped moving the mouse
     * and we should fade out the ui.
     *
     * @private {shaka.util.Timer}
     */
    this.mouseStillTimer_ = new shaka.util.Timer(() => {
      this.onMouseStill_();
    });

    /**
     * This timer is used to delay the fading of the UI.
     *
     * @private {shaka.util.Timer}
     */
    this.fadeControlsTimer_ = new shaka.util.Timer(() => {
      if (this.shouldShowUIAlways_()) {
        return;
      }
      if (this.config_.menuOpenUntilUserClosesIt &&
          this.anySettingsMenusAreOpen()) {
        return;
      }
      const wasShown = this.controlsContainer_.getAttribute('shown') != null;
      this.controlsContainer_.removeAttribute('shown');
      this.dispatchVisibilityEvent_();
      this.computeShakaTextContainerSize_();

      // The hidden controls can still have the focus, and the next key press
      // would then act on a control nobody can see.  Give the focus back to
      // the player instead; the keyboard shortcuts keep working there, and
      // Tab brings the controls back.  Only do it as the controls hide: this
      // timer also fires while they are hidden, and on some platforms (e.g.
      // Chromecast) focus() does not move the focus, so it would be retried
      // every time.
      const activeElement = this.videoContainer_.ownerDocument.activeElement;
      if (wasShown && activeElement &&
          activeElement != this.controlsContainer_ &&
          this.controlsContainer_.contains(activeElement)) {
        this.restoreFocus();
      }

      if (this.contextMenu_) {
        this.contextMenu_.closeMenu();
      }

      // If there's an overflow menu open, keep it this way for a couple of
      // seconds in case a user immediately initiates another mouse move to
      // interact with the menus. If that didn't happen, go ahead and hide
      // the menus.
      this.hideSettingsMenusTimer_.tickAfter(
          /* seconds= */ this.config_.closeMenusDelay);
    });

    /**
     * This timer will be used to hide all settings menus. When the timer ticks
     * it will force all controls to invisible.
     *
     * Rather than calling the callback directly, |Controls| will always call it
     * through the timer to avoid conflicts.
     *
     * @private {shaka.util.Timer}
     */
    this.hideSettingsMenusTimer_ = new shaka.util.Timer(() => {
      const activeElement = this.videoContainer_.ownerDocument.activeElement;
      const focusIsInMenu = this.menus_.some(
          (menu) => menu.contains(activeElement));
      for (const menu of this.menus_) {
        shaka.ui.Utils.setDisplay(menu, /* visible= */ false);
      }
      if (focusIsInMenu) {
        this.restoreFocus(this.settingsMenuOpener_);
      }
      this.dispatchEvent(new shaka.util.FakeEvent('submenuclose'));
      this.hideTextStylePreview();
      if (this.config_.enableTooltips) {
        this.controlsButtonPanel_.classList.add('shaka-tooltips-on');
      }
      if (this.config_.enableTooltips) {
        this.topControlsButtonPanel_.classList.add('shaka-tooltips-on');
        this.bigButtonsContainer_?.classList.add('shaka-tooltips-on');
      }
    });

    /** @private {shaka.util.Timer} */
    this.hideUITimer_ = new shaka.util.Timer(() => {
      this.hideUI();
    });

    /**
     * The element inside the player that lost the focus without handing it to
     * another element.
     * @private {?Element}
     */
    this.lostFocusElement_ = null;

    /**
     * Whether the last user input was a key press, as opposed to the mouse or
     * a touch.
     * @private {boolean}
     */
    this.lastInputWasKeyboard_ = false;

    /**
     * Checks whether the focus was lost because |lostFocusElement_| can no
     * longer have it.  That is only known once the browser has finished
     * moving the focus: a removed element, for example, is only detached
     * after it loses the focus.
     * @private {shaka.util.Timer}
     */
    this.lostFocusTimer_ = new shaka.util.Timer(() => {
      const element = this.lostFocusElement_;
      this.lostFocusElement_ = null;
      const activeElement = this.videoContainer_.ownerDocument.activeElement;
      // If the focus went anywhere else, or if the element can still take it
      // (for example, because the user clicked somewhere else on the page),
      // this was not a lost focus.
      if (!element || (activeElement &&
          activeElement != this.videoContainer_.ownerDocument.body) ||
          shaka.ui.Controls.canTakeFocus_(element)) {
        if (element && !this.videoContainer_.contains(activeElement)) {
          this.leaveKeyboardNavigation_();
        }
        return;
      }
      this.restoreFocus();
    });

    /**
     * True while the space key that this player took is held down.
     * @private {boolean}
     */
    this.spaceKeyHeld_ = false;

    /**
     * True if releasing the space key should pause the presentation, because
     * it was playing when the key was pressed.
     * @private {boolean}
     */
    this.pauseOnSpaceKeyUp_ = false;

    /**
     * This timer is used to regularly update the time and seek range elements
     * so that we are communicating the current state as accurately as possibly.
     *
     * Unlike the other timers, this timer does not "own" the callback because
     * this timer is acting like a heartbeat.
     *
     * @private {shaka.util.Timer}
     */
    this.timeAndSeekRangeTimer_ = new shaka.util.Timer(() => {
      // Suppress timer-based updates if the controls are hidden.
      if (this.isOpaque()) {
        this.updateTimeAndSeekRange_();
        // The bottom controls can change height while they are shown.
        this.computeShakaTextContainerSize_();
      }
    });

    /**
     * Places the text containers as soon as the text displayer adds them,
     * e.g. when the text style preview is shown while the text is disabled.
     * Otherwise they would slide up from the bottom of the video.
     *
     * @private {MutationObserver}
     */
    this.textContainerObserver_ = new MutationObserver((mutations) => {
      const isTextContainer = (node) => node instanceof HTMLElement &&
          node.classList.contains('shaka-text-container');
      const added = mutations.some(
          (mutation) => Array.from(mutation.addedNodes).some(isTextContainer));
      if (added) {
        this.computeShakaTextContainerSize_(/* animate= */ false);
      }
    });
    this.textContainerObserver_.observe(
        this.videoContainer_, {childList: true});

    /** @private {?number} */
    this.lastContainerTouchEventTime_ = null;

    /**
     * Set while a long-press is opening the custom context menu, so that the
     * tap which ends that same long-press does not immediately close the
     * menu.  Reset on every pointerdown and consumed by the next tap.
     * @private {boolean}
     */
    this.contextMenuOpenedByTouch_ = false;

    /**
     * The type of the last pointer pressed on the controls, to tell the clicks
     * of a finger apart.  Cleared by a key press.
     * @private {string}
     */
    this.lastPointerType_ = '';

    /**
     * Whether the controls were shown when the last pointer was pressed on
     * them.  The press itself may show them before its click.
     * @private {boolean}
     */
    this.wasOpaqueOnPointerDown_ = false;

    /**
     * The pointer held down on the video to speed up the playback, or null.
     * See shaka.ui.HoldToSpeedUp.
     * @private {?number}
     */
    this.holdPointerId_ = null;

    /** @private {string} */
    this.holdPointerType_ = '';

    /** @private {number} */
    this.holdStartX_ = 0;

    /** @private {number} */
    this.holdStartY_ = 0;

    /**
     * Set when a pointer hold is released after it sped up the playback, so
     * that its click does not play or pause the presentation.  The click does
     * not always come (e.g. after a long touch on iOS), so the next press
     * resets it as well.
     * @private {boolean}
     */
    this.swallowHoldClick_ = false;

    /**
     * Set when the click of a pointer hold is swallowed, so that a click right
     * after it does not make a double click with it.
     * @private {boolean}
     */
    this.ignoreHoldDblclick_ = false;

    /**
     * Set when a finger hold that sped up the playback is released.  Windows
     * fires the 'contextmenu' of a long-press when the finger is lifted, which
     * must not open a menu.  The next press or key resets it.
     * @private {boolean}
     */
    this.ignoreHoldContextMenu_ = false;

    /** @private {!Array<!shaka.extern.IUIElement>} */
    this.elements_ = [];

    /** @private {?HTMLElement} */
    this.bigButtonsContainer_ = null;

    /** @private {shaka.ui.Localization} */
    this.localization_ = shaka.ui.Controls.createLocalization_();

    /** @private {?shaka.ui.TextStylePreview} */
    this.textStylePreview_ = new shaka.ui.TextStylePreview(
        this.localPlayer_, this.localization_);

    /** @private {shaka.util.EventManager} */
    this.eventManager_ = new shaka.util.EventManager();

    /** @private {?shaka.ui.VRManager} */
    this.vr_ = null;

    // The elements of the layout (e.g. the seek bar) read the ad cue points
    // when they change, so they are updated before the layout is created.
    this.eventManager_.listen(
        this.adManager_, shaka.ads.Utils.CUEPOINTS_CHANGED, (e) => {
          this.adCuePoints_ = (e)['cuepoints'] || [];
        });
    this.eventManager_.listen(this.player_, 'unloading', () => {
      if (!this.ad_) {
        this.adCuePoints_ = [];
      }
    });

    // Configure and create the layout of the controls
    this.configure(this.config_);
    this.addEventListeners_();

    /**
     * The pressed keys set is used to record which keys are currently pressed
     * down, so we can know what keys are pressed at the same time.
     * Used by the focusInsideOverflowMenu_() function.
     * @private {!Set<string>}
     */
    this.pressedKeys_ = new Set();

    // We might've missed a caststatuschanged event from the proxy between
    // the controls creation and initializing. Run onCastStatusChange_()
    // to ensure we have the casting state right.
    this.onCastStatusChange_();

    // Start this timer after we are finished initializing everything,
    this.timeAndSeekRangeTimer_.tickEvery(this.config_.refreshTickInSeconds);

    this.eventManager_.listen(this.localization_,
        shaka.ui.Localization.LOCALE_UPDATED, () => {
          this.updateChapters_();
          this.updateAudioOnlyPoster_();
        });

    this.eventManager_.listen(this.localization_,
        shaka.ui.Localization.LOCALE_CHANGED, (e) => {
          const locale = e['locales'][0];
          this.adManager_.setLocale(locale);
          this.videoContainer_.setAttribute('lang', locale);
          this.updateChapters_();
          this.updateAudioOnlyPoster_();
        });

    this.eventManager_.listenMulti(
        this.player_,
        [
          'loaded',
          'unloading',
          'variantchanged',
          'adaptation',
          'trackschanged',
        ], () => {
          this.updateAudioOnlyPoster_();
        });
    this.updateAudioOnlyPoster_();

    this.adManager_.setContainers(
        this.getClientSideAdContainer(), this.getServerSideAdContainer());

    this.eventManager_.listen(this.player_, 'textchanged', () => {
      this.computeShakaTextContainerSize_();

      const tracks = this.player_.getTextTracks();
      const selectedTrack = tracks.find((track) => track.active);
      if (selectedTrack) {
        // Store the most recently active track to restore selection
        // when the user toggles visibility.
        this.lastSelectedTextTrack_ = selectedTrack;
      }
    });

    this.eventManager_.listenMulti(
        this.player_,
        [
          'trackschanged',
          'manifestupdated',
          'loaded',
        ], () => {
          if (this.player_.isFullyLoaded()) {
            this.updateChapters_();
          }
        });

    this.eventManager_.listen(this.player_, 'unloading', (event) => {
      if (this.ad_) {
        return;
      }
      const isSwitchingContent = event['isSwitchingContent'] || false;
      this.lastSelectedTextTrack_ = null;
      if (this.isFullScreenEnabled() && !isSwitchingContent) {
        this.exitFullScreen_();
      }
      if (this.isPiPEnabled() && !isSwitchingContent) {
        this.togglePiP();
      }
      if (this.chapters_.length) {
        this.chapters_ = [];
        this.dispatchEvent(new shaka.util.FakeEvent('chaptersupdated'));
      }
    });

    /** @private {shaka.ui.MediaSession} */
    this.mediaSession_ = new shaka.ui.MediaSession(this);
  }

  /**
   * @param {boolean=} forceDisconnect If true, force the receiver app to shut
   *   down by disconnecting.  Does nothing if not connected.
   * @override
   * @export
   */
  async destroy(forceDisconnect = false) {
    if (document.pictureInPictureElement == this.localVideo_) {
      await document.exitPictureInPicture();
    }

    this.textStylePreview_?.release();
    this.textStylePreview_ = null;

    this.textContainerObserver_?.disconnect();
    this.textContainerObserver_ = null;

    this.eventManager_?.release();
    this.eventManager_ = null;

    this.mouseStillTimer_?.stop();
    this.mouseStillTimer_ = null;

    this.fadeControlsTimer_?.stop();
    this.fadeControlsTimer_ = null;

    this.hideSettingsMenusTimer_?.stop();
    this.hideSettingsMenusTimer_ = null;

    this.hideUITimer_?.stop();
    this.hideUITimer_ = null;

    this.lostFocusTimer_?.stop();
    this.lostFocusTimer_ = null;

    this.holdToSpeedUp_?.release();
    this.holdToSpeedUp_ = null;

    this.timeAndSeekRangeTimer_?.stop();
    this.timeAndSeekRangeTimer_ = null;

    this.vr_?.release();
    this.vr_ = null;

    // Important!  Release all child elements before destroying the cast proxy
    // or player.  This makes sure those destructions will not trigger event
    // listeners in the UI which would then invoke the cast proxy or player.
    this.releaseChildElements_();

    if (this.controlsContainer_) {
      this.videoContainer_.removeChild(this.controlsContainer_);
      this.controlsContainer_ = null;
    }

    if (this.castProxy_) {
      await this.castProxy_.destroy(forceDisconnect);
      this.castProxy_ = null;
    }

    if (this.spinnerContainer_) {
      this.videoContainer_.removeChild(this.spinnerContainer_);
      this.spinnerContainer_ = null;
    }

    if (this.audioOnlyPoster_) {
      this.audioOnlyPosterObserver_.disconnect();
      this.audioOnlyPosterObserver_ = null;
      this.audioOnlyPoster_.remove();
      this.audioOnlyPoster_ = null;
    }

    if (this.clientSideAdContainer_) {
      this.videoContainer_.removeChild(this.clientSideAdContainer_);
      this.clientSideAdContainer_ = null;
    }

    if (this.serverSideAdContainer_) {
      this.videoContainer_.removeChild(this.serverSideAdContainer_);
      this.serverSideAdContainer_ = null;
    }

    if (this.localPlayer_) {
      await this.localPlayer_.destroy();
      this.localPlayer_ = null;
    }
    this.player_ = null;

    this.localVideo_ = null;
    this.video_ = null;

    this.localization_ = null;
    this.pressedKeys_.clear();

    if (this.mediaSession_) {
      this.mediaSession_.release();
      this.mediaSession_ = null;
    }

    // FakeEventTarget implements IReleasable
    super.release();
  }


  /** @private */
  releaseChildElements_() {
    for (const element of this.elements_) {
      element.release();
    }

    this.elements_ = [];
  }

  /**
   * @param {string} name
   * @param {!shaka.extern.IUIElement.Factory} factory
   * @export
   */
  static registerElement(name, factory) {
    shaka.ui.ControlsPanel.elementNamesToFactories_.set(name, factory);
  }

  /**
   * @param {string} name
   * @param {!shaka.extern.IUIElement.Factory} factory
   * @export
   */
  static registerBigElement(name, factory) {
    shaka.ui.ControlsPanel.bigElementNamesToFactories_.set(name, factory);
  }

  /**
   * @param {!shaka.extern.IUISeekBar.Factory} factory
   * @export
   */
  static registerSeekBar(factory) {
    shaka.ui.ControlsPanel.seekBarFactory_ = factory;
  }

  /**
   * This allows the application to inhibit casting.
   *
   * @param {boolean} allow
   * @export
   */
  allowCast(allow) {
    this.castAllowed_ = allow;
    this.onCastStatusChange_();
  }

  /**
   * Used by the application to notify the controls that a load operation is
   * complete.  This allows the controls to recalculate play/paused state, which
   * is important for platforms like Android where autoplay is disabled.
   * @export
   */
  loadComplete() {
    // If we are on Android or if autoplay is false, video.paused should be
    // true. Otherwise, video.paused is false and the content is autoplaying.
    this.onPlayStateChange_();
  }

  /**
   * @param {!shaka.extern.UIConfiguration} config
   * @export
   */
  configure(config) {
    this.config_ = config;
    this.hideTextStylePreview();

    this.castProxy_.changeReceiverId(config.castReceiverAppId,
        config.castAndroidReceiverCompatible);

    // Deconstruct the old layout if applicable
    if (this.seekBar_) {
      this.seekBar_ = null;
    }

    if (this.contextMenu_) {
      this.contextMenu_ = null;
    }

    if (this.vr_) {
      this.vr_.configure(config);
    }

    if (this.controlsContainer_) {
      shaka.util.Dom.removeAllChildren(this.controlsContainer_);
      this.releaseChildElements_();
      this.bigButtonsContainer_ = null;
    } else {
      this.addControlsContainer_();
      // The ad container is only created once, and is never
      // re-created or uprooted in the DOM, even when the DOM is re-created,
      // since that seemingly breaks the IMA SDK.
      this.addAdContainers_();

      goog.asserts.assert(
          this.controlsContainer_, 'Should have a controlsContainer_!');
      goog.asserts.assert(this.localVideo_, 'Should have a localVideo_!');
      goog.asserts.assert(this.player_, 'Should have a player_!');
      this.vr_ = new shaka.ui.VRManager(this.controlsContainer_, this.vrCanvas_,
          this.localVideo_, this.player_, this.config_, this);
    }

    // Create the new layout
    this.createDOM_();

    // Init the play state
    this.onPlayStateChange_();

    // Elements that should not propagate clicks (controls panel, menus)
    const noPropagationElements = this.videoContainer_.getElementsByClassName(
        'shaka-no-propagation');
    for (const element of noPropagationElements) {
      const cb = (event) => event.stopPropagation();
      this.eventManager_.listenMulti(element, ['click', 'dblclick'], cb);
      this.eventManager_.listenMulti(element, ['pointerup', 'pointercancel'],
          (event) => {
            if (/** @type {!PointerEvent} */ (event).pointerType != 'touch' ||
                !this.isOpaque()) {
              return;
            }
            // Stopping the event keeps it from reaching onUserInput_ on the
            // video container, which is what restarts the hide timer after a
            // move of the finger stopped it.  Restart it here, or a drag that
            // starts on a panel while the controls are hidden (for example the
            // swipe that shows the Android status bar in fullscreen) leaves
            // the controls on screen until the next tap.
            this.onUserInput_();
            event.stopPropagation();
          });
    }

    if (this.mediaSession_) {
      this.mediaSession_.configure(this.config_);
    }
  }

  /**
   * Enable or disable the custom controls. Enabling disables native
   * browser controls.
   *
   * @param {boolean} enabled
   * @export
   */
  setEnabledShakaControls(enabled) {
    this.enabled_ = enabled;
    if (enabled) {
      this.videoContainer_.setAttribute('shaka-controls', 'true');

      // If we're hiding native controls, make sure the video element itself is
      // not tab-navigable.  Our custom controls will still be tab-navigable.
      this.localVideo_.tabIndex = -1;
      this.localVideo_.controls = false;
    } else {
      this.videoContainer_.removeAttribute('shaka-controls');
      this.holdPointerId_ = null;
      this.holdToSpeedUp_?.end();
    }

    // The effects of play state changes are inhibited while showing native
    // browser controls.  Recalculate that state now.
    this.onPlayStateChange_();
  }

  /**
   * Enable or disable native browser controls. Enabling disables shaka
   * controls.
   *
   * @param {boolean} enabled
   * @export
   */
  setEnabledNativeControls(enabled) {
    // If we enable the native controls, the element must be tab-navigable.
    // If we disable the native controls, we want to make sure that the video
    // element itself is not tab-navigable, so that the element is skipped over
    // when tabbing through the page.
    this.localVideo_.controls = enabled;
    this.localVideo_.tabIndex = enabled ? 0 : -1;

    if (enabled) {
      this.setEnabledShakaControls(false);
    }
  }

  /**
   * @param {!shaka.cast.CastReceiver} receiver
   * @export
   */
  setCastReceiver(receiver) {
    this.castReceiver_ = receiver;
  }

  /**
   * @export
   * @return {?shaka.extern.IAd}
   */
  getAd() {
    return this.ad_;
  }

  /**
   * @export
   * @return {!Array<!shaka.extern.AdCuePoint>}
   */
  getAdCuePoints() {
    return this.adCuePoints_;
  }

  /**
   * @export
   * @return {!Array<!shaka.extern.Chapter>}
   */
  getChapters() {
    return this.chapters_;
  }

  /**
   * @export
   * @return {shaka.cast.CastProxy}
   */
  getCastProxy() {
    return this.castProxy_;
  }

  /**
   * @export
   * @return {?shaka.cast.CastReceiver}
   */
  getCastReceiver() {
    return this.castReceiver_;
  }

  /**
   * @return {shaka.ui.Localization}
   * @export
   */
  getLocalization() {
    return this.localization_;
  }

  /**
   * @return {!HTMLElement}
   * @export
   */
  getVideoContainer() {
    return this.videoContainer_;
  }

  /**
   * @return {HTMLMediaElement}
   * @export
   */
  getVideo() {
    return this.video_;
  }

  /**
   * @return {HTMLMediaElement}
   * @export
   */
  getLocalVideo() {
    return this.localVideo_;
  }

  /**
   * @return {shaka.Player}
   * @export
   */
  getPlayer() {
    return this.player_;
  }

  /**
   * @return {shaka.Player}
   * @export
   */
  getLocalPlayer() {
    return this.localPlayer_;
  }

  /**
   * @return {shaka.extern.IAdManager}
   * @export
   */
  getAdManager() {
    return this.adManager_;
  }

  /**
   * @return {shaka.extern.IQueueManager}
   * @export
   */
  getQueueManager() {
    return this.queueManager_;
  }

  /**
   * @return {shaka.ui.MediaSession}
   * @export
   */
  getMediaSession() {
    return this.mediaSession_;
  }

  /**
   * @return {!HTMLElement}
   * @export
   */
  getControlsContainer() {
    goog.asserts.assert(
        this.controlsContainer_, 'No controls container after destruction!');
    return this.controlsContainer_;
  }

  /**
   * @return {!HTMLElement}
   * @export
   */
  getServerSideAdContainer() {
    goog.asserts.assert(this.serverSideAdContainer_,
        'No server side ad container after destruction!');
    return this.serverSideAdContainer_;
  }

  /**
   * @return {!HTMLElement}
   * @export
   */
  getClientSideAdContainer() {
    goog.asserts.assert(this.clientSideAdContainer_,
        'No client side ad container after destruction!');
    return this.clientSideAdContainer_;
  }

  /**
   * @return {!shaka.extern.UIConfiguration}
   * @export
   */
  getConfig() {
    return this.config_;
  }

  /**
   * @return {boolean}
   * @export
   */
  isSeeking() {
    return this.isSeeking_;
  }


  /**
   * @param {boolean} seeking
   * @export
   */
  setSeeking(seeking) {
    this.isSeeking_ = seeking;
    if (seeking) {
      this.mouseStillTimer_.stop();
    } else {
      this.mouseStillTimer_.tickAfter(/* seconds= */ 3);
    }
  }

  /**
   * @return {boolean}
   * @export
   */
  isCastAllowed() {
    return this.castAllowed_;
  }

  /**
   * @return {number}
   * @export
   */
  getDisplayTime() {
    return this.seekBar_ ? this.seekBar_.getValue() : this.video_.currentTime;
  }

  /**
   * @return {boolean}
   */
  isSeekBarShowing() {
    return !!this.seekBar_ && this.seekBar_.isShowing();
  }

  /**
   * @param {?number} time
   * @param {boolean} container
   * @export
   */
  setLastTouchEventTime(time, container) {
    shaka.Deprecate.deprecateFeature(6,
        'setLastTouchEventTime',
        'This method is no longer used.');
  }

  /**
   * @return {boolean}
   * @export
   */
  anySettingsMenusAreOpen() {
    return this.menus_.some(
        (menu) => !menu.classList.contains('shaka-hidden'));
  }

  /**
   * Remembers the root menu's opening button for keyboard focus restoration.
   * @param {!HTMLElement} button
   */
  setSettingsMenuOpener(button) {
    this.settingsMenuOpener_ = button;
  }

  /**
   * Gives the focus back to the player after the focused element was hidden,
   * disabled or removed.  The keyboard controls only act while the player has
   * the focus, so they would stop working until the user clicked on it again.
   * While navigating with the keyboard, |keyboardTarget| gets the focus, if it
   * can take it, so that Tab navigation continues from there.
   *
   * @param {?HTMLElement=} keyboardTarget
   */
  restoreFocus(keyboardTarget = null) {
    const keyboardNavigation = this.controlsContainer_.classList.contains(
        'shaka-keyboard-navigation');
    if (keyboardNavigation && keyboardTarget &&
        shaka.ui.Controls.canTakeFocus_(keyboardTarget)) {
      keyboardTarget.focus();
    } else {
      this.videoContainer_.focus({preventScroll: true});
    }
  }

  /**
   * @param {!Element} element
   * @return {boolean}
   * @private
   */
  static canTakeFocus_(element) {
    // An element outside the document has no client rects.  Element.isConnected
    // is not available on every platform (e.g. Tizen 3).
    return !element.matches(':disabled') &&
        !element.closest('.shaka-hidden') &&
        element.getClientRects().length > 0;
  }

  /** @export */
  hideSettingsMenus() {
    this.hideSettingsMenusTimer_.tickNow();
  }

  /**
   * @return {boolean}
   * @export
   */
  anyContextMenusAreOpen() {
    return this.contextMenus_.some(
        (menu) => !menu.classList.contains('shaka-hidden'));
  }

  /** @export */
  hideContextMenus() {
    for (const menu of this.contextMenus_) {
      shaka.ui.Utils.setDisplay(menu, /* visible= */ false);
    }
    this.hideTextStylePreview();
  }

  /**
   * Shows a temporary subtitle with the current text displayer style.
   */
  showTextStylePreview() {
    this.textStylePreview_?.show();
  }

  /**
   * Updates the temporary subtitle style without changing player config.
   *
   * @param {!shaka.ui.TextStylePreview.Configuration=} config
   */
  updateTextStylePreview(config = {}) {
    this.textStylePreview_?.update(config);
  }

  /**
   * Reverts the temporary subtitle to the style captured when the menu opened.
   */
  resetTextStylePreview() {
    this.textStylePreview_?.reset();
  }

  /** Removes the temporary subtitle style preview. */
  hideTextStylePreview() {
    this.textStylePreview_?.hide();
  }

  /**
   * @return {boolean}
   * @private
   */
  shouldUseDocumentFullscreen_() {
    if (!document.fullscreenEnabled) {
      return false;
    }
    // When the preferVideoFullScreenInVisionOS configuration value applies,
    // we avoid using document fullscreen, even if it is available.
    const video = /** @type {HTMLVideoElement} */(this.localVideo_);
    if (video.webkitSupportsFullscreen &&
        this.config_.preferVideoFullScreenInVisionOS) {
      const device = shaka.device.DeviceFactory.getDevice();
      if (device.getDeviceType() == shaka.device.IDevice.DeviceType.APPLE_VR) {
        return false;
      }
    }
    return true;
  }

  /**
   * @return {boolean}
   */
  shouldUseDocumentPictureInPicture() {
    return 'documentPictureInPicture' in window &&
        this.config_.documentPictureInPicture.enabled;
  }

  /**
   * @return {boolean}
   * @export
   */
  isFullScreenSupported() {
    if (this.castProxy_.isCasting()) {
      return false;
    }
    if (this.shouldUseDocumentFullscreen_()) {
      return true;
    }
    if (!this.ad_ || !this.ad_.isUsingAnotherMediaElement()) {
      const video = /** @type {HTMLVideoElement} */(this.localVideo_);
      if (video.webkitSupportsFullscreen) {
        return true;
      }
    }
    return false;
  }

  /**
   * @return {boolean}
   * @export
   */
  isFullScreenEnabled() {
    if (this.shouldUseDocumentFullscreen_()) {
      if (!document.fullscreenElement) {
        return false;
      }
      return document.fullscreenElement == this.config_.fullScreenElement ||
          Boolean(this.config_.fullScreenElement &&
          this.config_.fullScreenElement.contains(document.fullscreenElement));
    }
    const video = /** @type {HTMLVideoElement} */(this.localVideo_);
    if (video.webkitSupportsFullscreen) {
      return video.webkitDisplayingFullscreen;
    }
    return false;
  }

  /** @private */
  async enterFullScreen_() {
    try {
      if (this.shouldUseDocumentFullscreen_()) {
        if (this.isPiPEnabled()) {
          await this.togglePiP();
          if (this.shouldUseDocumentPictureInPicture()) {
            // This is necessary because we need a small delay when
            // executing actions when returning from document PiP.
            await shaka.util.Functional.delay(0.05);
          }
        }
        const fullScreenElement = this.config_.fullScreenElement;
        await fullScreenElement.requestFullscreen({navigationUI: 'hide'});

        if (this.config_.forceLandscapeOnFullscreen && screen.orientation) {
          // Locking to 'landscape' should let it be either
          // 'landscape-primary' or 'landscape-secondary' as appropriate.
          // We ignore errors from this specific call, since it creates noise
          // on desktop otherwise.
          try {
            await screen.orientation.lock('landscape');
          } catch (error) {}
        }
      } else {
        const video = /** @type {HTMLVideoElement} */(this.localVideo_);
        if (video.webkitSupportsFullscreen) {
          video.webkitEnterFullscreen();
        }
      }
    } catch (error) {
      // Entering fullscreen can fail without user interaction.
      this.dispatchEvent(new shaka.util.FakeEvent(
          'error', (new Map()).set('detail', error)));
    }
  }

  /** @private */
  async exitFullScreen_() {
    if (this.shouldUseDocumentFullscreen_()) {
      if (screen.orientation) {
        screen.orientation.unlock();
      }
      await document.exitFullscreen();
    } else {
      const video = /** @type {HTMLVideoElement} */(this.localVideo_);
      if (video.webkitSupportsFullscreen) {
        video.webkitExitFullscreen();
      }
    }
  }

  /** @export */
  async toggleFullScreen() {
    if (this.isFullScreenEnabled()) {
      await this.exitFullScreen_();
    } else {
      await this.enterFullScreen_();
    }
  }

  /**
   * @return {boolean}
   * @export
   */
  isPiPAllowed() {
    if (this.castProxy_.isCasting()) {
      return false;
    }
    if (document.pictureInPictureEnabled ||
        this.shouldUseDocumentPictureInPicture()) {
      const video = /** @type {HTMLVideoElement} */(this.localVideo_);
      return !video.disablePictureInPicture;
    }
    return false;
  }

  /**
   * @return {boolean}
   * @export
   */
  isPiPEnabled() {
    return !!((window.documentPictureInPicture &&
        window.documentPictureInPicture.window) ||
        document.pictureInPictureElement);
  }

  /** @export */
  async togglePiP() {
    try {
      if (this.shouldUseDocumentPictureInPicture()) {
        // If you were fullscreen, leave fullscreen first.
        if (this.isFullScreenEnabled()) {
          await this.exitFullScreen_();
        }
        await this.toggleDocumentPictureInPicture_();
      } else if (!document.pictureInPictureElement) {
        // If you were fullscreen, leave fullscreen first.
        if (this.isFullScreenEnabled()) {
          // When using this PiP API, we can't use an await because in Safari,
          // the PiP action wouldn't come from the user's direct input.
          // However, this works fine in all browsers.
          this.exitFullScreen_();
        }
        const video = /** @type {HTMLVideoElement} */(this.localVideo_);
        await video.requestPictureInPicture();
      } else {
        await document.exitPictureInPicture();
      }
    } catch (error) {
      this.dispatchEvent(new shaka.util.FakeEvent(
          'error', (new Map()).set('detail', error)));
    }
  }

  /**
   * The Document Picture-in-Picture API makes it possible to open an
   * always-on-top window that can be populated with arbitrary HTML content.
   * https://developer.chrome.com/docs/web-platform/document-picture-in-picture
   * @private
   */
  async toggleDocumentPictureInPicture_() {
    // Close Picture-in-Picture window if any.
    if (window.documentPictureInPicture.window) {
      window.documentPictureInPicture.window.close();
      return;
    }

    // Open a Picture-in-Picture window.
    const pipPlayer = this.videoContainer_;
    const focusedElement = pipPlayer.ownerDocument.activeElement;
    const rectPipPlayer = pipPlayer.getBoundingClientRect();
    const pipWindow = await window.documentPictureInPicture.requestWindow({
      width: rectPipPlayer.width,
      height: rectPipPlayer.height,
      disallowReturnToOpener:
          this.config_.documentPictureInPicture.disallowReturnToOpener,
      preferInitialWindowPlacement:
          this.config_.documentPictureInPicture.preferInitialWindowPlacement,
    });

    // Copy style sheets to the Picture-in-Picture window.
    this.copyStyleSheetsToWindow_(pipWindow);

    // Add placeholder for the player.
    const parentPlayer = pipPlayer.parentNode || document.body;
    const placeholder = shaka.util.Dom.createHTMLElement('div');
    placeholder.classList.add('shaka-video-container');
    placeholder.classList.add('pip-placeholder');
    const video = /** @type {HTMLVideoElement} */ (this.video_);
    let posterDiv = null;
    const updatePoster = () => {
      if (posterDiv) {
        posterDiv.remove();
        posterDiv = null;
      }
      if (!video?.poster) {
        return;
      }
      posterDiv = document.createElement('div');
      posterDiv.classList.add('pip-poster');
      posterDiv.style.backgroundImage = `url("${video.poster}")`;
      const videoWidth = video.videoWidth || video.clientWidth;
      const videoHeight = video.videoHeight || video.clientHeight;

      if (videoWidth && videoHeight) {
        posterDiv.style.setProperty('aspect-ratio',
            `${videoWidth} / ${videoHeight}`);
      }
      placeholder.prepend(posterDiv);
    };

    updatePoster();

    const posterObserver = new MutationObserver(() => {
      updatePoster();
    });
    if (video) {
      posterObserver.observe(this.getLocalVideo(), {
        attributes: true,
        attributeFilter: ['poster'],
      });
    }

    // Blur overlay: covers the full placeholder, blurs the poster behind it.
    const blurOverlay = shaka.util.Dom.createHTMLElement('div');
    blurOverlay.classList.add('pip-blur-overlay');
    placeholder.appendChild(blurOverlay);

    // Wrap pulse ring + icon together so the ring is centered on the button.
    const pipIconGroup = shaka.util.Dom.createHTMLElement('div');
    pipIconGroup.classList.add('pip-icon-group');
    placeholder.appendChild(pipIconGroup);

    const pulseRing = shaka.util.Dom.createHTMLElement('div');
    pulseRing.classList.add('pip-pulse-ring');
    pipIconGroup.appendChild(pulseRing);

    const iconWrapper = shaka.util.Dom.createHTMLElement('div');
    iconWrapper.classList.add('pip-icon-wrapper');
    pipIconGroup.appendChild(iconWrapper);
    const pipIcon = (new shaka.ui.Icon(iconWrapper,
        shaka.ui.Enums.MaterialDesignSVGIcons['EXIT_PIP'])).getSvgElement();
    const pipAction = () => this.togglePiP();
    this.eventManager_.listenOnce(pipIcon, 'click', pipAction);

    const pipLabel = shaka.util.Dom.createHTMLElement('p');
    pipLabel.classList.add('pip-label');
    pipLabel.textContent =
        this.localization_.resolve(shaka.ui.Locales.Ids.PIP_WINDOW_ACTIVE);
    placeholder.appendChild(pipLabel);

    const style = getComputedStyle(pipPlayer);
    placeholder.style.width = style.width;
    placeholder.style.height = style.height;
    parentPlayer.appendChild(placeholder);

    // Make sure player fits in the Picture-in-Picture window.
    const styles = document.createElement('style');
    styles.append(`[data-shaka-player-container] {
      width: 100% !important; max-height: 100%}`);
    pipWindow.document.head.append(styles);

    // Move player to the Picture-in-Picture window.
    pipWindow.document.body.append(pipPlayer);

    pipPlayer.classList.add('pip-mode');
    this.pressedKeys_.clear();
    if (focusedElement && pipPlayer.contains(focusedElement)) {
      // Moving the player between documents drops the browser's focus.
      /** @type {!HTMLElement} */ (focusedElement).focus();
    }

    // Window keyboard listeners do not move with the player container.
    const onKeyDown = (event) => {
      this.onWindowKeyDown_(/** @type {!KeyboardEvent} */ (event));
      if (this.config_.enableKeyboardPlaybackControlsInWindow ||
          this.isFullScreenEnabled()) {
        this.onControlsKeyDown_(/** @type {!KeyboardEvent} */ (event));
      }
    };
    const onKeyUp = (event) => {
      this.onControlsKeyUp_(/** @type {!KeyboardEvent} */ (event));
    };
    this.eventManager_.listen(pipWindow, 'keydown', onKeyDown);
    this.eventManager_.listen(pipWindow, 'keyup', onKeyUp);

    // Listen for the PiP closing event to move the player back.
    this.eventManager_.listenOnce(pipWindow, 'pagehide', () => {
      const pipFocusedElement = pipWindow.document.activeElement;
      posterObserver.disconnect();
      this.eventManager_.unlisten(pipIcon, 'click', pipAction);
      this.eventManager_.unlisten(pipWindow, 'keydown', onKeyDown);
      this.eventManager_.unlisten(pipWindow, 'keyup', onKeyUp);
      this.pressedKeys_.clear();
      pipPlayer.classList.remove('pip-mode');
      placeholder.replaceWith(/** @type {!Node} */(pipPlayer));
      const returnFocus = pipFocusedElement &&
          pipPlayer.contains(pipFocusedElement) ?
          pipFocusedElement : focusedElement;
      if (returnFocus && pipPlayer.contains(returnFocus)) {
        /** @type {!HTMLElement} */ (returnFocus).focus();
      }
    });
  }

  /** @private */
  copyStyleSheetsToWindow_(win) {
    const styleSheets = /** @type {!Iterable<*>} */(document.styleSheets);
    const allCSS = [...styleSheets]
        .map((sheet) => {
          try {
            return [...sheet.cssRules].map((rule) => rule.cssText).join('');
          } catch (e) {
            const link = /** @type {!HTMLLinkElement} */(
              document.createElement('link'));

            link.rel = 'stylesheet';
            link.type = sheet.type;
            link.media = sheet.media;
            link.href = sheet.href;
            win.document.head.appendChild(link);
          }
          return '';
        })
        .filter(Boolean)
        .join('\n');
    const style = document.createElement('style');

    style.textContent = allCSS;
    win.document.head.appendChild(style);
  }


  /** @export */
  showAdUI() {
    shaka.ui.Utils.setDisplay(this.adPanel_, true);
    if (this.clientSideAdContainer_ &&
        this.clientSideAdContainer_.hasChildNodes()) {
      shaka.ui.Utils.setDisplay(this.clientSideAdContainer_, true);
    }
    if (this.serverSideAdContainer_ &&
        this.serverSideAdContainer_.hasChildNodes()) {
      shaka.ui.Utils.setDisplay(this.serverSideAdContainer_, true);
    }
    if (this.ad_.hasCustomClick()) {
      this.controlsContainer_.setAttribute('ad-active', 'true');
    } else {
      this.controlsContainer_.removeAttribute('ad-active');
    }
  }

  /** @export */
  hideAdUI() {
    shaka.ui.Utils.setDisplay(this.adPanel_, false);
    shaka.ui.Utils.setDisplay(this.clientSideAdContainer_, false);
    shaka.ui.Utils.setDisplay(this.serverSideAdContainer_, false);
    this.controlsContainer_.removeAttribute('ad-active');
  }

  /**
   * Play or pause the current presentation.
   */
  playPausePresentation() {
    if (!this.enabled_) {
      return;
    }

    if (this.ad_) {
      this.playPauseAd();
      if (this.ad_.isLinear()) {
        return;
      }
    }

    if (!this.video_.duration) {
      // Can't play yet.  Ignore.
      return;
    }

    // While the seek bar is being dragged, the presentation is paused for
    // scrubbing and would be resumed when the drag ends, which would swallow
    // this toggle.  End the drag first, so the toggle applies to the state the
    // user is left with.
    if (this.seekBar_) {
      this.seekBar_.endMouseInteraction();
    }

    if (this.presentationIsPaused()) {
      // If we are at the end, go back to the beginning.
      if (this.player_.isEnded()) {
        this.video_.currentTime = this.player_.seekRange().start;
      }
      this.video_.play();
    } else {
      this.video_.pause();
    }
  }

  /**
   * Play or pause the current ad.
   */
  playPauseAd() {
    if (this.ad_ && this.ad_.isPaused()) {
      this.ad_.play();
    } else if (this.ad_) {
      this.ad_.pause();
    }
  }


  /**
   * Return true if the presentation is paused.
   *
   * @return {boolean}
   */
  presentationIsPaused() {
    // The video element is in a paused state while seeking, but we don't count
    // that.
    return this.video_.paused && !this.isSeeking();
  }


  /** @private */
  createDOM_() {
    this.videoContainer_.classList.add('shaka-video-container');
    // Keyboard controls only act while the player has the focus.  Let the
    // container take it, without making it a tab stop, so that clicking on the
    // video or on any non-focusable part of the controls keeps them working.
    if (!this.videoContainer_.hasAttribute('tabindex')) {
      this.videoContainer_.tabIndex = -1;
    }
    this.localVideo_.classList.add('shaka-video');

    if (!this.audioOnlyPoster_) {
      this.addAudioOnlyPoster_();
    }

    this.addScrimContainer_();

    if (this.config_.bigButtons.length) {
      this.addBigButtons_();
    }

    if (this.config_.showBufferingSpinner) {
      if (!this.spinnerContainer_) {
        this.addBufferingSpinner_();
      }
    } else {
      if (this.spinnerContainer_) {
        this.videoContainer_.removeChild(this.spinnerContainer_);
        this.spinnerContainer_ = null;
      }
    }

    if (this.config_.seekOnTaps) {
      this.addFastForwardButtonOnControlsContainer_();
      this.addRewindButtonOnControlsContainer_();
    }

    this.addControlsButtonPanel_();

    if (this.config_.showUpNext) {
      goog.asserts.assert(
          this.controlsContainer_, 'Should have a controlsContainer_!');
      this.elements_.push(new shaka.ui.UpNext(this.controlsContainer_, this));
    }

    if (this.config_.customContextMenu) {
      this.addContextMenu_();
    }

    this.menus_ = Array.from(
        this.videoContainer_.getElementsByClassName('shaka-settings-menu'));
    this.menus_.push(...Array.from(
        this.videoContainer_.getElementsByClassName('shaka-overflow-menu')));
    this.menus_.push(...Array.from(
        this.videoContainer_.getElementsByClassName('shaka-sub-menu')));

    this.contextMenus_ = Array.from(
        this.videoContainer_.getElementsByClassName('shaka-context-menu'));

    this.showOnHoverControls_ = Array.from(
        this.videoContainer_.getElementsByClassName(
            'shaka-show-controls-on-mouse-over'));
  }

  /** @private */
  addControlsContainer_() {
    /** @private {HTMLElement} */
    this.controlsContainer_ = shaka.util.Dom.createHTMLElement('div');
    this.controlsContainer_.classList.add('shaka-controls-container');
    this.videoContainer_.appendChild(this.controlsContainer_);

    // Use our controls by default, without anyone calling
    // setEnabledShakaControls:
    this.videoContainer_.setAttribute('shaka-controls', 'true');

    // Captured, so that a control that stops the propagation of the event
    // cannot hide it.
    const hasTouchEvents = 'ontouchstart' in window;
    this.eventManager_.listen(this.controlsContainer_, 'pointerdown', (e) => {
      const pointerType = /** @type {!PointerEvent} */ (e).pointerType;
      this.lastPointerType_ = pointerType;
      if (pointerType != 'touch' || !hasTouchEvents) {
        this.wasOpaqueOnPointerDown_ = this.isOpaque();
      }
      // A fresh press starts a new gesture; forget any previous long-press
      // that opened the context menu.
      this.contextMenuOpenedByTouch_ = false;
      this.onHoldPointerDown_(/** @type {!PointerEvent} */ (e));
    }, {capture: true, passive: true});
    if (hasTouchEvents) {
      // The touchstart is the first event of a touch everywhere.  With the
      // PointerEvents polyfill (iOS before 13), the pointer events of a tap
      // only come after its touchend, when the controls may be showing
      // already.
      this.eventManager_.listen(this.controlsContainer_, 'touchstart', () => {
        this.wasOpaqueOnPointerDown_ = this.isOpaque();
      }, {capture: true, passive: true});
    }
    this.eventManager_.listen(this.controlsContainer_, 'contextmenu', (e) => {
      // A long-press fires 'contextmenu' while the finger is still down.
      // Remember it so the tap that ends the press keeps the menu open (see
      // onContainerTap_).
      if (this.lastPointerType_ == 'touch') {
        this.contextMenuOpenedByTouch_ = true;
      }
      if (this.holdPointerId_ != null && this.holdPointerType_ == 'touch') {
        if (this.config_.customContextMenu) {
          // The context menu wins over the hold.
          this.endPointerHold_();
        } else {
          // Keep the browser from cancelling the hold with its own long-press
          // behavior.
          e.preventDefault();
        }
      }
    });

    // Captured, so that it comes before the context menu opens.
    this.eventManager_.listen(this.controlsContainer_, 'contextmenu', (e) => {
      if (this.ignoreHoldContextMenu_) {
        this.ignoreHoldContextMenu_ = false;
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, {capture: true});

    // The click that ends a hold that sped up the playback does nothing else.
    this.eventManager_.listen(this.controlsContainer_, 'click', (e) => {
      if (this.swallowHoldClick_) {
        this.swallowHoldClick_ = false;
        this.ignoreHoldDblclick_ = true;
        e.preventDefault();
        e.stopImmediatePropagation();
      } else if (/** @type {!MouseEvent} */ (e).detail <= 1) {
        this.ignoreHoldDblclick_ = false;
      }
    }, {capture: true});

    // A tap on the hidden controls only shows them: it does not press the
    // control under the finger, even if the controls are already showing
    // by the time of the click.
    this.eventManager_.listen(this.controlsContainer_, 'click', (e) => {
      if (this.lastPointerType_ == 'touch' && !this.wasOpaqueOnPointerDown_ &&
          this.video_.duration) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.rememberTapOnHiddenControls_();
      }
    }, {capture: true});

    this.eventManager_.listen(this.controlsContainer_, 'click', () => {
      if (this.lastPointerType_ == 'touch') {
        this.onContainerTap_();
      } else {
        this.onContainerClick();
      }
    });

    // Tooltips dismissed with Escape show again once the pointer or the focus
    // moves to another element.
    const showTooltips = () => {
      this.controlsContainer_.classList.remove('shaka-tooltips-dismissed');
    };
    this.eventManager_.listen(
        this.controlsContainer_, 'pointerover', showTooltips);
    this.eventManager_.listen(
        this.controlsContainer_, 'focusin', showTooltips);

    this.eventManager_.listen(this.controlsContainer_, 'dblclick', () => {
      // A double tap is handled by its taps.  Moving the view of VR content is
      // not a double click on the video, and neither is a hold followed by a
      // click.
      const afterHold = this.ignoreHoldDblclick_;
      this.ignoreHoldDblclick_ = false;
      if (afterHold || this.lastPointerType_ == 'touch' ||
          (this.isPlayingVR() && this.vr_.isDoubleClickFromGesture())) {
        return;
      }
      if (this.config_.doubleClickForFullscreen &&
          this.isFullScreenSupported()) {
        this.toggleFullScreen();
      }
    });
  }

  /** @private */
  addBigButtons_() {
    const bigButtonsContainer = shaka.util.Dom.createHTMLElement('div');
    bigButtonsContainer.classList.add('shaka-big-buttons-container');
    if (this.config_.enableTooltips) {
      bigButtonsContainer.classList.add('shaka-tooltips-on');
    }
    this.bigButtonsContainer_ = bigButtonsContainer;
    this.controlsContainer_.appendChild(bigButtonsContainer);

    const elementNamesToFactories =
        shaka.ui.ControlsPanel.bigElementNamesToFactories_;

    for (const name of this.config_.bigButtons) {
      if (elementNamesToFactories.has(name)) {
        const factory = elementNamesToFactories.get(name);
        const element = factory.create(bigButtonsContainer, this);
        this.elements_.push(element);
      } else {
        shaka.log.alwaysWarn(
            'Unrecognized big button element requested:', name);
      }
    }
  }

  /** @private */
  addContextMenu_() {
    /** @private {shaka.ui.ContextMenu} */
    this.contextMenu_ =
        new shaka.ui.ContextMenu(this.controlsButtonPanel_, this);
    this.elements_.push(this.contextMenu_);
  }

  /**
   * Adds the poster shown while only the audio is played, e.g. after falling
   * back to an audio-only variant at very low bandwidths.  Media elements show
   * their poster only until the first frame, so it covers the last one.  It
   * goes right after the video, under the text and the controls.
   *
   * @private
   */
  addAudioOnlyPoster_() {
    /** @private {HTMLElement} */
    this.audioOnlyPoster_ = shaka.util.Dom.createHTMLElement('div');
    this.audioOnlyPoster_.classList.add('shaka-audio-only-poster');
    shaka.ui.Utils.setDisplay(this.audioOnlyPoster_, false);

    if (this.localVideo_.parentElement == this.videoContainer_) {
      this.videoContainer_.insertBefore(
          this.audioOnlyPoster_, this.localVideo_.nextSibling);
    } else {
      this.videoContainer_.prepend(this.audioOnlyPoster_);
    }

    // Follow the poster of the video, which can change at any time.
    /** @private {MutationObserver} */
    this.audioOnlyPosterObserver_ =
        new MutationObserver(() => this.updateAudioOnlyPoster_());
    this.audioOnlyPosterObserver_.observe(this.localVideo_, {
      attributes: true,
      attributeFilter: ['poster'],
    });
  }

  /** @private */
  updateAudioOnlyPoster_() {
    if (!this.audioOnlyPoster_) {
      return;
    }
    // Without any video, the media element shows its poster by itself.
    const show = !this.ad_ && !this.castProxy_.isCasting() &&
        !!this.player_ && this.player_.isPlayingAudioOnly() &&
        !this.player_.isAudioOnly();
    if (show) {
      const video = /** @type {HTMLVideoElement} */ (this.localVideo_);
      const poster = video.poster || '';
      this.audioOnlyPoster_.style.backgroundImage =
          poster ? `url(${JSON.stringify(poster)})` : '';
    }
    shaka.ui.Utils.setDisplay(this.audioOnlyPoster_, show);
  }

  /** @private */
  addScrimContainer_() {
    // This is the container that gets styled by CSS to have the
    // black gradient scrim at the end of the controls.
    const scrimContainer = shaka.util.Dom.createHTMLElement('div');
    scrimContainer.classList.add('shaka-scrim-container');
    this.controlsContainer_.appendChild(scrimContainer);
  }

  /** @private */
  addAdControls_() {
    /** @private {!HTMLElement} */
    this.adPanel_ = shaka.util.Dom.createHTMLElement('div');
    this.adPanel_.classList.add('shaka-ad-controls');
    const showAdPanel = this.ad_ != null && this.ad_.isLinear();
    shaka.ui.Utils.setDisplay(this.adPanel_, showAdPanel);
    this.bottomControls_.appendChild(this.adPanel_);

    const skipButton = new shaka.ui.SkipAdButton(this.adPanel_, this);
    this.elements_.push(skipButton);
  }

  /** @private */
  addBufferingSpinner_() {
    /** @private {HTMLElement} */
    this.spinnerContainer_ = shaka.util.Dom.createHTMLElement('div');
    this.spinnerContainer_.classList.add('shaka-spinner-container');
    this.videoContainer_.appendChild(this.spinnerContainer_);

    const spinner = shaka.util.Dom.createHTMLElement('div');
    spinner.classList.add('shaka-spinner');
    this.spinnerContainer_.appendChild(spinner);

    const str = `<svg focusable="false" stroke="currentColor"
         viewBox="0 0 38 38" xmlns="http://www.w3.org/2000/svg"
         width="50px" height="50px" class="q-spinner text-grey-9">
      <g transform="translate(1 1)" stroke-width="6" fill="none"
        fill-rule="evenodd">
        <circle stroke-opacity=".5" cx="18" cy="18" r="16"></circle>
        <path d="M34 18c0-9.94-8.06-16-16-16">
          <animateTransform attributeName="transform" type="rotate"
            from="0 18 18" to="360 18 18" dur="1s" repeatCount="indefinite">
          </animateTransform>
        </path>
      </g>
    </svg>`;
    spinner.insertAdjacentHTML('beforeend', str);
    this.onBufferingStateChange_();
  }

  /**
   * Add fast-forward button on Controls container for moving video some
   * seconds ahead when the video is tapped more than once, video seeks ahead
   * some seconds for every extra tap.
   * @private
   */
  addFastForwardButtonOnControlsContainer_() {
    const hiddenFastForwardContainer = shaka.util.Dom.createHTMLElement('div');
    hiddenFastForwardContainer.classList.add(
        'shaka-hidden-fast-forward-container');
    this.controlsContainer_.appendChild(hiddenFastForwardContainer);

    /** @private {shaka.ui.HiddenFastForwardButton} */
    this.hiddenFastForwardButton_ =
        new shaka.ui.HiddenFastForwardButton(hiddenFastForwardContainer, this);
    this.elements_.push(this.hiddenFastForwardButton_);
  }

  /**
   * Add Rewind button on Controls container for moving video some seconds
   * behind when the video is tapped more than once, video seeks behind some
   * seconds for every extra tap.
   * @private
   */
  addRewindButtonOnControlsContainer_() {
    const hiddenRewindContainer = shaka.util.Dom.createHTMLElement('div');
    hiddenRewindContainer.classList.add(
        'shaka-hidden-rewind-container');
    this.controlsContainer_.appendChild(hiddenRewindContainer);

    /** @private {shaka.ui.HiddenRewindButton} */
    this.hiddenRewindButton_ =
        new shaka.ui.HiddenRewindButton(hiddenRewindContainer, this);
    this.elements_.push(this.hiddenRewindButton_);
  }

  /** @private */
  addControlsButtonPanel_() {
    /** @private {!HTMLElement} */
    this.topControls_ = shaka.util.Dom.createHTMLElement('div');
    this.topControls_.classList.add('shaka-top-controls');
    this.topControls_.classList.add('shaka-no-propagation');
    this.controlsContainer_.appendChild(this.topControls_);

    /** @private {!HTMLElement} */
    this.topControlsButtonPanel_ = shaka.util.Dom.createHTMLElement('div');
    this.topControlsButtonPanel_.classList.add(
        'shaka-controls-top-button-panel');
    this.topControlsButtonPanel_.classList.add(
        'shaka-show-controls-on-mouse-over');
    if (this.config_.enableTooltips) {
      this.topControlsButtonPanel_.classList.add('shaka-tooltips-on');
      this.topControlsButtonPanel_.classList.add('shaka-tooltips-bottom');
    }
    this.topControls_.appendChild(this.topControlsButtonPanel_);

    // Create the elements specified by topControlPanelElements
    for (const name of this.config_.topControlPanelElements) {
      if (shaka.ui.ControlsPanel.elementNamesToFactories_.has(name)) {
        const factory =
            shaka.ui.ControlsPanel.elementNamesToFactories_.get(name);
        const element = factory.create(this.topControlsButtonPanel_, this);
        this.elements_.push(element);
        if (name == 'time_and_duration') {
          const adInfo =
              new shaka.ui.AdInfo(this.topControlsButtonPanel_, this);
          this.elements_.push(adInfo);
        }
      } else {
        shaka.log.alwaysWarn(
            'Unrecognized top control panel element requested:', name);
      }
    }

    // It goes below the top controls, which can take their whole width.
    if (this.config_.enableVrPad) {
      this.elements_.push(new shaka.ui.VRPad(this.topControls_, this));
    }

    /** @private {!HTMLElement} */
    this.bottomControls_ = shaka.util.Dom.createHTMLElement('div');
    this.bottomControls_.classList.add('shaka-bottom-controls');
    this.bottomControls_.classList.add('shaka-no-propagation');
    this.controlsContainer_.appendChild(this.bottomControls_);

    // Overflow menus are supposed to hide once you click elsewhere
    // on the page. The click event listener on window ensures that.
    // However, clicks on the bottom controls don't propagate to the container,
    // so we have to explicitly hide the menus onclick here.
    this.eventManager_.listen(this.bottomControls_, 'click', (e) => {
      // We explicitly deny this measure when clicking on buttons that
      // open submenus in the control panel.
      if (!e.target['closest']('.shaka-overflow-button')) {
        this.hideSettingsMenus();
      }
    });

    this.addAdControls_();

    this.addSeekBar_();

    /** @private {!HTMLElement} */
    this.controlsButtonPanel_ = shaka.util.Dom.createHTMLElement('div');
    this.controlsButtonPanel_.classList.add('shaka-controls-button-panel');
    this.controlsButtonPanel_.classList.add(
        'shaka-show-controls-on-mouse-over');
    this.controlsButtonPanel_.setAttribute('role', 'toolbar');

    if (this.config_.enableTooltips) {
      this.controlsButtonPanel_.classList.add('shaka-tooltips-on');
    }
    this.bottomControls_.appendChild(this.controlsButtonPanel_);

    // Create the elements specified by controlPanelElements
    for (const name of this.config_.controlPanelElements) {
      if (shaka.ui.ControlsPanel.elementNamesToFactories_.has(name)) {
        const factory =
            shaka.ui.ControlsPanel.elementNamesToFactories_.get(name);
        const element = factory.create(this.controlsButtonPanel_, this);
        this.elements_.push(element);
        if (name == 'time_and_duration') {
          const adInfo = new shaka.ui.AdInfo(this.controlsButtonPanel_, this);
          this.elements_.push(adInfo);
        }
      } else {
        shaka.log.alwaysWarn('Unrecognized control panel element requested:',
            name);
      }
    }
  }


  /**
   * Adds a seekbar depending on the configuration.
   * By default an instance of shaka.ui.SeekBar is created
   * This behaviour can be overridden by providing a SeekBar factory using the
   * registerSeekBarFactory function.
   *
   * @private
   */
  addSeekBar_() {
    if (this.config_.addSeekBar) {
      this.seekBar_ = shaka.ui.ControlsPanel.seekBarFactory_.create(
          this.bottomControls_, this);
      this.elements_.push(this.seekBar_);
    } else {
      // Settings menus need to be positioned lower if the seekbar is absent.
      for (const menu of this.menus_) {
        menu.classList.add('shaka-low-position');
      }
      // Tooltips need to be positioned lower if the seekbar is absent.
      const controlsButtonPanel = this.controlsButtonPanel_;
      if (controlsButtonPanel.classList.contains('shaka-tooltips-on')) {
        controlsButtonPanel.classList.add('shaka-tooltips-low-position');
      }
    }
  }

  /**
   * Adds several ads containers.
   *
   * @private
   */
  addAdContainers_() {
    /** @private {HTMLElement} */
    this.clientSideAdContainer_ = shaka.util.Dom.createHTMLElement('div');
    this.clientSideAdContainer_.classList.add('shaka-client-side-ad-container');
    shaka.ui.Utils.setDisplay(this.clientSideAdContainer_, false);
    this.eventManager_.listen(this.clientSideAdContainer_, 'click', () => {
      this.onContainerClick();
    });
    this.videoContainer_.appendChild(this.clientSideAdContainer_);


    /** @private {HTMLElement} */
    this.serverSideAdContainer_ = shaka.util.Dom.createHTMLElement('div');
    this.serverSideAdContainer_.classList.add('shaka-server-side-ad-container');
    shaka.ui.Utils.setDisplay(this.serverSideAdContainer_, false);
    this.eventManager_.listen(this.serverSideAdContainer_, 'click', () => {
      this.onContainerClick();
    });
    this.videoContainer_.appendChild(this.serverSideAdContainer_);
  }

  /**
   * Adds static event listeners.  This should only add event listeners to
   * things that don't change (e.g. Player).  Dynamic elements (e.g. controls)
   * should have their event listeners added when they are created.
   *
   * @private
   */
  addEventListeners_() {
    this.eventManager_.listen(this.player_, 'buffering', () => {
      this.onBufferingStateChange_();
    });
    // Set the initial state, as well.
    this.onBufferingStateChange_();

    // Listen for key down events to detect tab and enable outline
    // for focused elements.
    this.eventManager_.listen(window, 'keydown', (e) => {
      if (this.videoContainer_.ownerDocument.defaultView == window) {
        this.onWindowKeyDown_(/** @type {!KeyboardEvent} */(e));
      }
    });

    // Browsers may consume Escape to exit fullscreen without a key event.
    // Handle the transition as well so an open menu cannot lose its focus.
    let wasFullscreen = this.isFullScreenEnabled();
    this.eventManager_.listen(document, 'fullscreenchange', () => {
      const isFullscreen = this.isFullScreenEnabled();
      if (wasFullscreen && !isFullscreen) {
        this.closeSettingsMenusAndRestoreFocus_();
      }
      wasFullscreen = isFullscreen;
    });

    // Listen for click events to dismiss the settings menus.
    this.eventManager_.listen(window, 'click', () => this.hideSettingsMenus());

    this.eventManager_.listenMulti(this.video_, ['play', 'pause'], () => {
      this.onPlayStateChange_();
    });

    /** @private {shaka.ui.HoldToSpeedUp} */
    this.holdToSpeedUp_ = new shaka.ui.HoldToSpeedUp(this);

    // The pointer of a hold may be moved or released anywhere.  Captured, so
    // that the hold is over before the listeners below see the event.
    this.eventManager_.listen(window, 'pointermove', (e) => {
      this.onHoldPointerMove_(/** @type {!PointerEvent} */ (e));
    }, {capture: true, passive: true});
    this.eventManager_.listenMulti(window, ['pointerup', 'pointercancel'],
        (e) => {
          if (/** @type {!PointerEvent} */ (e).pointerId ==
              this.holdPointerId_) {
            this.endPointerHold_();
          }
        }, {capture: true, passive: true});

    this.eventManager_.listen(this.videoContainer_, 'pointermove', (e) => {
      const event = /** @type {!PointerEvent} */ (e);
      const isTouch = event.pointerType == 'touch';
      // A finger held still to speed up the playback does not show the
      // controls, even if it shakes a little.
      if (isTouch && event.pointerId == this.holdPointerId_) {
        return;
      }
      this.onUserInput_(
          /* mouseMoved= */ !isTouch, /* fingerMoving= */ isTouch);
    });

    // The end of a touch.  The browser cancels the pointer of a finger that
    // pans or zooms the page.  A finger that sped up the playback does not
    // show the controls.
    this.eventManager_.listenMulti(
        this.videoContainer_, ['pointerup', 'pointercancel'], (e) => {
          if (/** @type {!PointerEvent} */ (e).pointerType == 'touch' &&
              !this.swallowHoldClick_) {
            this.onUserInput_();
          }
        });

    this.eventManager_.listen(this.videoContainer_, 'pointerleave', (e) => {
      // A finger leaves when it is lifted.
      if (/** @type {!PointerEvent} */ (e).pointerType != 'touch') {
        this.onMouseLeave_();
      }
    });

    this.eventManager_.listen(this.videoContainer_, 'wheel', () => {
      this.onUserInput_();
    }, {passive: true});

    this.eventManager_.listen(this.castProxy_, 'caststatuschanged', () => {
      this.onCastStatusChange_();
    });

    this.eventManager_.listen(this.vr_, 'vrstatuschanged', () => {
      this.dispatchEvent(new shaka.util.FakeEvent('vrstatuschanged'));
    });

    // Whenever a control gets the focus because of a key, show the focus ring
    // and keep the controls visible: Tab, the arrow keys of TV remotes and
    // spatial navigation, or the UI or the app moving the focus in response
    // to a key, e.g. when a menu opens or closes.  A key that leaves the focus
    // outside the player does not show them.  :focus-visible is not used for
    // this: it is not supported everywhere (e.g. Tizen 3), and a focus() call
    // matches it when the user has not clicked yet.
    this.eventManager_.listen(this.controlsContainer_, 'focusin', () => {
      if (this.lastInputWasKeyboard_ &&
          !this.controlsContainer_.classList.contains(
              'shaka-keyboard-navigation')) {
        this.controlsContainer_.classList.add('shaka-keyboard-navigation');
        this.computeOpacity();
      }
    });

    // Capture these, so that a control that stops the propagation of an event
    // cannot hide it.
    this.eventManager_.listen(window, 'keydown', () => {
      this.lastInputWasKeyboard_ = true;
      this.lastPointerType_ = '';
      this.ignoreHoldContextMenu_ = false;
    }, {capture: true, passive: true});
    const onPointerInput = () => {
      this.lastInputWasKeyboard_ = false;
    };
    this.eventManager_.listen(window, 'pointerdown', onPointerInput,
        {capture: true, passive: true});
    this.eventManager_.listen(window, 'touchstart', onPointerInput,
        {capture: true, passive: true});

    // Hiding, disabling or removing the focused element moves the focus to
    // the body, and the keyboard controls go with it.  See restoreFocus().
    this.eventManager_.listen(this.videoContainer_, 'focusout', (e) => {
      const event = /** @type {!FocusEvent} */ (e);
      const relatedTarget = /** @type {Node} */ (event.relatedTarget);
      if (relatedTarget) {
        // The keyboard moved the focus out of the player, so the controls no
        // longer have to stay shown for it.
        if (!this.videoContainer_.contains(relatedTarget)) {
          this.leaveKeyboardNavigation_();
        }
      } else if (event.target != this.videoContainer_) {
        this.lostFocusElement_ = /** @type {Element} */ (event.target);
        this.lostFocusTimer_.tickAfter(/* seconds= */ 0);
      }
    });

    // Registered before the keyboard playback controls, which skip the keys
    // that the menus use.
    this.eventManager_.listen(this.videoContainer_, 'keydown', (e) => {
      this.onMenuKeyDown_(/** @type {!KeyboardEvent} */(e));
    });

    this.listenForControlsKeyEvents_(this.videoContainer_,
        () => !this.config_.enableKeyboardPlaybackControlsInWindow &&
              !this.isFullScreenEnabled());
    this.listenForControlsKeyEvents_(window,
        () => this.videoContainer_.ownerDocument.defaultView == window &&
              (this.config_.enableKeyboardPlaybackControlsInWindow ||
               this.isFullScreenEnabled()));

    this.eventManager_.listen(
        this.adManager_, shaka.ads.Utils.AD_STARTED, () => {
          this.ad_ = this.adManager_.getCurrentAd();
          this.showAdUI();
          this.onBufferingStateChange_();
          this.updateAudioOnlyPoster_();
        });

    this.eventManager_.listen(
        this.adManager_, shaka.ads.Utils.AD_STOPPED, () => {
          this.ad_ = null;
          this.hideAdUI();
          this.onBufferingStateChange_();
          this.updateAudioOnlyPoster_();
        });

    if (screen.orientation) {
      this.eventManager_.listen(screen.orientation, 'change', async () => {
        await this.onScreenRotation_();
      });
    }
  }


  /**
   * When a mobile device is rotated to landscape layout, and the video is
   * loaded, make the demo app go into fullscreen.
   * Similarly, exit fullscreen when the device is rotated to portrait layout.
   * @private
   */
  async onScreenRotation_() {
    if (!this.video_ ||
        this.video_.readyState == 0 ||
        this.castProxy_.isCasting() ||
        !this.config_.enableFullscreenOnRotation ||
        !this.isFullScreenSupported()) {
      return;
    }

    if (screen.orientation.type.includes('landscape') &&
        !this.isFullScreenEnabled()) {
      await this.enterFullScreen_();
    } else if (screen.orientation.type.includes('portrait') &&
      this.isFullScreenEnabled()) {
      await this.exitFullScreen_();
    }
  }


  /**
   * Shows the controls and the cursor for some user input, and hides them
   * after some time without any.
   * Hiding the cursor when the mouse stops moving seems to be the only
   * decent UX in fullscreen mode.  Since we can't use pure CSS for that,
   * we use events both in and out of fullscreen mode.
   *
   * @param {boolean=} mouseMoved True if a mouse or a pen moved.
   * @param {boolean=} fingerMoving True if a finger is moving: the controls
   *   stay shown until it is lifted.
   * @private
   */
  onUserInput_(mouseMoved = false, fingerMoving = false) {
    // Disable blue outline for focused elements for mouse navigation.
    if (mouseMoved) {
      this.controlsContainer_.classList.remove('shaka-keyboard-navigation');
      this.computeOpacity();
    }

    // Use the cursor specified in the CSS file.
    this.videoContainer_.classList.remove('no-cursor');

    this.recentMouseMovement_ = true;

    // Make sure we are not about to hide the settings menus and then force them
    // open.
    this.hideSettingsMenusTimer_.stop();

    if (!this.isOpaque()) {
      // Only update the time and seek range on mouse movement if it's the very
      // first movement and we're about to show the controls.  Otherwise, the
      // seek bar will be updated much more rapidly during mouse movement.  Do
      // this right before making it visible.
      this.updateTimeAndSeekRange_();
      this.computeOpacity();
    }

    // Hide the cursor when the mouse stops moving.
    // Only applies while the cursor is over the video container.
    this.mouseStillTimer_.stop();

    if (!fingerMoving) {
      this.mouseStillTimer_.tickAfter(/* seconds= */ 3);
    }
  }

  /** @private */
  onMouseLeave_() {
    // Stop the timer and invoke the callback now to hide the controls.  If we
    // don't, the opacity style we set in onUserInput_ will continue to override
    // the opacity in CSS and force the controls to stay visible.
    this.mouseStillTimer_.tickNow();
  }

  /**
   * This callback is for when we are pretty sure that the mouse has stopped
   * moving (aka the mouse is still). This method should only be called via
   * |mouseStillTimer_|. If this behaviour needs to be invoked directly, use
   * |mouseStillTimer_.tickNow()|.
   *
   * @private
   */
  onMouseStill_() {
    if (this.shouldShowUIAlways_()) {
      return;
    }
    // Hide the cursor.
    this.videoContainer_.classList.add('no-cursor');
    this.recentMouseMovement_ = false;
    this.computeOpacity();
  }

  /**
   * @return {boolean} true if any relevant elements are hovered.
   * @private
   */
  isHovered_() {
    if (!window.matchMedia('hover: hover').matches) {
      // This is primarily a touch-screen device, so the :hover query below
      // doesn't make sense.  In spite of this, the :hover query on an element
      // can still return true on such a device after a touch ends.
      // See https://bit.ly/34dBORX for details.
      return false;
    }

    return this.showOnHoverControls_.some((element) => {
      return element.matches(':hover');
    });
  }

  /**
   * @param {boolean=} animate Whether the text containers move with their
   *   CSS transition.
   * @private
   */
  computeShakaTextContainerSize_(animate = true) {
    const element = this.videoContainer_.getElementsByClassName(
        'shaka-text-container')[0];
    if (!element) {
      return;
    }
    const bottom = this.isOpaque() ? this.bottomControls_.clientHeight : 0;
    if (animate) {
      element.style.bottom = bottom + 'px';
    } else {
      element.style.transition = 'none';
      element.style.bottom = bottom + 'px';
      // Apply the position before the transition comes back.
      element.getBoundingClientRect();
      element.style.transition = '';
    }
  }

  /**
   * Hides the focus ring, and lets the controls hide again, once the focus
   * has left the player.
   *
   * @private
   */
  leaveKeyboardNavigation_() {
    if (this.controlsContainer_.classList.contains(
        'shaka-keyboard-navigation')) {
      this.controlsContainer_.classList.remove('shaka-keyboard-navigation');
      this.computeOpacity();
    }
  }

  /**
   * Recompute whether the controls should be shown or hidden.
   */
  computeOpacity() {
    const adIsPaused = this.ad_ ? this.ad_.isPaused() : false;
    const videoIsPaused = this.video_.paused && !this.isSeeking_ &&
        this.config_.showUIOnPaused;
    const keyboardNavigationMode = this.controlsContainer_.classList.contains(
        'shaka-keyboard-navigation');

    // Keep showing the controls if the ad or video is paused, there has been
    // recent mouse movement, we're in keyboard navigation, or one of a special
    // class of elements is hovered.
    if (adIsPaused ||
        ((!this.ad_ || !this.ad_.isLinear()) && videoIsPaused) ||
        this.recentMouseMovement_ ||
        keyboardNavigationMode ||
        this.isHovered_()) {
      // Only refresh when the controls actually become visible. While they
      // are shown, timeAndSeekRangeTimer_ is what keeps them up-to-date;
      // repeating that here would run it on every mouse move.
      if (this.controlsContainer_.getAttribute('shown') == null) {
        this.updateTimeAndSeekRange_();
        this.controlsContainer_.setAttribute('shown', 'true');
        this.dispatchVisibilityEvent_();
        this.computeShakaTextContainerSize_();
      }
      this.fadeControlsTimer_.stop();
    } else {
      this.fadeControlsTimer_.tickAfter(/* seconds= */ this.config_.fadeDelay);
    }
    if (this.anySettingsMenusAreOpen()) {
      this.topControlsButtonPanel_.classList.remove('shaka-tooltips-on');
      this.controlsButtonPanel_.classList.remove('shaka-tooltips-on');
      this.bigButtonsContainer_?.classList.remove('shaka-tooltips-on');
    }
  }

  /**
   * Reset the timings of the last touch event to prevent current timings from
   * interfering with future operations
   */
  resetLastTouchEventTime() {
    this.lastContainerTouchEventTime_ = null;
  }

  /**
   * Remembers a tap that showed the hidden controls, so that another tap
   * right after it makes a double tap.
   *
   * @private
   */
  rememberTapOnHiddenControls_() {
    if (this.isPlayingVR() && this.vr_.isClickFromGesture()) {
      // The finger moved the view of VR content, so it did not tap the video,
      // and the next tap does not make a double tap with it.
      this.resetLastTouchEventTime();
      return;
    }
    const hadTap = this.lastContainerTouchEventTime_ != null;
    this.resetLastTouchEventTime();
    if (!hadTap) {
      this.lastContainerTouchEventTime_ = Date.now();
    }
  }

  /**
   * Manages a tap on the shown controls.  A drag of the finger is not a tap:
   * it has no click.
   *
   * @private
   */
  onContainerTap_() {
    if (!this.video_.duration) {
      // Can't play yet, so this is a plain click.
      this.onContainerClick();
      return;
    }

    if (this.isPlayingVR() && this.vr_.isClickFromGesture()) {
      // The finger stopped the view of VR content, so it did not tap the
      // video, and the next tap does not make a double tap with it.
      this.resetLastTouchEventTime();
      return;
    }

    if (this.contextMenuOpenedByTouch_ && this.anyContextMenusAreOpen()) {
      // This tap ends the long-press that just opened the context menu.  Keep
      // the menu open (matching desktop right-click behavior); a subsequent
      // tap will close it through the normal path below.
      this.contextMenuOpenedByTouch_ = false;
      return;
    }

    const hadTap = this.lastContainerTouchEventTime_ != null;
    this.onContainerClick(/* fromTouchEvent= */ true);
    if (!hadTap || this.lastContainerTouchEventTime_ != null) {
      this.lastContainerTouchEventTime_ = Date.now();
    }
  }

  /**
   * Manage the container click.
   * @param {boolean=} fromTouchEvent
   */
  onContainerClick(fromTouchEvent = false) {
    // The click that ends a drag of the view of VR content is not a click on
    // the video.
    if (!this.enabled_ ||
        (this.isPlayingVR() && this.vr_.isClickFromGesture())) {
      return;
    }

    if (this.anyContextMenusAreOpen()) {
      this.hideContextMenus();
    } else if (this.anySettingsMenusAreOpen()) {
      this.hideSettingsMenusTimer_.tickNow();
    } else if (fromTouchEvent && this.isOpaque()) {
      const doubleTapTime = 1000;
      const supportFullscreen = this.config_.doubleClickForFullscreen &&
          this.isFullScreenSupported();
      if (supportFullscreen && this.lastContainerTouchEventTime_ &&
          Date.now() - this.lastContainerTouchEventTime_ < doubleTapTime) {
        if (this.config_.singleClickForPlayAndPause) {
          this.playPausePresentation();
        } else {
          this.hideUITimer_.stop();
        }
        this.toggleFullScreen();
        this.resetLastTouchEventTime();
      } else if (this.config_.singleClickForPlayAndPause) {
        this.playPausePresentation();
      } else {
        if (supportFullscreen) {
          this.hideUITimer_.tickAfter(doubleTapTime / 1000);
        } else {
          this.hideUITimer_.tickNow();
        }
      }
    } else if (this.config_.singleClickForPlayAndPause) {
      this.playPausePresentation();
    }
  }

  /** @private */
  onCastStatusChange_() {
    const isCasting = this.castProxy_.isCasting();
    this.dispatchEvent(new shaka.util.FakeEvent(
        'caststatuschanged', (new Map()).set('newStatus', isCasting)));

    if (isCasting) {
      if (this.controlsContainer_.getAttribute('casting') == null) {
        this.controlsContainer_.setAttribute('casting', 'true');
        this.dispatchVisibilityEvent_();
      }
    } else {
      if (this.controlsContainer_.getAttribute('casting') != null) {
        this.controlsContainer_.removeAttribute('casting');
        this.dispatchVisibilityEvent_();
      }
    }
    this.updateAudioOnlyPoster_();
  }

  /** @private */
  onPlayStateChange_() {
    this.computeOpacity();
  }

  /**
   * @param {!EventTarget} target
   * @param {function():boolean} condition
   * @private
   */
  listenForControlsKeyEvents_(target, condition) {
    this.eventManager_.listen(target, 'keydown', (e) => {
      if (condition()) {
        this.onControlsKeyDown_(/** @type {!KeyboardEvent} */(e));
      }
    });
    this.eventManager_.listen(target, 'keyup', (e) => {
      if (condition()) {
        this.onControlsKeyUp_(/** @type {!KeyboardEvent} */(e));
      }
    });
  }

  /**
   * Support controls with keyboard inputs.
   * @param {!KeyboardEvent} event
   * @private
   */
  onControlsKeyDown_(event) {
    // A menu with the focus already used the key.  See onMenuKeyDown_().
    if (event.defaultPrevented) {
      return;
    }

    if (!this.config_.enableKeyboardPlaybackControls ||
        !this.player_.getAssetUri()) {
      return;
    }

    const activeElement = this.videoContainer_.ownerDocument.activeElement;
    if (activeElement) {
      const tagName = activeElement.tagName.toLowerCase();
      if (tagName == 'input' &&
          !activeElement.classList.contains('shaka-range-element')) {
        return;
      }
      const isEditable = tagName == 'textarea' || tagName == 'select' ||
      /** @type {!HTMLElement} */ (activeElement).isContentEditable;
      if (isEditable) {
        return;
      }
    }

    const isFullscreen = this.isFullScreenEnabled();
    const isControlsFocused = Boolean(activeElement &&
        this.controlsContainer_.contains(activeElement));
    const isContainerFocused = Boolean(activeElement &&
        this.videoContainer_.contains(activeElement));

    if (!isFullscreen && !isContainerFocused && activeElement &&
        activeElement.closest &&
        activeElement.closest('.shaka-video-container')) {
      return;
    }

    const isSeekBar = isControlsFocused && activeElement.classList ?
        activeElement.classList.contains('shaka-seek-bar') : false;
    // Other sliders, such as the volume bar, use the arrow keys themselves.
    const isOtherRange = isControlsFocused && activeElement.classList ?
        activeElement.classList.contains('shaka-range-element') &&
        !isSeekBar : false;

    // From here on, the player either has the focus or the app asked for the
    // keys of the whole window, so the shortcuts act the same way in and out
    // of fullscreen.  Only the focused control may need a key for itself.

    // Show the control panel if it is on focus or any button is pressed.
    if (isControlsFocused) {
      this.onUserInput_();
    }

    const shortcut = this.getShortcut_(event);
    if (shortcut && shortcut.startsWith('vr_')) {
      this.onVrKeyDown_(event, shortcut);
      return;
    }

    // Keep the browser and system shortcuts, such as Ctrl+1 to switch tabs.
    if (!shortcut && (event.ctrlKey || event.metaKey)) {
      return;
    }

    // The distance and the direction of each seek.  A distance of 0 or less
    // turns the shortcut off.
    /** @type {!Object<string, !Array<number>>} */
    const seeks = {
      'small_rewind': [this.config_.keyboardSeekDistance, -1],
      'small_fast_forward': [this.config_.keyboardSeekDistance, 1],
      'seek_backward': [this.config_.seekButtonDistance, -1],
      'seek_forward': [this.config_.seekButtonDistance, 1],
      'large_rewind': [this.config_.keyboardLargeSeekDistance, -1],
      'large_fast_forward': [this.config_.keyboardLargeSeekDistance, 1],
    };
    const seek = shortcut && seeks[shortcut];
    if (seek) {
      // Another focused slider, such as the volume bar, uses the arrow keys
      // itself.
      if (this.seekBar_ && seek[0] > 0 &&
          !(isOtherRange && shortcut.startsWith('small_'))) {
        event.preventDefault();
        this.seekIncrement(seek[0] * seek[1]);
      }
      return;
    }

    switch (shortcut) {
      // Jump to the beginning of the video's seek range.
      case 'home':
        if (this.seekBar_) {
          event.preventDefault();
          this.seek_(this.player_.seekRange().start);
        }
        break;
      // Jump to the end of the video's seek range.
      case 'end':
        if (this.seekBar_) {
          event.preventDefault();
          this.seek_(this.player_.seekRange().end);
        }
        break;
      case 'captions': {
        if (!this.lastSelectedTextTrack_) {
          break;
        }
        const tracks = this.player_.getTextTracks();
        const hasTrack = tracks.some((track) => track.active);
        if (hasTrack) {
          this.player_.selectTextTrack();
        } else {
          this.player_.selectTextTrack(this.lastSelectedTextTrack_);
        }
        break;
      }
      case 'fullscreen':
        if (this.isFullScreenSupported()) {
          this.toggleFullScreen();
        }
        break;
      case 'mute':
        if (this.ad_ && this.ad_.isLinear()) {
          this.ad_.setMuted(!this.ad_.isMuted());
        } else {
          this.localVideo_.muted = !this.localVideo_.muted;
        }
        break;
      case 'picture_in_picture':
        if (this.isPiPAllowed()) {
          this.togglePiP();
        }
        break;
      case 'increase_video_speed':
      case 'decrease_video_speed': {
        const rates = this.config_.playbackRates;
        const index = rates.indexOf(this.player_.getPlaybackRate());
        const rate = rates[
            index + (shortcut == 'increase_video_speed' ? 1 : -1)];
        if (index > -1 && rate != null) {
          this.player_.trickPlay(rate, /* useTrickPlayTrack= */ false);
        }
        break;
      }
      case 'play':
        this.onPlayKeyDown_(event, isControlsFocused && !isSeekBar);
        break;
      case 'take_screenshot':
        this.takeScreenshot();
        break;
      case 'last_frame':
        // Return to previous frame
        this.frameByFrame_(-1);
        break;
      case 'next_frame':
        // Advance to next frame
        this.frameByFrame_(1);
        break;
      case 'previous_video':
      case 'next_video': {
        const index = this.queueManager_.getCurrentItemIndex();
        const target = index + (shortcut == 'next_video' ? 1 : -1);
        if (index >= 0 && target >= 0 &&
            target < this.queueManager_.getItems().length) {
          event.preventDefault();
          this.queueManager_.playItem(target);
        }
        break;
      }
      case 'previous_chapter':
      case 'next_chapter': {
        if (!this.seekBar_ || this.ad_) {
          break;
        }
        this.updateTimeAndSeekRange_();
        const start = this.getChapterStart_(shortcut == 'next_chapter');
        if (start != null) {
          event.preventDefault();
          this.seek_(start);
        }
        break;
      }
      case 'increase_captions_size':
      case 'decrease_captions_size': {
        // The style can be changed before the text is shown, as in the menus.
        if (!this.config_.captionsStyles ||
            !this.player_.getTextTracks().length) {
          break;
        }
        const increase = shortcut == 'increase_captions_size';
        const current =
            this.player_.getConfiguration().textDisplayer.fontScaleFactor;
        // The current size may be one that the list does not have.  The
        // nearest size in the direction of the change comes first.
        const size = this.config_.captionsFontScaleFactors
            .filter((size) => increase ? size > current : size < current)
            .sort((a, b) => increase ? a - b : b - a)[0];
        if (size) {
          event.preventDefault();
          this.player_.configure('textDisplayer.fontScaleFactor', size);
        }
        break;
      }
    }

    if (shortcut) {
      return;
    }

    const key = event.key.toLowerCase();
    // older browsers might return spacebar instead of a space character
    if (key == ' ' || key == 'spacebar') {
      this.onPlayKeyDown_(event, isControlsFocused && !isSeekBar);
    } else if (/^[0-9]$/.test(key) && !this.ad_) {
      // Jump to percentage in the video
      const seekRange = this.player_.seekRange();
      const length = seekRange.end - seekRange.start;
      if (length > 0) {
        event.preventDefault();
        this.seek_(seekRange.start + length * Number(key) / 10);
      }
    }
  }

  /**
   * Plays or pauses with the keyboard.
   *
   * @param {!KeyboardEvent} event
   * @param {boolean} isButtonFocused Whether a control that handles the space
   *   key itself has the focus.  The seek bar does nothing with it.
   * @private
   */
  onPlayKeyDown_(event, isButtonFocused) {
    const key = event.key.toLowerCase();
    const isSpace = key == ' ' || key == 'spacebar';
    if (isButtonFocused && isSpace) {
      return;
    }
    event.preventDefault();
    if (!isSpace) {
      this.playPausePresentation();
    } else if (!event.repeat) {
      // A held key repeats; the first press is the one that counts.
      this.onSpaceKeyDown_();
    }
  }

  /**
   * Finds the shortcut of a key press.
   *
   * @param {!KeyboardEvent} event
   * @return {?string} The name of the shortcut in the configuration.
   * @private
   */
  getShortcut_(event) {
    const key = event.key.toLowerCase();
    const isPlayingVR = this.isPlayingVR();
    // The numeric keypad zooms the VR view, so that the other plus and minus
    // keys still change the size of the subtitles.
    // KeyboardEvent.DOM_KEY_LOCATION_NUMPAD, which Closure does not inline.
    const isNumpad = event.location == 3;
    if (isPlayingVR && isNumpad) {
      if (key == '+') {
        return 'vr_zoom_in';
      } else if (key == '-') {
        return 'vr_zoom_out';
      }
    }
    // Windows reports AltGr as both Ctrl and Alt.
    const isAltGraph = !!event.getModifierState &&
        event.getModifierState('AltGraph');
    // Some keyboard layouts type characters, such as '[', with Alt.
    const isCharacter = key.length == 1;
    const ctrl = event.ctrlKey && !isAltGraph;
    const alt = event.altKey && !isAltGraph && !isCharacter;
    const shortcuts = this.config_.shortcuts;
    let exact = null;
    let withoutShift = null;
    for (const name of Object.keys(shortcuts)) {
      const isVR = name.startsWith('vr_');
      const parsed = shaka.ui.Controls.parseShortcut_(shortcuts[name]);
      if ((isVR && !isPlayingVR) || parsed.key != key || parsed.ctrl != ctrl ||
          parsed.alt != alt || parsed.meta != event.metaKey) {
        continue;
      }
      // The VR keys come first while they are in use.
      if (parsed.shift == event.shiftKey) {
        if (isVR) {
          return name;
        }
        exact = exact || name;
      } else if (!parsed.shift) {
        // Shift may be needed to type the key itself, such as '>'.
        withoutShift = isVR ? name : withoutShift || name;
      }
    }
    return exact || withoutShift;
  }

  /**
   * Splits a shortcut, such as 'Shift+N', into its modifiers and its key.
   *
   * @param {string} shortcut
   * @return {{key: string, ctrl: boolean, alt: boolean, shift: boolean,
   *           meta: boolean}}
   * @private
   */
  static parseShortcut_(shortcut) {
    const parts = shortcut.toLowerCase().split('+');
    let key = parts.pop();
    // The key itself may be a plus sign, as in '+' or 'Shift++'.
    if (key == '' && parts.length) {
      parts.pop();
      key = '+';
    }
    const has = (name) => parts.includes(name);
    // Apple keyboards name Alt and Meta Option and Command.
    return {
      key,
      ctrl: has('ctrl') || has('control'),
      alt: has('alt') || has('option'),
      shift: has('shift'),
      meta: has('meta') || has('cmd') || has('command'),
    };
  }

  /**
   * Finds the start of the chapter before or after the current one.
   *
   * @param {boolean} next
   * @return {?number}
   * @private
   */
  getChapterStart_(next) {
    const starts = this.getChapters().map((chapter) => chapter.startTime)
        .sort((a, b) => a - b);
    if (!starts.length) {
      return null;
    }
    // A seek may land a little before the start of a chapter.
    const time = this.getDisplayTime() + 0.25;
    let current = -1;
    while (current + 1 < starts.length && starts[current + 1] <= time) {
      current++;
    }
    if (next) {
      return current + 1 < starts.length ? starts[current + 1] : null;
    }
    if (current < 0) {
      return null;
    }
    // The first chapter has none before it, so go back to its start.
    return starts[Math.max(current - 1, 0)];
  }

  /**
   * Turns and zooms the view of VR content with the keyboard.
   *
   * @param {!KeyboardEvent} event
   * @param {string} shortcut
   * @private
   */
  onVrKeyDown_(event, shortcut) {
    /** @type {!Object<string, !Array<number>>} */
    const directions = {
      'vr_look_left': [-1, 0],
      'vr_look_right': [1, 0],
      'vr_look_up': [0, 1],
      'vr_look_down': [0, -1],
    };
    const direction = directions[shortcut];
    if (direction) {
      // The view keeps turning until the key is released, so the repeated
      // events of a held key change nothing.
      if (!event.repeat) {
        this.vr_.startLooking(event.key, direction[0], direction[1]);
      }
    } else if (shortcut == 'vr_zoom_in') {
      this.vr_.zoomStep(1);
    } else if (shortcut == 'vr_zoom_out') {
      this.vr_.zoomStep(-1);
    }
    event.preventDefault();
  }

  /**
   * Support controls with keyboard inputs.
   * @param {!KeyboardEvent} event
   * @private
   */
  onControlsKeyUp_(event) {
    // When the key is released, remove it from the pressed keys set.
    this.pressedKeys_.delete(event.key);

    const key = event.key.toLowerCase();
    if (this.spaceKeyHeld_ && (key == ' ' || key == 'spacebar')) {
      event.preventDefault();
      this.spaceKeyHeld_ = false;
      // A pause, or anything else that ended the hold meanwhile, means the
      // release must not toggle the playback.
      const holding = this.holdToSpeedUp_.isHolding();
      const spedUp = this.holdToSpeedUp_.end();
      if (holding && !spedUp && this.pauseOnSpaceKeyUp_ &&
          !this.presentationIsPaused()) {
        this.playPausePresentation();
      }
    }
  }

  /**
   * Plays or pauses the presentation for the space key, which can also be held
   * down to speed up the playback.  See shaka.ui.HoldToSpeedUp.
   * @private
   */
  onSpaceKeyDown_() {
    this.spaceKeyHeld_ = false;
    if (!this.enabled_ || !this.holdToSpeedUp_.isEnabled()) {
      this.playPausePresentation();
      return;
    }

    // If the presentation is playing, a short press pauses it when the key is
    // released, so that holding the key does not pause it first.  Otherwise,
    // play right away; if the key is held, the playback speeds up once it has
    // started, and is paused again when the key is released.
    const wasPaused = this.presentationIsPaused();
    this.pauseOnSpaceKeyUp_ = this.holdToSpeedUp_.canSpeedUp();
    if (!this.pauseOnSpaceKeyUp_) {
      this.playPausePresentation();
    }
    this.spaceKeyHeld_ = true;
    this.holdPointerId_ = null;
    this.holdToSpeedUp_.begin(wasPaused);
  }

  /**
   * Starts a hold to speed up the playback when a pointer is pressed on the
   * video.  See shaka.ui.HoldToSpeedUp.
   *
   * @param {!PointerEvent} event
   * @private
   */
  onHoldPointerDown_(event) {
    if (!event.isPrimary) {
      // Another finger, e.g. to pinch.  The browser does not cancel the first
      // one (iOS), so end the hold now.
      this.endPointerHold_();
      return;
    }
    this.endPointerHold_();
    this.swallowHoldClick_ = false;
    this.ignoreHoldContextMenu_ = false;

    const target = /** @type {!Element} */ (event.target);
    if (!this.enabled_ || !this.holdToSpeedUp_.isEnabled() ||
        !this.video_.duration ||
        (event.pointerType != 'touch' && event.button != 0) ||
        target.closest('button, input, .shaka-no-propagation') ||
        this.anySettingsMenusAreOpen() || this.anyContextMenusAreOpen()) {
      return;
    }

    this.holdPointerId_ = event.pointerId;
    this.holdPointerType_ = event.pointerType;
    this.holdStartX_ = event.clientX;
    this.holdStartY_ = event.clientY;
    this.spaceKeyHeld_ = false;
    // The press does not play or pause the presentation, its click does.  So
    // a hold plays a paused presentation once it speeds it up, and pauses it
    // again when it ends.
    this.holdToSpeedUp_.begin(
        this.presentationIsPaused(), /* playIfPaused= */ true);
  }

  /**
   * @param {!PointerEvent} event
   * @private
   */
  onHoldPointerMove_(event) {
    if (event.pointerId != this.holdPointerId_) {
      return;
    }
    const isTouch = event.pointerType == 'touch';
    if (!isTouch && !(event.buttons & 1)) {
      // The button was released where we could not see it.
      this.endPointerHold_();
      return;
    }
    if (this.holdToSpeedUp_.isSpedUp()) {
      // Once sped up, the pointer may move freely.
      return;
    }
    // Moving before the hold speeds up the playback makes a drag, e.g. of the
    // view of VR content.
    const slop = isTouch ? 10 : 4;
    if (Math.abs(event.clientX - this.holdStartX_) > slop ||
        Math.abs(event.clientY - this.holdStartY_) > slop) {
      this.endPointerHold_();
    }
  }

  /**
   * Ends the hold of a pointer, if any.  If the hold sped up the playback, or
   * something else ended it meanwhile, its click does nothing.
   *
   * @private
   */
  endPointerHold_() {
    if (this.holdPointerId_ == null) {
      return;
    }
    this.holdPointerId_ = null;
    const holding = this.holdToSpeedUp_.isHolding();
    const spedUp = this.holdToSpeedUp_.end();
    if (!holding || spedUp) {
      this.swallowHoldClick_ = true;
      if (this.holdPointerType_ == 'touch') {
        // The next tap does not make a double tap with this one.
        this.resetLastTouchEventTime();
        this.ignoreHoldContextMenu_ = spedUp;
      }
    }
  }

  /**
   * Called both as an event listener and directly by the controls to initialize
   * the buffering state.
   * @private
   */
  onBufferingStateChange_() {
    if (!this.enabled_ || !this.spinnerContainer_) {
      return;
    }

    if (this.ad_ && this.ad_.isClientRendering() && this.ad_.isLinear()) {
      shaka.ui.Utils.setDisplay(this.spinnerContainer_, false);
      return;
    }

    shaka.ui.Utils.setDisplay(
        this.spinnerContainer_, this.player_.isBuffering());
  }

  /**
   * @return {boolean}
   * @export
   */
  isOpaque() {
    if (!this.enabled_) {
      return false;
    }

    return this.controlsContainer_.getAttribute('shown') != null ||
        this.controlsContainer_.getAttribute('casting') != null;
  }

  /**
   * @return {boolean}
   * @export
   */
  canTakeScreenshot() {
    let available = true;
    if (this.isPlayingVR()) {
      available = false;
    }
    if (available && this.castProxy_.isCasting()) {
      available = false;
    }
    if (available &&
        (this.player_.drmInfo() || this.player_.isPlayingAudioOnly())) {
      available = false;
    }
    if (available && this.ad_) {
      available = false;
    }
    if (available && this.player_.isRemotePlayback()) {
      available = false;
    }
    return available;
  }

  /**
   * Saves the current video frame as an image.
   * When <code>format</code> or <code>imageQuality</code> are not given, the
   * <code>saveScreenshotFormat</code> and <code>saveScreenshotQuality</code>
   * UI configurations are used.  The file name always comes from the
   * <code>saveScreenshotName</code> UI configuration.
   *
   * @param {string=} format
   * @param {number=} imageQuality
   * @export
   */
  takeScreenshot(format, imageQuality) {
    if (!this.canTakeScreenshot()) {
      return;
    }
    if (!format) {
      format = this.config_.saveScreenshotFormat;
    }
    if (imageQuality == null) {
      imageQuality = this.config_.saveScreenshotQuality;
    }
    const mimeType = `image/${format === 'jpg' ? 'jpeg' : format}`;
    const canvas = /** @type {!HTMLCanvasElement}*/ (
      document.createElement('canvas'));
    const context = /** @type {CanvasRenderingContext2D} */ (
      canvas.getContext('2d'));

    const video = /** @type {!HTMLVideoElement} */ (this.localVideo_);

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);

    const dataURL = canvas.toDataURL(mimeType, imageQuality);

    const downloadLink = /** @type {!HTMLAnchorElement}*/ (
      document.createElement('a'));
    downloadLink.href = dataURL;
    downloadLink.download = this.config_.saveScreenshotName(video, format);
    downloadLink.click();
  }

  /**
   * @return {boolean}
   * @export
   */
  canCopyVideoFrameToClipboard() {
    let available = this.canTakeScreenshot();
    if (!navigator.clipboard || !navigator.clipboard.write) {
      available = false;
    }
    return available;
  }

  /**
   * Copy the current video frame to the clipboard as an image.
   *
   * If the browser lacks support for the Clipboard API, no action will be
   * taken.
   * If the format is not support by the Clipboard API, no action will be
   * taken.
   *
   * @param {string=} format
   * @param {number=} imageQuality
   * @export
   */
  copyVideoFrameToClipboard(format = 'png', imageQuality = 1) {
    if (!this.canCopyVideoFrameToClipboard()) {
      return;
    }
    const mimeType = `image/${format === 'jpg' ? 'jpeg' : format}`;
    if (!ClipboardItem.supports(mimeType)) {
      return;
    }
    const canvas = /** @type {!HTMLCanvasElement}*/ (
      document.createElement('canvas'));
    const context = /** @type {CanvasRenderingContext2D} */ (
      canvas.getContext('2d'));

    const video = /** @type {!HTMLVideoElement} */ (this.localVideo_);

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);

    // Convert canvas to blob and copy to clipboard
    canvas.toBlob((blob) => {
      if (blob) {
        const item = new ClipboardItem({[mimeType]: blob});
        navigator.clipboard.write([item]).catch((error) => {
          shaka.log.error('Failed to copy image to clipboard:', error);
        });
      }
    }, mimeType, imageQuality);
  }

  /**
   * @private
   */
  dispatchVisibilityEvent_() {
    if (this.isOpaque()) {
      this.dispatchEvent(new shaka.util.FakeEvent('showingui'));
    } else {
      this.dispatchEvent(new shaka.util.FakeEvent('hidingui'));
    }
  }

  /**
   * @param {number} step
   * @private
   */
  frameByFrame_(step) {
    if ((this.ad_ && this.ad_.isLinear()) ||
        this.player_.isPlayingAudioOnly()) {
      return;
    }
    const videoTrack = this.player_.getVideoTracks().find((t) => t.active);
    if (!videoTrack || !videoTrack.frameRate) {
      return;
    }
    // Take over from a seek bar drag before pausing, since ending that drag
    // would otherwise resume playback right after.
    if (this.seekBar_) {
      this.seekBar_.endMouseInteraction();
    }
    if (!this.video_.paused) {
      this.video_.pause();
    }
    this.updateTimeAndSeekRange_();
    const frameTime = 1 / videoTrack.frameRate;
    const newTime = this.getDisplayTime() + frameTime * step;
    if (newTime >= 0 && newTime <= this.player_.seekRange().end &&
        this.video_.currentTime !== newTime) {
      this.seek_(newTime);
    }
  }

  /**
   * Update the video's current time based on the keyboard operations.
   *
   * @param {number} currentTime
   * @param {boolean=} fastSeek
   * @private
   */
  seek_(currentTime, fastSeek = false) {
    goog.asserts.assert(
        this.seekBar_, 'Caller of seek_ must check for seekBar_ first!');
    // If the user is dragging the seek bar, this seek takes over from that
    // drag.  Otherwise the drag would keep the bar frozen where the pointer
    // is and undo this seek when the button is released.
    this.seekBar_?.endMouseInteraction();
    if (fastSeek && 'fastSeek' in this.video_) {
      this.video_.fastSeek(currentTime);
    } else {
      this.video_.currentTime = currentTime;
    }
    this.updateTimeAndSeekRange_();
  }

  /**
   * @param {number} increment
   */
  seekIncrement(increment) {
    this.updateTimeAndSeekRange_();
    this.seek_(this.getDisplayTime() + increment);
  }

  /**
   * @param {number} value
   * @param {boolean} fastSeek
   */
  seekTo(value, fastSeek) {
    this.seek_(value, fastSeek);
  }

  /**
   * Called when the seek range or current time need to be updated.
   * @private
   */
  updateTimeAndSeekRange_() {
    if (this.seekBar_) {
      this.seekBar_.setValue(this.video_.currentTime);
      this.seekBar_.update();

      if (this.seekBar_.isShowing()) {
        for (const menu of this.menus_) {
          menu.classList.remove('shaka-low-position');
        }
        const controlsButtonPanel = this.controlsButtonPanel_;
        if (controlsButtonPanel.classList.contains('shaka-tooltips-on')) {
          controlsButtonPanel.classList.remove('shaka-tooltips-low-position');
        }
      } else {
        for (const menu of this.menus_) {
          menu.classList.add('shaka-low-position');
        }
        const controlsButtonPanel = this.controlsButtonPanel_;
        if (controlsButtonPanel.classList.contains('shaka-tooltips-on')) {
          controlsButtonPanel.classList.add('shaka-tooltips-low-position');
        }
      }
    }

    this.dispatchEvent(new shaka.util.FakeEvent('timeandseekrangeupdated'));
  }

  /**
   * Add behaviors for keyboard navigation.
   * 1. Add blue outline for focused elements.
   * 2. Allow exiting overflow settings menus by pressing Esc key.
   * 3. Tab and Shift+Tab leave an open settings menu, which closes it, as
   *    described by the ARIA Authoring Practices for menu buttons.  The arrow
   *    keys move the focus inside the menu.  See onMenuKeyDown_().
   *
   * @param {!KeyboardEvent} event
   * @private
   */
  onWindowKeyDown_(event) {
    // Add the key to the pressed keys set when it's pressed.
    this.pressedKeys_.add(event.key);

    const anySettingsMenusAreOpen = this.anySettingsMenusAreOpen();

    // If escape key was pressed, close any open settings menus.
    if (event.key == 'Escape') {
      this.closeSettingsMenusAndRestoreFocus_();
      // Tooltips are CSS-only, so hide them until the pointer or the focus
      // moves (WCAG 1.4.13). This must come after the focus is restored,
      // since moving the focus shows them again.
      this.controlsContainer_.classList.add('shaka-tooltips-dismissed');
    }

    if (event.key == 'Tab') {
      // Close the menu and move the focus to its opening button.  The browser
      // then moves the focus to the next or previous control from there.
      if (anySettingsMenusAreOpen) {
        this.closeSettingsMenusAndRestoreFocus_();
      }
      const fullscreenElement =
          this.videoContainer_.ownerDocument.fullscreenElement;
      if (fullscreenElement && this.isFullScreenEnabled()) {
        this.keepFocusInContainer_(event, fullscreenElement,
            /* recoverOutsideFocus= */ true);
      }
    }
  }

  /**
   * Closes settings menus and restores focus to their root opening button.
   * @private
   */
  closeSettingsMenusAndRestoreFocus_() {
    const activeElement = this.videoContainer_.ownerDocument.activeElement;
    const focusIsInMenu = activeElement && this.menus_.some(
        (menu) => !menu.classList.contains('shaka-hidden') &&
                  menu.contains(activeElement));
    this.hideSettingsMenusTimer_.tickNow();
    if (focusIsInMenu && this.settingsMenuOpener_ &&
        shaka.ui.Controls.canTakeFocus_(this.settingsMenuOpener_)) {
      this.settingsMenuOpener_.setAttribute('aria-expanded', 'false');
      this.settingsMenuOpener_.focus();
    }
  }

  /**
   * Returns the nearest menu that contains an element.  The overflow menu
   * contains its submenus, so each submenu needs to be told apart from it.
   * @param {!Element} element
   * @return {?Element}
   * @private
   */
  getMenuOf_(element) {
    const isMenu = (e) => this.menus_.includes(e) ||
        this.contextMenus_.includes(e);
    let menu = element.parentElement;
    while (menu && !isMenu(menu)) {
      menu = menu.parentElement;
    }
    return menu;
  }

  /**
   * Supports the keyboard interaction of the ARIA Authoring Practices for
   * menus while the focus is in a menu item: the up and down arrows move the
   * focus to the previous and next item, Home and End to the first and last
   * one, the right arrow opens a submenu and the left arrow returns from it.
   * The keys are not used for playback while a menu has the focus.
   *
   * @param {!KeyboardEvent} event
   * @private
   */
  onMenuKeyDown_(event) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey ||
        event.metaKey || event.shiftKey) {
      return;
    }
    const activeElement = /** @type {HTMLElement} */ (
      this.videoContainer_.ownerDocument.activeElement);
    const menu = activeElement && this.getMenuOf_(activeElement);
    if (!menu || menu.classList.contains('shaka-hidden')) {
      return;
    }
    // A slider, such as the one in the playback rate menu, uses the other
    // keys itself.  It only takes part in the up and down navigation.
    const isSlider = activeElement.tagName == 'INPUT';
    if (isSlider && event.key != 'ArrowUp' && event.key != 'ArrowDown') {
      return;
    }
    const items = Array.from(menu.querySelectorAll('button, input')).filter(
        (item) => this.getMenuOf_(item) == menu &&
            shaka.ui.Controls.canTakeFocus_(item));
    const index = items.indexOf(activeElement);
    const last = items.length - 1;
    let target = null;
    switch (event.key) {
      case 'ArrowDown':
        target = items[index < last ? index + 1 : 0];
        break;
      case 'ArrowUp':
        target = items[index > 0 ? index - 1 : last];
        break;
      case 'Home':
        target = items[0];
        break;
      case 'End':
        target = items[last];
        break;
      case 'ArrowRight':
        if (activeElement.getAttribute('aria-haspopup') == 'true') {
          // Opening the submenu focuses its chosen item.
          activeElement.click();
        }
        break;
      case 'ArrowLeft': {
        // A menu has its own back button before any nested submenu.
        const backButton = shaka.ui.Utils.getDescendantIfExists(
            /** @type {!HTMLElement} */ (menu),
            'shaka-back-to-overflow-button');
        // Only submenus return to a parent menu.  The back button of a
        // standalone menu closes it.
        if (menu.classList.contains('shaka-sub-menu') && backButton &&
            shaka.ui.Controls.canTakeFocus_(backButton)) {
          /** @type {!HTMLElement} */ (backButton).click();
        }
        break;
      }
      default:
        return;
    }
    event.preventDefault();
    if (target) {
      target.focus();
    }
  }

  /**
   * Loops Tab navigation at a container's first and last visible control.
   * @param {!Event} event
   * @param {!Element} container
   * @param {boolean=} recoverOutsideFocus
   * @private
   */
  keepFocusInContainer_(event, container, recoverOutsideFocus = false) {
    const activeElement = this.videoContainer_.ownerDocument.activeElement;
    // Some menus put their controls inside non-focusable containers.  Include
    // their descendants, excluding hidden or disabled controls and controls
    // with a negative tabIndex.
    const children = Array.from(container.querySelectorAll(
        'button, input, select, textarea, a[href], [tabindex]'));
    const shownChildren = children.filter((child) => {
      const element = /** @type {!HTMLElement} */ (child);
      return element.tabIndex >= 0 && shaka.ui.Controls.canTakeFocus_(child);
    });
    if (!shownChildren.length) {
      return;
    }

    const firstShownChild = /** @type {!HTMLElement} */ (shownChildren[0]);
    const lastShownChild =
    /** @type {!HTMLElement} */ (shownChildren[shownChildren.length - 1]);
    if (recoverOutsideFocus &&
        !shownChildren.some((child) => child == activeElement)) {
      event.preventDefault();
      if (this.pressedKeys_.has('Shift')) {
        lastShownChild.focus();
      } else {
        firstShownChild.focus();
      }
      return;
    }
    if (this.pressedKeys_.has('Shift')) {
      if (activeElement == firstShownChild) {
        event.preventDefault();
        lastShownChild.focus();
      }
    } else if (activeElement == lastShownChild) {
      event.preventDefault();
      firstShownChild.focus();
    }
  }

  /**
   * @export
   */
  showUI() {
    this.onUserInput_();
  }

  /**
   * @export
   */
  hideUI() {
    if (this.config_.menuOpenUntilUserClosesIt &&
        this.anySettingsMenusAreOpen()) {
      this.hideSettingsMenusTimer_.tickNow();
    }
    this.hideUITimer_?.stop();
    // Stop the timer and invoke the callback now to hide the controls.  If we
    // don't, the opacity style we set in onUserInput_ will continue to override
    // the opacity in CSS and force the controls to stay visible.
    this.mouseStillTimer_.tickNow();
  }

  /**
   * @return {shaka.ui.VRManager}
   */
  getVR() {
    goog.asserts.assert(this.vr_ != null, 'Should have a VR manager!');
    return this.vr_;
  }

  /**
   * Returns if a VR is capable.
   *
   * @return {boolean}
   * @export
   */
  canPlayVR() {
    goog.asserts.assert(this.vr_ != null, 'Should have a VR manager!');
    return this.vr_.canPlayVR();
  }

  /**
   * Returns if a VR is supported.
   *
   * @return {boolean}
   * @export
   */
  isPlayingVR() {
    goog.asserts.assert(this.vr_ != null, 'Should have a VR manager!');
    return this.vr_.isPlayingVR();
  }

  /**
   * Reset VR view.
   */
  resetVR() {
    goog.asserts.assert(this.vr_ != null, 'Should have a VR manager!');
    this.vr_.reset();
  }

  /**
   * Get the angle of the north, which is the direction of the initial view.
   *
   * @return {?number} In degrees, from 0 to 360, increasing as the view turns
   *   to the right.  Null if not playing VR content.
   * @export
   */
  getVRNorth() {
    goog.asserts.assert(this.vr_ != null, 'Should have a VR manager!');
    return this.vr_.getNorth();
  }

  /**
   * Returns the angle of the current field of view displayed in degrees.
   *
   * @return {?number}
   * @export
   */
  getVRFieldOfView() {
    goog.asserts.assert(this.vr_ != null, 'Should have a VR manager!');
    return this.vr_.getFieldOfView();
  }

  /**
   * Changing the field of view increases or decreases the portion of the video
   * that is viewed at one time. If the field of view is decreased, a small
   * part of the video will be seen, but with more detail. If the field of view
   * is increased, a larger part of the video will be seen, but with less
   * detail.
   *
   * @param {number} fieldOfView In degrees, from 20 to 100.  Values out of
   *   this range are clamped.
   * @export
   */
  setVRFieldOfView(fieldOfView) {
    goog.asserts.assert(this.vr_ != null, 'Should have a VR manager!');
    this.vr_.setFieldOfView(fieldOfView);
  }

  /**
   * Toggle stereoscopic mode.
   *
   * @export
   */
  toggleStereoscopicMode() {
    goog.asserts.assert(this.vr_ != null, 'Should have a VR manager!');
    this.vr_.toggleStereoscopicMode();
  }

  /**
   * Returns true if stereoscopic mode is enabled.
   *
   * @return {boolean}
   */
  isStereoscopicModeEnabled() {
    goog.asserts.assert(this.vr_ != null, 'Should have a VR manager!');
    return this.vr_.isStereoscopicModeEnabled();
  }

  /**
   * Increment the yaw in X angle in degrees.
   *
   * @param {number} angle In degrees
   * @export
   */
  incrementYaw(angle) {
    goog.asserts.assert(this.vr_ != null, 'Should have a VR manager!');
    this.vr_.incrementYaw(angle);
  }

  /**
   * Increment the pitch in X angle in degrees.
   *
   * @param {number} angle In degrees
   * @export
   */
  incrementPitch(angle) {
    goog.asserts.assert(this.vr_ != null, 'Should have a VR manager!');
    this.vr_.incrementPitch(angle);
  }

  /**
   * Increment the roll in X angle in degrees.
   *
   * @param {number} angle In degrees
   * @export
   */
  incrementRoll(angle) {
    goog.asserts.assert(this.vr_ != null, 'Should have a VR manager!');
    this.vr_.incrementRoll(angle);
  }

  /**
   * @private
   */
  async updateChapters_() {
    /** @type {!Array<!shaka.extern.Chapter>} */
    let chapters = [];

    const chaptersTracks = this.player_.getChaptersTracks() || [];
    const availableLanguages = new Set(chaptersTracks.map((t) =>
      shaka.util.LanguageUtils.normalize(t.language)));

    const candidates = [];
    for (const locale of this.localization_.getCurrentLocales()) {
      const normalized =
          shaka.util.LanguageUtils.normalize(locale);

      if (availableLanguages.has(normalized)) {
        candidates.push(locale);
      }
    }
    if (availableLanguages.has('und')) {
      candidates.push('und');
    }
    if (chaptersTracks.length === 1) {
      const onlyLanguage = chaptersTracks[0].language;
      const normalized = shaka.util.LanguageUtils.normalize(onlyLanguage);
      if (availableLanguages.has(normalized)) {
        candidates.push(onlyLanguage);
      }
    }

    for (const language of candidates) {
      // If player is a proxy, and the cast receiver doesn't support this
      // method, you get back undefined.
      if (this.player_) {
        // eslint-disable-next-line no-await-in-loop
        chapters = (await this.player_.getChaptersAsync(language)) || [];
      }
      if (chapters.length) {
        break;
      }
    }

    const chaptersAreEqualById = (a, b) => {
      return a.id === b.id;
    };

    if (!shaka.util.ArrayUtils.hasSameElements(
        this.chapters_, chapters, chaptersAreEqualById)) {
      this.chapters_ = chapters;
      this.dispatchEvent(new shaka.util.FakeEvent('chaptersupdated'));
    }
  }

  /**
   * @return {boolean}
   * @private
   */
  shouldShowUIAlways_() {
    goog.asserts.assert(this.config_, 'Config must not be null!');
    if (this.config_.showUIAlways) {
      return true;
    }
    goog.asserts.assert(this.player_, 'Player must not be null!');
    if (this.config_.showUIAlwaysOnAudioOnly && this.player_.isAudioOnly()) {
      return true;
    }
    return false;
  }

  /**
   * Create a localization instance already pre-loaded with all the locales that
   * we support.
   *
   * @return {!shaka.ui.Localization}
   * @private
   */
  static createLocalization_() {
    /** @type {string} */
    const fallbackLocale = 'en';

    /** @type {!shaka.ui.Localization} */
    const localization = new shaka.ui.Localization(fallbackLocale);
    shaka.ui.Locales.addTo(localization);
    localization.changeLocale(navigator.languages || []);

    return localization;
  }
};


/**
 * @event shaka.ui.Controls#CastStatusChangedEvent
 * @description Fired upon receiving a 'caststatuschanged' event from
 *    the cast proxy.
 * @property {string} type
 *   'caststatuschanged'
 * @property {boolean} newStatus
 *  The new status of the application. True for 'is casting' and
 *  false otherwise.
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls#VRStatusChangedEvent
 * @description Fired when VR status change
 * @property {string} type
 *   'vrstatuschanged'
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls#SubMenuOpenEvent
 * @description Fired when one of the overflow submenus is opened
 *    (e. g. language/resolution/subtitle selection).
 * @property {string} type
 *   'submenuopen'
 * @property {HTMLElement} container
 *   The element holding the submenu: the overflow menu, the context menu, or
 *   the submenu of a menu group.  Only the elements in this container are
 *   affected.  Not set when every submenu is affected.
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls#CaptionSelectionUpdatedEvent
 * @description Fired when the captions/subtitles menu has finished updating.
 * @property {string} type
 *   'captionselectionupdated'
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls#ResolutionSelectionUpdatedEvent
 * @description Fired when the resolution menu has finished updating.
 * @property {string} type
 *   'resolutionselectionupdated'
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls#LanguageSelectionUpdatedEvent
 * @description Fired when the audio language menu has finished updating.
 * @property {string} type
 *   'languageselectionupdated'
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls#ErrorEvent
 * @description Fired when something went wrong with the controls.
 * @property {string} type
 *   'error'
 * @property {!shaka.util.Error} detail
 *   An object which contains details on the error.  The error's 'category'
 *   and 'code' properties will identify the specific error that occurred.
 *   In an uncompiled build, you can also use the 'message' and 'stack'
 *   properties to debug.
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls#TimeAndSeekRangeUpdatedEvent
 * @description Fired when the time and seek range elements have finished
 *    updating.
 * @property {string} type
 *   'timeandseekrangeupdated'
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls#UIUpdatedEvent
 * @description Fired after a call to ui.configure() once the UI has finished
 *    updating.
 * @property {string} type
 *   'uiupdated'
 * @exportDoc
 */


/**
 * @event shaka.ui.Controls#ChaptersUpdatedEvent
 * @description Fired when the chapters have finished updating.
 * @property {string} type
 *   'chaptersupdated'
 * @exportDoc
 */

/** @private {!Map<string, !shaka.extern.IUIElement.Factory>} */
shaka.ui.ControlsPanel.elementNamesToFactories_ = new Map();

/** @private {!Map<string, !shaka.extern.IUIElement.Factory>} */
shaka.ui.ControlsPanel.bigElementNamesToFactories_ = new Map();

/** @private {?shaka.extern.IUISeekBar.Factory} */
shaka.ui.ControlsPanel.seekBarFactory_ = new shaka.ui.SeekBar.Factory();
