/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

goog.provide('shaka.dash.DashParser');

goog.require('goog.asserts');
goog.require('shaka.abr.Ewma');
goog.require('shaka.dash.ContentProtection');
goog.require('shaka.dash.MpdUtils');
goog.require('shaka.dash.SegmentBase');
goog.require('shaka.dash.SegmentList');
goog.require('shaka.dash.SegmentTemplate');
goog.require('shaka.dash.ServiceDescriptionParser');
goog.require('shaka.log');
goog.require('shaka.media.InitSegmentReference');
goog.require('shaka.media.ManifestParser');
goog.require('shaka.media.PresentationTimeline');
goog.require('shaka.media.SegmentIndex');
goog.require('shaka.media.SegmentUtils');
goog.require('shaka.net.NetworkingEngine');
goog.require('shaka.net.NetworkingUtils');
goog.require('shaka.text.TextEngine');
goog.require('shaka.util.ArrayUtils');
goog.require('shaka.util.ContentSteeringManager');
goog.require('shaka.util.Error');
goog.require('shaka.util.EventManager');
goog.require('shaka.util.FakeEvent');
goog.require('shaka.util.Functional');
goog.require('shaka.util.LanguageUtils');
goog.require('shaka.util.ManifestParserUtils');
goog.require('shaka.util.MimeUtils');
goog.require('shaka.util.ObjectUtils');
goog.require('shaka.util.OperationManager');
goog.require('shaka.util.PeriodCombiner');
goog.require('shaka.util.PlayerConfiguration');
goog.require('shaka.util.StreamUtils');
goog.require('shaka.util.StringUtils');
goog.require('shaka.util.Scte35');
goog.require('shaka.util.TimeUtils');
goog.require('shaka.util.Timer');
goog.require('shaka.util.TXml');
goog.require('shaka.util.URL');


/**
 * Creates a new DASH parser.
 *
 * @implements {shaka.extern.ManifestParser}
 * @export
 */
shaka.dash.DashParser = class {
  /** Creates a new DASH parser. */
  constructor() {
    /** @private {?shaka.extern.ManifestConfiguration} */
    this.config_ = null;

    /** @private {?shaka.extern.ManifestParser.PlayerInterface} */
    this.playerInterface_ = null;

    /** @private {!Array<string>} */
    this.manifestUris_ = [];

    /** @private {?shaka.extern.Manifest} */
    this.manifest_ = null;

    /** @private {number} */
    this.globalId_ = 1;

    /** @private {!Array<shaka.extern.xml.Node>} */
    this.patchLocationNodes_ = [];

    /**
     * A context of the living manifest used for processing
     * Patch MPD's
     * @private {!shaka.dash.DashParser.PatchContext_}
     */
    this.manifestPatchContext_ = {
      mpdId: '',
      type: '',
      profiles: [],
      mediaPresentationDuration: null,
      availabilityTimeOffset: 0,
      getBaseUris: null,
      publishTime: 0,
    };

    /**
     * This is a cache is used the store a snapshot of the context
     * object which is built up throughout node traversal to maintain
     * a current state. This data needs to be preserved for parsing
     * patches.
     * The key is a combination period and representation id's.
     * @private {!Map<string, !shaka.dash.DashParser.Context>}
     */
    this.contextCache_ = new Map();

    /**
     * @private {
     *   !Map<string, {endTime: number, timeline: number, reps: Array<string>}>
     * }
     */
    this.continuityCache_ = new Map();

    /**
     * Cache of parsed periods keyed by Period ID.
     * @private {!Map<string, !shaka.extern.Period>}
     */
    this.parsedPeriodCache_ = new Map();

    /**
     * A map of IDs to Stream objects.
     * ID: Period@id,Representation@id
     * e.g.: '1,23'
     * @private {!Map<string, !shaka.extern.Stream>}
     */
    this.streamMap_ = new Map();

    /**
     * A map of Period IDs to Stream Map IDs.
     * Use to have direct access to streamMap key.
     * @private {!Map<string, !Array<string>>}
     */
    this.indexStreamMap_ = new Map();

    /**
     * Encrypted streams whose key ID is not declared in the manifest, along
     * with the init segment we can read it from.
     * @private {!Array<{stream: !shaka.extern.Stream,
     *                   initSegmentReference: !shaka.media.InitSegmentReference
     *                  }>}
     */
    this.streamsWithUnknownKeyId_ = [];

    /**
     * A map of init segments to the default KID found inside them.  Keyed by
     * URI and byte range.
     * @private {!Map<string, !Promise<?string>>}
     */
    this.initSegmentToKidMap_ = new Map();

    /**
     * A map of period ids to their durations
     * @private {!Map<string, number>}
     */
    this.periodDurations_ = new Map();

    /** @private {shaka.util.PeriodCombiner} */
    this.periodCombiner_ = new shaka.util.PeriodCombiner();

    /**
     * The update period in seconds, or 0 for no updates.
     * @private {number}
     */
    this.updatePeriod_ = 0;

    /**
     * An ewma that tracks how long updates take.
     * This is to mitigate issues caused by slow parsing on embedded devices.
     * @private {!shaka.abr.Ewma}
     */
    this.averageUpdateDuration_ = new shaka.abr.Ewma(5);

    /** @private {shaka.util.Timer} */
    this.updateTimer_ = new shaka.util.Timer(() => {
      if (this.mediaElement_ && !this.config_.continueLoadingWhenPaused) {
        this.eventManager_.unlisten(this.mediaElement_, 'timeupdate');
        if (this.mediaElement_.paused) {
          this.eventManager_.listenOnce(
              this.mediaElement_, 'timeupdate', () => this.onUpdate_());
          return;
        }
      }
      this.onUpdate_();
    });

    /** @private {!shaka.util.OperationManager} */
    this.operationManager_ = new shaka.util.OperationManager();

    /**
     * Largest period start time seen.
     * @private {?number}
     */
    this.largestPeriodStartTime_ = null;

    /**
     * Period IDs seen in previous manifest.
     * @private {!Array<string>}
     */
    this.lastManifestUpdatePeriodIds_ = [];

    /**
     * The minimum of the availabilityTimeOffset values among the adaptation
     * sets.
     * @private {number}
     */
    this.minTotalAvailabilityTimeOffset_ = Infinity;

    /** @private {boolean} */
    this.lowLatencyMode_ = false;

    /** @private {?shaka.util.ContentSteeringManager} */
    this.contentSteeringManager_ = null;

    /** @private {number} */
    this.gapCount_ = 0;

    /** @private {boolean} */
    this.isLowLatency_ = false;

    /** @private {shaka.util.EventManager} */
    this.eventManager_ = new shaka.util.EventManager();

    /** @private {HTMLMediaElement} */
    this.mediaElement_ = null;

    /** @private {boolean} */
    this.isTransitionFromDynamicToStatic_ = false;

    /** @private {string} */
    this.lastManifestQueryParams_ = '';

    /** @private {?(function():string)} */
    this.mpdpatchUrlParamsFn_ = null;

    /** @private {?(function():string)} */
    this.mpdUrlParamsFn_ = null;

    /** @private {function():boolean} */
    this.isPreloadFn_ = () => false;

    /** @private {?Array<string>} */
    this.lastCalculatedBaseUris_ = [];

    /**
     * Used to track which prft nodes have been already parsed to avoid
     * duplicating work for all representations.
     * @private {!Set<!shaka.extern.xml.Node>}
     */
    this.parsedPrftNodes_ = new Set();

    /** @private {!shaka.dash.ContentProtection} */
    this.contentProtection_ = new shaka.dash.ContentProtection();
  }

  /**
   * @param {shaka.extern.ManifestConfiguration} config
   * @param {(function():boolean)=} isPreloadFn
   * @override
   * @exportInterface
   */
  configure(config, isPreloadFn) {
    goog.asserts.assert(config.dash != null,
        'DashManifestConfiguration should not be null!');
    const needFireUpdate = this.playerInterface_ &&
      config.updatePeriod != this.config_.updatePeriod &&
      config.updatePeriod >= 0;
    this.config_ = config;
    if (isPreloadFn) {
      this.isPreloadFn_ = isPreloadFn;
    }
    if (needFireUpdate && this.manifest_ &&
      this.manifest_.presentationTimeline.isLive()) {
      this.updateNow_();
    }
    if (this.contentSteeringManager_) {
      this.contentSteeringManager_.configure(this.config_);
    }

    if (this.periodCombiner_) {
      this.periodCombiner_.setUseStreamOnce(
          this.config_.dash.useStreamOnceInPeriodFlattening);
    }
  }

  /**
   * @override
   * @exportInterface
   */
  async start(uri, playerInterface) {
    goog.asserts.assert(this.config_, 'Must call configure() before start()!');
    this.lowLatencyMode_ = playerInterface.isLowLatencyMode();
    this.manifestUris_ = [uri];
    this.playerInterface_ = playerInterface;

    const updateDelay = await this.requestManifest_();

    if (this.playerInterface_) {
      this.setUpdateTimer_(updateDelay);
    }

    // Make sure that the parser has not been destroyed.
    if (!this.playerInterface_) {
      throw new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.PLAYER,
          shaka.util.Error.Code.OPERATION_ABORTED);
    }

    goog.asserts.assert(this.manifest_, 'Manifest should be non-null!');
    return this.manifest_;
  }

  /**
   * @override
   * @exportInterface
   */
  stop() {
    // When the parser stops, release all segment indexes, which stops their
    // timers, as well.
    for (const stream of this.streamMap_.values()) {
      if (stream.segmentIndex) {
        stream.segmentIndex.release();
      }
    }

    if (this.periodCombiner_) {
      this.periodCombiner_.release();
    }

    this.playerInterface_ = null;
    this.config_ = null;
    this.manifestUris_ = [];
    this.manifest_ = null;
    this.streamMap_.clear();
    this.indexStreamMap_.clear();
    this.streamsWithUnknownKeyId_ = [];
    this.initSegmentToKidMap_.clear();
    this.contextCache_.clear();
    this.continuityCache_.clear();
    this.parsedPeriodCache_.clear();
    this.manifestPatchContext_ = {
      mpdId: '',
      type: '',
      profiles: [],
      mediaPresentationDuration: null,
      availabilityTimeOffset: 0,
      getBaseUris: null,
      publishTime: 0,
    };
    this.periodCombiner_ = null;

    if (this.updateTimer_ != null) {
      this.updateTimer_.stop();
      this.updateTimer_ = null;
    }

    if (this.contentSteeringManager_) {
      this.contentSteeringManager_.destroy();
    }

    if (this.eventManager_) {
      this.eventManager_.release();
      this.eventManager_ = null;
    }
    this.parsedPrftNodes_.clear();
    this.contentProtection_.release();

    return this.operationManager_.destroy();
  }

  /**
   * @override
   * @exportInterface
   */
  async update() {
    try {
      await this.requestManifest_();
    } catch (error) {
      if (!this.playerInterface_ || !error) {
        return;
      }
      goog.asserts.assert(error instanceof shaka.util.Error, 'Bad error type');
      this.playerInterface_.onError(error);
    }
  }

  /**
   * @override
   * @exportInterface
   */
  onExpirationUpdated(sessionId, expiration) {
    // No-op
  }

  /**
   * @override
   * @exportInterface
   */
  onInitialVariantChosen(variant) {
    // For live it is necessary that the first time we update the manifest with
    // a shorter time than indicated to take into account that the last segment
    // added could be halfway, for example
    if (this.manifest_ && this.manifest_.presentationTimeline.isLive()) {
      const stream = variant.video || variant.audio;
      if (stream && stream.segmentIndex) {
        const availabilityEnd =
            this.manifest_.presentationTimeline.getSegmentAvailabilityEnd();
        const position = stream.segmentIndex.find(availabilityEnd);
        if (position == null) {
          return;
        }
        const reference = stream.segmentIndex.get(position);
        if (!reference) {
          return;
        }
        this.updatePeriod_ = reference.endTime - availabilityEnd;
        this.setUpdateTimer_(/* offset= */ 0);
      }
    }
  }

  /**
   * @override
   * @exportInterface
   */
  banLocation(uri) {
    if (this.contentSteeringManager_) {
      this.contentSteeringManager_.banLocation(uri);
    }
  }

  /**
   * @override
   * @exportInterface
   */
  setMediaElement(mediaElement) {
    this.mediaElement_ = mediaElement;
  }

  /**
   * Makes a network request for the manifest and parses the resulting data.
   *
   * @return {!Promise<number>} Resolves with the time it took, in seconds, to
   *   fulfill the request and parse the data.
   * @private
   */
  async requestManifest_() {
    const requestType = shaka.net.NetworkingEngine.RequestType.MANIFEST;
    let type = shaka.net.NetworkingEngine.AdvancedRequestType.MPD;
    let rootElement = 'MPD';
    const patchLocationUris = this.getPatchLocationUris_();
    let manifestUris = this.manifestUris_;
    if (patchLocationUris.length) {
      manifestUris = patchLocationUris.map((uri) =>
        shaka.util.URL.applyUrlParams(uri, this.mpdpatchUrlParamsFn_));
      rootElement = 'Patch';
      type = shaka.net.NetworkingEngine.AdvancedRequestType.MPD_PATCH;
    } else {
      if (this.manifestUris_.length > 1 && this.contentSteeringManager_) {
        const locations = this.contentSteeringManager_.getLocations(
            'Location', /* ignoreBaseUrls= */ true);
        if (locations.length) {
          manifestUris = locations;
        }
      }
      if (this.mpdUrlParamsFn_) {
        manifestUris = manifestUris.map(
            (uri) => shaka.util.URL.applyUrlParams(uri, this.mpdUrlParamsFn_));
      }
    }
    const isPatch = rootElement == 'Patch';
    let retryParameters = this.config_.retryParameters;
    if (isPatch) {
      // A failed patch is not retried here: the next update tries again, or
      // the fallback below fetches the full MPD, with the usual retries.
      retryParameters = /** @type {shaka.extern.RetryParameters} */ (
        Object.assign({}, retryParameters, {maxAttempts: 1}));
    }
    const request = shaka.net.NetworkingEngine.makeRequest(
        manifestUris, retryParameters);
    const startTime = Date.now();

    let response;
    try {
      response = await this.makeNetworkRequest_(
          request, requestType, {type});
    } catch (error) {
      if (!isPatch || !this.playerInterface_ ||
          !(error instanceof shaka.util.Error) ||
          error.code == shaka.util.Error.Code.OPERATION_ABORTED) {
        throw error;
      }
      if (error.code == shaka.util.Error.Code.BAD_HTTP_STATUS &&
          error.data[1] == 425) {
        // 425 Too Early: the server has no MPD newer than the publishTime in
        // the patch request, so there is nothing to apply yet.  Keep the
        // current manifest and ask again on the next update.
        shaka.log.debug('No MPD patch available yet; retrying on next update');
        return (Date.now() - startTime) / 1000;
      }
      shaka.log.warning('MPD patch request failed, falling back to a full ' +
          'MPD request', error);
      this.patchLocationNodes_ = [];
      return this.requestManifest_();
    }

    // Detect calls to stop().
    if (!this.playerInterface_) {
      return 0;
    }

    // For redirections add the response uri to the first entry in the
    // Manifest Uris array.
    if (response.uri && response.uri != response.originalUri &&
        !this.manifestUris_.includes(response.uri)) {
      this.manifestUris_.unshift(response.uri);
    }

    const url = new URL(response.uri);
    this.lastManifestQueryParams_ = url.searchParams.toString();

    // This may throw, but it will result in a failed promise.
    await this.parseManifest_(response.data, response.uri, rootElement);
    // Keep track of how long the longest manifest update took.
    const endTime = Date.now();
    const updateDuration = (endTime - startTime) / 1000.0;
    this.averageUpdateDuration_.sample(1, updateDuration);

    this.parsedPrftNodes_.clear();

    // Let the caller know how long this update took.
    return updateDuration;
  }

  /**
   * Parses the manifest XML.  This also handles updates and will update the
   * stored manifest.
   *
   * @param {BufferSource} data
   * @param {string} finalManifestUri The final manifest URI, which may
   *   differ from this.manifestUri_ if there has been a redirect.
   * @param {string} rootElement MPD or Patch, depending on context
   * @return {!Promise}
   * @private
   */
  async parseManifest_(data, finalManifestUri, rootElement) {
    const mpd = shaka.util.TXml.parseXml(data, rootElement);
    if (!mpd) {
      throw new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.DASH_INVALID_XML,
          finalManifestUri);
    }
    const manifestPreprocessorTXml =
        this.config_.dash.manifestPreprocessorTXml;
    const defaultManifestPreprocessorTXml =
        shaka.util.PlayerConfiguration.defaultManifestPreprocessorTXml;
    if (manifestPreprocessorTXml != defaultManifestPreprocessorTXml) {
      manifestPreprocessorTXml(mpd);
    }

    if (rootElement === 'Patch') {
      return this.processPatchManifest_(mpd);
    }

    // Resolve Linked Periods (ImportedMPD elements, DASH 6th ed. §5.3.2.6).
    let resolvedMpd = /** @type {!shaka.extern.xml.Node} */ (mpd);
    if (shaka.dash.MpdUtils.hasLinkedPeriods(resolvedMpd)) {
      const linkedPeriodOp = shaka.dash.MpdUtils.processLinkedPeriods(
          resolvedMpd, finalManifestUri, this.config_.retryParameters,
          this.playerInterface_.networkingEngine);
      this.operationManager_.manage(linkedPeriodOp);
      resolvedMpd = await linkedPeriodOp.promise;
    }

    if (!shaka.dash.MpdUtils.hasXlinks(resolvedMpd)) {
      return this.processManifest_(resolvedMpd, finalManifestUri);
    }

    // Process the mpd to account for xlink connections.
    const failGracefully = this.config_.dash.xlinkFailGracefully;
    const xlinkOperation = shaka.dash.MpdUtils.processXlinks(
        resolvedMpd, this.config_.retryParameters, failGracefully,
        finalManifestUri, this.playerInterface_.networkingEngine);
    this.operationManager_.manage(xlinkOperation);
    const finalMpd = await xlinkOperation.promise;
    return this.processManifest_(finalMpd, finalManifestUri);
  }


  /**
   * Takes a formatted MPD and converts it into a manifest.
   *
   * @param {!shaka.extern.xml.Node} mpd
   * @param {string} finalManifestUri The final manifest URI, which may
   *   differ from this.manifestUri_ if there has been a redirect.
   * @return {!Promise}
   * @private
   */
  async processManifest_(mpd, finalManifestUri) {
    const TXml = shaka.util.TXml;

    goog.asserts.assert(this.config_,
        'Must call configure() before processManifest_()!');

    if (this.contentSteeringManager_) {
      this.contentSteeringManager_.clearPreviousLocations();
    }

    // Enforce the MPD-level EssentialProperty conformance rule before doing any
    // heavy processing (ISO/IEC 23009-1 clause 5.8.4.8).
    this.checkMpdEssentialProperties_(mpd);

    // Get any Location elements.  This will update the manifest location and
    // the base URI.
    /** @type {!Array<string>} */
    let manifestBaseUris = [finalManifestUri];
    /** @type {!Array<string>} */
    const locations = [];
    /** @type {!Map<string, string>} */
    const locationsMapping = new Map();
    // MPD-level Location and BaseURL elements that carry a serviceLocation,
    // as absolute URIs, for the CMCD service-location filter
    // (ServiceDescription/ClientDataReporting@serviceLocations). Collected
    // here, from the same resolution steps that produce the request URIs,
    // so the filter's prefix match sees the URIs requests actually use.
    /** @type {!Array<shaka.extern.ServiceLocationBaseUri>} */
    const serviceLocationBaseUris = [];
    const locationsObjs = TXml.findChildren(mpd, 'Location');
    for (const locationsObj of locationsObjs) {
      const serviceLocation = locationsObj.attributes['serviceLocation'];
      const uri = TXml.getContents(locationsObj);
      if (!uri) {
        continue;
      }
      const finalUri = shaka.util.URL.resolveUris(manifestBaseUris, [uri])[0];
      if (serviceLocation) {
        serviceLocationBaseUris.push(
            {serviceLocation: serviceLocation, uri: finalUri});
        if (this.contentSteeringManager_) {
          this.contentSteeringManager_.addLocation(
              'Location', serviceLocation, finalUri);
        } else {
          locationsMapping.set(serviceLocation, finalUri);
        }
      }
      locations.push(finalUri);
    }
    if (this.contentSteeringManager_) {
      const steeringLocations = this.contentSteeringManager_.getLocations(
          'Location', /* ignoreBaseUrls= */ true);
      if (steeringLocations.length > 0) {
        this.manifestUris_ = steeringLocations;
        manifestBaseUris = steeringLocations;
      }
    } else if (locations.length) {
      this.manifestUris_ = locations;
      manifestBaseUris = locations;
    }

    this.manifestPatchContext_.mpdId = mpd.attributes['id'] || '';
    this.manifestPatchContext_.publishTime =
        TXml.parseAttr(mpd, 'publishTime', TXml.parseDate) || 0;
    this.patchLocationNodes_ = TXml.findChildren(mpd, 'PatchLocation');
    this.mpdpatchUrlParamsFn_ =
        this.findRequestParamFn_(mpd, 'mpdpatch') || null;
    this.mpdUrlParamsFn_ = this.findRequestParamFn_(mpd, 'mpd') || null;

    let contentSteeringPromise = Promise.resolve();

    const contentSteering = TXml.findChild(mpd, 'ContentSteering');
    if (contentSteering && this.playerInterface_) {
      const defaultPathwayId =
          contentSteering.attributes['defaultServiceLocation'];
      if (!this.contentSteeringManager_) {
        this.contentSteeringManager_ =
            new shaka.util.ContentSteeringManager(this.playerInterface_);
        this.contentSteeringManager_.configure(this.config_);
        this.contentSteeringManager_.setManifestType(
            shaka.media.ManifestParser.DASH);
        this.contentSteeringManager_.setBaseUris(manifestBaseUris);
        this.contentSteeringManager_.setDefaultPathwayId(defaultPathwayId);
        // The URL parameters are built for each request, since they may
        // carry the player state (ISO/IEC 23009-1 Annex I.4).
        this.contentSteeringManager_.setRequestParams(
            this.findRequestParamFn_(mpd, 'steering') || null);
        const uri = TXml.getContents(contentSteering);
        if (uri) {
          const queryBeforeStart =
            TXml.parseAttr(contentSteering, 'queryBeforeStart',
                TXml.parseBoolean, /* defaultValue= */ false);
          if (queryBeforeStart) {
            contentSteeringPromise =
                this.contentSteeringManager_.requestInfo(uri);
          } else {
            this.contentSteeringManager_.requestInfo(uri);
          }
        }
      } else {
        this.contentSteeringManager_.setBaseUris(manifestBaseUris);
        this.contentSteeringManager_.setDefaultPathwayId(defaultPathwayId);
      }
      for (const serviceLocation of locationsMapping.keys()) {
        const uri = locationsMapping.get(serviceLocation);
        this.contentSteeringManager_.addLocation(
            'Location', serviceLocation, uri);
      }
    }

    const uriObjs = TXml.findChildren(mpd, 'BaseURL');
    for (const uriObj of uriObjs) {
      const serviceLocation = uriObj.attributes['serviceLocation'];
      const uri = TXml.getContents(uriObj);
      if (serviceLocation && uri) {
        const resolved = shaka.util.URL.resolveUris(manifestBaseUris, [uri]);
        for (const absolute of resolved) {
          serviceLocationBaseUris.push(
              {serviceLocation: serviceLocation, uri: absolute});
        }
      }
    }
    let someLocationValid = false;
    if (this.contentSteeringManager_) {
      for (const uriObj of uriObjs) {
        const serviceLocation = uriObj.attributes['serviceLocation'];
        const uri = TXml.getContents(uriObj);
        if (serviceLocation && uri) {
          this.contentSteeringManager_.addLocation(
              'BaseURL', serviceLocation, uri);
          someLocationValid = true;
        }
      }
    }
    // Clean the array instead of creating a new one. By doing this we ensure
    // that references to the array does not change in callback functions.
    this.lastCalculatedBaseUris_.splice(0);
    if (!someLocationValid || !this.contentSteeringManager_) {
      const uris = uriObjs.map(TXml.getContents);
      this.lastCalculatedBaseUris_.push(
          ...shaka.util.URL.resolveUris(manifestBaseUris, uris));
    }

    // Here we are creating local variables to avoid direct references to `this`
    // in a callback function. By doing this we can ensure that garbage
    // collector can clean up `this` object when it is no longer needed.
    const contentSteeringManager = this.contentSteeringManager_;
    const lastCalculatedBaseUris = this.lastCalculatedBaseUris_;

    // cspell:words minifiers
    // Calling makeBaseUriGetter dynamically to prevent makeBaseUriGetter_ from
    // being inlined by downstream minifiers (e.g. Terser) when Shaka Player is
    // bundled into other projects. If the function gets inlined, it captures
    // `mpd` from the lexical scope and leaks memory.
    const makeBaseUriGetter_ = shaka.dash.DashParser.makeBaseUriGetter_;
    // eslint-disable-next-line no-restricted-syntax
    const getBaseUris = makeBaseUriGetter_.call(shaka.dash.DashParser,
        contentSteeringManager, someLocationValid, lastCalculatedBaseUris);

    this.manifestPatchContext_.getBaseUris = getBaseUris;

    let availabilityTimeOffset = 0;
    if (uriObjs && uriObjs.length) {
      availabilityTimeOffset = TXml.parseAttr(uriObjs[0],
          'availabilityTimeOffset', TXml.parseFloat) || 0;
    }
    this.manifestPatchContext_.availabilityTimeOffset = availabilityTimeOffset;

    this.updatePeriod_ = /** @type {number} */ (TXml.parseAttr(
        mpd, 'minimumUpdatePeriod', TXml.parseDuration, -1));

    const presentationStartTime = TXml.parseAttr(
        mpd, 'availabilityStartTime', TXml.parseDate);
    let segmentAvailabilityDuration = TXml.parseAttr(
        mpd, 'timeShiftBufferDepth', TXml.parseDuration);

    const ignoreSuggestedPresentationDelay =
      this.config_.dash.ignoreSuggestedPresentationDelay;
    let suggestedPresentationDelay = null;
    if (!ignoreSuggestedPresentationDelay) {
      suggestedPresentationDelay = TXml.parseAttr(
          mpd, 'suggestedPresentationDelay', TXml.parseDuration);
    }

    const ignoreMaxSegmentDuration =
        this.config_.dash.ignoreMaxSegmentDuration;
    let maxSegmentDuration = null;
    if (!ignoreMaxSegmentDuration) {
      maxSegmentDuration = TXml.parseAttr(
          mpd, 'maxSegmentDuration', TXml.parseDuration);
    }
    const mpdType = mpd.attributes['type'] || 'static';
    // The ISO-BMFF List Profile (DASH 6th ed.) uses type="list", which is a
    // static/on-demand profile. Treat it as static for timeline purposes.
    const isStaticType = mpdType == 'static' || mpdType == 'list';

    if (this.manifest_ && this.manifest_.presentationTimeline) {
      this.isTransitionFromDynamicToStatic_ =
          this.manifest_.presentationTimeline.isLive() && isStaticType;
    }

    this.manifestPatchContext_.type = mpdType;
    /** @type {!shaka.media.PresentationTimeline} */
    let presentationTimeline;
    if (this.manifest_) {
      presentationTimeline = this.manifest_.presentationTimeline;

      // Before processing an update, evict from all segment indexes.  Some of
      // them may not get updated otherwise if their corresponding Period
      // element has been dropped from the manifest since the last update.
      // Without this, playback will still work, but this is necessary to
      // maintain conditions that we assert on for multi-Period content.
      // This gives us confidence that our state is maintained correctly, and
      // that the complex logic of multi-Period eviction and period-flattening
      // is correct.  See also:
      // https://github.com/shaka-project/shaka-player/issues/3169#issuecomment-823580634
      const availabilityStart =
          presentationTimeline.getSegmentAvailabilityStart();
      for (const stream of this.streamMap_.values()) {
        if (stream.segmentIndex) {
          stream.segmentIndex.evict(availabilityStart);
        }
      }
    } else {
      const ignoreMinBufferTime = this.config_.dash.ignoreMinBufferTime;
      let minBufferTime = 0;
      if (!ignoreMinBufferTime) {
        minBufferTime =
            TXml.parseAttr(mpd, 'minBufferTime', TXml.parseDuration) || 0;
      }
      // DASH IOP v3.0 suggests using a default delay between minBufferTime
      // and timeShiftBufferDepth.  This is literally the range of all
      // feasible choices for the value.  Nothing older than
      // timeShiftBufferDepth is still available, and anything less than
      // minBufferTime will cause buffering issues.
      let delay = 0;
      if (suggestedPresentationDelay != null) {
        // 1. If a suggestedPresentationDelay is provided by the manifest, that
        // will be used preferentially.
        // This is given a minimum bound of segmentAvailabilityDuration.
        // Content providers should provide a suggestedPresentationDelay
        // whenever possible to optimize the live streaming experience.
        delay = Math.min(
            suggestedPresentationDelay,
            segmentAvailabilityDuration || Infinity);
      } else if (this.config_.defaultPresentationDelay > 0) {
        // 2. If the developer provides a value for
        // "manifest.defaultPresentationDelay", that is used as a fallback.
        delay = this.config_.defaultPresentationDelay;
      } else {
        // 3. Otherwise, we default to the lower of segmentAvailabilityDuration
        // and 1.5 * minBufferTime. This is fairly conservative.
        delay = Math.min(
            minBufferTime * 1.5, segmentAvailabilityDuration || Infinity);
      }
      presentationTimeline = new shaka.media.PresentationTimeline(
          presentationStartTime, delay, this.config_.dash.autoCorrectDrift);
    }

    presentationTimeline.setStatic(isStaticType);

    const isLive = presentationTimeline.isLive();

    // If it's live, we check for an override.
    if (isLive && !isNaN(this.config_.availabilityWindowOverride)) {
      segmentAvailabilityDuration = this.config_.availabilityWindowOverride;
    }

    // If it's null, that means segments are always available.  This is always
    // the case for VOD, and sometimes the case for live.
    if (segmentAvailabilityDuration == null) {
      segmentAvailabilityDuration = Infinity;
    }

    presentationTimeline.setSegmentAvailabilityDuration(
        segmentAvailabilityDuration);

    const profiles = mpd.attributes['profiles'] || '';
    this.manifestPatchContext_.profiles = profiles.split(',');

    /** @type {shaka.dash.DashParser.Context} */
    const context = {
      // Don't base on updatePeriod_ since emsg boxes can cause manifest
      // updates.
      dynamic: !isStaticType,
      presentationTimeline: presentationTimeline,
      period: null,
      periodInfo: null,
      adaptationSet: null,
      representation: null,
      bandwidth: 0,
      indexRangeWarningGiven: false,
      availabilityTimeOffset: availabilityTimeOffset,
      mediaPresentationDuration: null,
      profiles: profiles.split(','),
      roles: null,
      urlParams: shaka.dash.DashParser.defaultUrlParams_,
      name: '',
    };

    await contentSteeringPromise;

    // Parse MPD-level urlparam:2014 / urlparam:2016 descriptors (their
    // UrlQueryInfo / ExtUrlQueryInfo child, ISO/IEC 23009-1 Annex I).
    const essentials = shaka.dash.MpdUtils.parseEssentialProperties(mpd);
    const supplementals = shaka.dash.MpdUtils.parseSupplementalProperties(mpd);
    const isUrlParamDescriptor = (d) =>
      shaka.dash.DashParser.URL_PARAM_DESCRIPTOR_SCHEMES_.has(d.schemeIdUri);
    const mpdUrlParamDescriptor =
        essentials.find(isUrlParamDescriptor) ||
        supplementals.find(isUrlParamDescriptor);
    if (mpdUrlParamDescriptor) {
      const descriptorUrlParams =
          this.getURLParametersFunction_(mpdUrlParamDescriptor.element);
      if (descriptorUrlParams) {
        context.urlParams = descriptorUrlParams;
      }
    }

    // Parse MPD-level RequestParam elements (urlparam:2025, DASH 6th ed.)
    const mpdUrlParams = this.findRequestParamFn_(mpd, 'segment');
    if (mpdUrlParams) {
      context.urlParams = mpdUrlParams;
    }

    this.gapCount_ = 0;
    const periodsAndDuration = this.parsePeriods_(
        context, getBaseUris, mpd, /* newPeriod= */ false);
    const duration = periodsAndDuration.duration;
    const periods = periodsAndDuration.periods;

    if ((isStaticType && !this.isTransitionFromDynamicToStatic_) ||
        !periodsAndDuration.durationDerivedFromPeriods) {
      // Ignore duration calculated from Period lengths if this is dynamic.
      presentationTimeline.setDuration(duration || Infinity);
    }

    if (this.isLowLatency_ && this.lowLatencyMode_) {
      presentationTimeline.setAvailabilityTimeOffset(
          this.minTotalAvailabilityTimeOffset_);
    }

    // Use @maxSegmentDuration to override smaller, derived values.
    presentationTimeline.notifyMaxSegmentDuration(maxSegmentDuration || 1);
    if (goog.DEBUG && !this.isTransitionFromDynamicToStatic_) {
      presentationTimeline.assertIsValid();
    }

    if (this.isLowLatency_ && this.lowLatencyMode_) {
      const presentationDelay = suggestedPresentationDelay != null ?
          suggestedPresentationDelay : this.config_.defaultPresentationDelay;
      presentationTimeline.setDelay(presentationDelay);
    }

    await this.fillMissingKeyIds_();
    // Detect calls to stop().
    if (!this.playerInterface_) {
      return;
    }

    // These steps are not done on manifest update.
    if (!this.manifest_) {
      await this.periodCombiner_.combinePeriods(periods, context.dynamic);

      this.manifest_ = {
        presentationTimeline: presentationTimeline,
        variants: this.periodCombiner_.getVariants(),
        textStreams: this.periodCombiner_.getTextStreams(),
        imageStreams: this.periodCombiner_.getImageStreams(),
        chapterStreams: [],
        offlineSessionIds: [],
        sequenceMode: this.config_.dash.sequenceMode,
        ignoreManifestTimestampsInSegmentsMode: false,
        type: shaka.media.ManifestParser.DASH,
        serviceDescription:
            shaka.dash.ServiceDescriptionParser.parse(
                mpd, serviceLocationBaseUris),
        nextUrl: this.parseMpdChaining_(mpd),
        periodCount: periods.length,
        gapCount: this.gapCount_,
        isLowLatency: this.isLowLatency_,
        startTime: null,
      };

      // We only need to do clock sync when we're using presentation start
      // time. This condition also excludes VOD streams.
      if (presentationTimeline.usingPresentationStartTime()) {
        const TXml = shaka.util.TXml;
        const timingElements = TXml.findChildren(mpd, 'UTCTiming');
        const offset = await this.parseUtcTiming_(getBaseUris, timingElements);
        // Detect calls to stop().
        if (!this.playerInterface_) {
          return;
        }
        presentationTimeline.setClockOffset(offset);
      }

      // This is the first point where we have a meaningful presentation start
      // time, and we need to tell PresentationTimeline that so that it can
      // maintain consistency from here on.
      presentationTimeline.lockStartTime();

      if (this.periodCombiner_ &&
          !this.manifest_.presentationTimeline.isLive()) {
        this.periodCombiner_.release();
      }

      const programInformation =
          shaka.util.TXml.findChild(mpd, 'ProgramInformation');
      if (programInformation) {
        const eventName = shaka.util.FakeEvent.EventName.ProgramInformation;
        const data = (new Map()).set('detail', programInformation);
        const event = new shaka.util.FakeEvent(eventName, data);
        this.playerInterface_.onEvent(event);
      }
    } else {
      this.manifest_.periodCount = periods.length;
      this.manifest_.gapCount = this.gapCount_;
      // ServiceDescription can change between refreshes (Annex K), for
      // example to enable or reconfigure CMCD reporting.
      this.manifest_.serviceDescription =
          shaka.dash.ServiceDescriptionParser.parse(
              mpd, serviceLocationBaseUris);
      await this.postPeriodProcessing_(periods, /* isPatchUpdate= */ false);
    }

    // Add text streams to correspond to closed captions.  This happens right
    // after period combining, while we still have a direct reference, so that
    // any new streams will appear in the period combiner.
    this.playerInterface_.makeTextStreamsForClosedCaptions(this.manifest_);

    this.cleanStreamMap_();
    this.cleanContinuityCache_(periods);
  }

  /**
   * Handles common procedures after processing new periods.
   *
   * @param {!Array<shaka.extern.Period>} periods to be appended
   * @param {boolean} isPatchUpdate does call comes from mpd patch update
   * @private
   */
  async postPeriodProcessing_(periods, isPatchUpdate) {
    await this.periodCombiner_.combinePeriods(periods, true, isPatchUpdate);

    // Just update the variants and text streams, which may change as periods
    // are added or removed.
    this.manifest_.variants = this.periodCombiner_.getVariants();
    const textStreams = this.periodCombiner_.getTextStreams();
    if (textStreams.length > 0) {
      this.manifest_.textStreams = textStreams;
    }
    this.manifest_.imageStreams = this.periodCombiner_.getImageStreams();

    // Re-filter the manifest.  This will check any configured restrictions on
    // new variants, and will pass any new init data to DrmEngine to ensure
    // that key rotation works correctly.
    this.playerInterface_.filter(this.manifest_);
  }

  /**
   * Takes a formatted Patch MPD and converts it into a manifest.
   *
   * @param {!shaka.extern.xml.Node} mpd
   * @return {!Promise}
   * @private
   */
  async processPatchManifest_(mpd) {
    const TXml = shaka.util.TXml;

    const mpdId = mpd.attributes['mpdId'];
    const originalPublishTime = TXml.parseAttr(mpd, 'originalPublishTime',
        TXml.parseDate);
    if (!mpdId || mpdId !== this.manifestPatchContext_.mpdId ||
        originalPublishTime !== this.manifestPatchContext_.publishTime) {
      // Clean patch location nodes, so it will force full MPD update.
      this.patchLocationNodes_ = [];
      throw new shaka.util.Error(
          shaka.util.Error.Severity.RECOVERABLE,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.DASH_INVALID_PATCH);
    }

    /** @type {!Array<shaka.extern.Period>} */
    const newPeriods = [];
    /** @type {!Array<shaka.extern.xml.Node>} */
    const periodAdditions = [];
    /** @type {!Set<string>} */
    const modifiedTimelines = new Set();

    for (const patchNode of TXml.getChildNodes(mpd)) {
      let handled = true;
      const paths = TXml.parseXpath(patchNode.attributes['sel'] || '');
      const node = paths[paths.length - 1];
      const content = TXml.getContents(patchNode) || '';

      if (node.name === 'MPD') {
        if (node.attribute === 'mediaPresentationDuration') {
          const content = TXml.getContents(patchNode) || '';
          this.parsePatchMediaPresentationDurationChange_(content);
        } else if (node.attribute === 'type') {
          this.parsePatchMpdTypeChange_(content);
        } else if (node.attribute === 'publishTime') {
          this.manifestPatchContext_.publishTime = TXml.parseDate(content) || 0;
        } else if (node.attribute === null && patchNode.tagName === 'add') {
          periodAdditions.push(patchNode);
        } else {
          handled = false;
        }
      } else if (node.name === 'PatchLocation') {
        this.updatePatchLocationNodes_(patchNode);
      } else if (node.name === 'Period') {
        if (patchNode.tagName === 'add') {
          periodAdditions.push(patchNode);
        } else if (patchNode.tagName === 'remove' && node.id) {
          this.removePatchPeriod_(node.id);
        }
      } else if (node.name === 'SegmentTemplate') {
        const timelines = this.modifySegmentTemplate_(patchNode);
        for (const timeline of timelines) {
          modifiedTimelines.add(timeline);
        }
      } else if (node.name === 'SegmentTimeline' || node.name === 'S') {
        const timelines = this.modifyTimepoints_(patchNode);
        for (const timeline of timelines) {
          modifiedTimelines.add(timeline);
        }
      } else {
        handled = false;
      }
      if (!handled) {
        shaka.log.warning('Unhandled ' + patchNode.tagName + ' operation',
            patchNode.attributes['sel']);
      }
    }

    for (const timeline of modifiedTimelines) {
      this.parsePatchSegment_(timeline);
    }

    // Add new periods after extending timelines, as new periods
    // remove context cache of previous periods.
    for (const periodAddition of periodAdditions) {
      newPeriods.push(...this.parsePatchPeriod_(periodAddition));
    }

    if (newPeriods.length) {
      this.manifest_.periodCount += newPeriods.length;
      this.manifest_.gapCount = this.gapCount_;
      await this.fillMissingKeyIds_();
      // Detect calls to stop().
      if (!this.playerInterface_) {
        return;
      }
      await this.postPeriodProcessing_(newPeriods, /* isPatchUpdate= */ true);
    }
    if (this.manifestPatchContext_.type == 'static') {
      const duration = this.manifestPatchContext_.mediaPresentationDuration;
      this.manifest_.presentationTimeline.setDuration(duration || Infinity);
    }
  }

  /**
   * Handles manifest type changes, this transition is expected to be
   * "dynamic" to "static".
   *
   * @param {!string} mpdType
   * @private
   */
  parsePatchMpdTypeChange_(mpdType) {
    this.manifest_.presentationTimeline.setStatic(mpdType == 'static');
    this.manifestPatchContext_.type = mpdType;
    for (const context of this.contextCache_.values()) {
      context.dynamic = mpdType == 'dynamic';
    }
    if (mpdType == 'static') {
      // Manifest is no longer dynamic, so stop live updates.
      this.updatePeriod_ = -1;
    }
  }

  /**
   * @param {string} durationString
   * @private
   */
  parsePatchMediaPresentationDurationChange_(durationString) {
    const duration = shaka.util.TXml.parseDuration(durationString);
    if (duration == null) {
      return;
    }
    this.manifestPatchContext_.mediaPresentationDuration = duration;
    for (const context of this.contextCache_.values()) {
      context.mediaPresentationDuration = duration;
    }
  }

  /**
   * Ingests a full MPD period element from a patch update
   *
   * @param {!shaka.extern.xml.Node} periods
   * @private
   */
  parsePatchPeriod_(periods) {
    goog.asserts.assert(this.manifestPatchContext_.getBaseUris,
        'Must provide getBaseUris on manifestPatchContext_');

    /** @type {shaka.dash.DashParser.Context} */
    const context = {
      dynamic: this.manifestPatchContext_.type == 'dynamic',
      presentationTimeline: this.manifest_.presentationTimeline,
      period: null,
      periodInfo: null,
      adaptationSet: null,
      representation: null,
      bandwidth: 0,
      indexRangeWarningGiven: false,
      availabilityTimeOffset: this.manifestPatchContext_.availabilityTimeOffset,
      profiles: this.manifestPatchContext_.profiles,
      mediaPresentationDuration:
          this.manifestPatchContext_.mediaPresentationDuration,
      roles: null,
      urlParams: shaka.dash.DashParser.defaultUrlParams_,
      name: '',
    };

    const periodsAndDuration = this.parsePeriods_(context,
        this.manifestPatchContext_.getBaseUris, periods, /* newPeriod= */ true);

    return periodsAndDuration.periods;
  }

  /**
   * @param {string} periodId
   * @private
   */
  removePatchPeriod_(periodId) {
    const SegmentTemplate = shaka.dash.SegmentTemplate;
    this.manifest_.periodCount--;
    for (const contextId of this.contextCache_.keys()) {
      if (contextId.startsWith(periodId)) {
        const context = this.contextCache_.get(contextId);
        SegmentTemplate.removeTimepoints(context);
        this.parsePatchSegment_(contextId);
        this.contextCache_.delete(contextId);
      }
    }
    const newPeriods = this.lastManifestUpdatePeriodIds_.filter((pID) => {
      return pID !== periodId;
    });
    this.lastManifestUpdatePeriodIds_ = newPeriods;
    this.parsedPeriodCache_.delete(periodId);
  }

  /**
   * @param {!Array<shaka.util.TXml.PathNode>} paths
   * @return {!Array<string>}
   * @private
   */
  getContextIdsFromPath_(paths) {
    let periodId = '';
    let adaptationSetId = '';
    let adaptationSetPosition = -1;
    let representationId = '';
    for (const node of paths) {
      if (node.name === 'Period') {
        periodId = node.id;
      } else if (node.name === 'AdaptationSet') {
        adaptationSetId = node.id;
        if (node.position !== null) {
          adaptationSetPosition = node.position;
        }
      } else if (node.name === 'Representation') {
        representationId = node.id;
      }
    }

    /** @type {!Array<string>} */
    const contextIds = [];

    if (representationId) {
      contextIds.push(periodId + ',' + representationId);
    } else {
      if (adaptationSetId) {
        for (const context of this.contextCache_.values()) {
          if (context.period.id === periodId &&
              context.adaptationSet.id === adaptationSetId &&
              context.representation.id) {
            contextIds.push(periodId + ',' + context.representation.id);
          }
        }
      } else {
        if (adaptationSetPosition > -1) {
          for (const context of this.contextCache_.values()) {
            if (context.period.id === periodId &&
                context.adaptationSet.position === adaptationSetPosition &&
                context.representation.id) {
              contextIds.push(periodId + ',' + context.representation.id);
            }
          }
        }
      }
    }

    return contextIds;
  }

  /**
   * Modifies SegmentTemplate based on MPD patch.
   *
   * @param {!shaka.extern.xml.Node} patchNode
   * @return {!Array<string>} context ids with updated timeline
   * @private
   */
  modifySegmentTemplate_(patchNode) {
    const TXml = shaka.util.TXml;
    const paths = TXml.parseXpath(patchNode.attributes['sel'] || '');
    const lastPath = paths[paths.length - 1];
    if (!lastPath.attribute) {
      return [];
    }
    const contextIds = this.getContextIdsFromPath_(paths);
    const content = TXml.getContents(patchNode) || '';

    for (const contextId of contextIds) {
      /** @type {shaka.dash.DashParser.Context} */
      const context = this.contextCache_.get(contextId);
      goog.asserts.assert(context && context.representation.segmentTemplate,
          'cannot modify segment template');
      TXml.modifyNodeAttribute(context.representation.segmentTemplate,
          patchNode.tagName, lastPath.attribute, content);
    }
    return contextIds;
  }

  /**
   * Ingests Patch MPD segments into timeline.
   *
   * @param {!shaka.extern.xml.Node} patchNode
   * @return {!Array<string>} context ids with updated timeline
   * @private
   */
  modifyTimepoints_(patchNode) {
    const TXml = shaka.util.TXml;
    const SegmentTemplate = shaka.dash.SegmentTemplate;

    const paths = TXml.parseXpath(patchNode.attributes['sel'] || '');
    const contextIds = this.getContextIdsFromPath_(paths);

    for (const contextId of contextIds) {
      /** @type {shaka.dash.DashParser.Context} */
      const context = this.contextCache_.get(contextId);
      SegmentTemplate.modifyTimepoints(context, patchNode);
    }
    return contextIds;
  }

  /**
   * Parses modified segments.
   *
   * @param {string} contextId
   * @private
   */
  parsePatchSegment_(contextId) {
    /** @type {shaka.dash.DashParser.Context} */
    const context = this.contextCache_.get(contextId);

    const currentStream = this.streamMap_.get(contextId);
    goog.asserts.assert(currentStream, 'stream should exist');

    if (currentStream.segmentIndex) {
      currentStream.segmentIndex.evict(
          this.manifest_.presentationTimeline.getSegmentAvailabilityStart());
    }

    try {
      const requestSegment = (uris, startByte, endByte, isInit) => {
        return this.requestSegment_(uris, startByte, endByte, isInit);
      };
      // TODO we should obtain lastSegmentNumber if possible
      const streamInfo = shaka.dash.SegmentTemplate.createStreamInfo(
          context, requestSegment, this.streamMap_, /* isUpdate= */ true,
          this.config_.dash.initialSegmentLimit, this.periodDurations_,
          context.representation.aesKey, /* lastSegmentNumber= */ null,
          /* isPatchUpdate= */ true, this.continuityCache_);
      currentStream.createSegmentIndex = async () => {
        if (!currentStream.segmentIndex) {
          currentStream.segmentIndex =
                await streamInfo.generateSegmentIndex();
        }
      };
    } catch (error) {
      const ContentType = shaka.util.ManifestParserUtils.ContentType;
      const contentType = context.representation.contentType;
      const isText = contentType == ContentType.TEXT ||
            contentType == ContentType.APPLICATION;
      const isImage = contentType == ContentType.IMAGE;
      if (!(isText || isImage) ||
            error.code != shaka.util.Error.Code.DASH_NO_SEGMENT_INFO) {
        // We will ignore any DASH_NO_SEGMENT_INFO errors for text/image
        throw error;
      }
    }
  }

  /**
   * Enforces the EssentialProperty conformance rule at MPD level
   * (ISO/IEC 23009-1 clause 5.8.4.8).  EssentialProperty descriptors are
   * grouped by their id attribute, and for each group at least one scheme must
   * be recognized by the parser.  If a whole group is unrecognized, the content
   * cannot be presented and parsing fails.
   *
   * @param {!shaka.extern.xml.Node} mpd
   * @private
   */
  checkMpdEssentialProperties_(mpd) {
    const supported = shaka.dash.DashParser.SUPPORTED_ESSENTIAL_PROPERTIES_;
    const essentials = shaka.dash.MpdUtils.parseEssentialProperties(mpd);
    if (!essentials.length) {
      return;
    }
    // Group EssentialProperty descriptors by @id.  Descriptors without an @id
    // do not share an @id with any other, so each is its own group and must be
    // recognized on its own.
    /** @type {!Map<string, !Array<shaka.dash.MpdUtils.Descriptor>>} */
    const groups = new Map();
    let noIdCounter = 0;
    for (const descriptor of essentials) {
      const key = descriptor.id != null ?
          'id:' + descriptor.id : 'no-id:' + (noIdCounter++);
      groups.getOrInsert(key, []).push(descriptor);
    }
    for (const group of groups.values()) {
      const recognized = group.some((d) => supported.has(d.schemeIdUri));
      if (!recognized) {
        throw new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.MANIFEST,
            shaka.util.Error.Code.DASH_UNSUPPORTED_ESSENTIAL_PROPERTY,
            group.map((d) => d.schemeIdUri));
      }
    }
  }

  /**
   * Reads chaining url.
   *
   * @param {!shaka.extern.xml.Node} mpd
   * @return {?string}
   * @private
   */
  parseMpdChaining_(mpd) {
    const supplementals = shaka.dash.MpdUtils.parseSupplementalProperties(mpd);
    const chaining = shaka.dash.MpdUtils.getDescriptor(
        supplementals, 'urn:mpeg:dash:chaining:2016');
    if (!chaining || !chaining.value) {
      return null;
    }
    return shaka.util.URL.applyUrlParams(
        chaining.value, this.findRequestParamFn_(mpd, 'chaining'));
  }

  /**
   * Reads and parses the periods from the manifest.  This first does some
   * partial parsing so the start and duration is available when parsing
   * children.
   *
   * @param {shaka.dash.DashParser.Context} context
   * @param {function(): !Array<string>} getBaseUris
   * @param {!shaka.extern.xml.Node} mpd
   * @param {!boolean} newPeriod
   * @return {{
   *   periods: !Array<shaka.extern.Period>,
   *   duration: ?number,
   *   durationDerivedFromPeriods: boolean,
   * }}
   * @private
   */
  parsePeriods_(context, getBaseUris, mpd, newPeriod) {
    const TXml = shaka.util.TXml;
    let presentationDuration = context.mediaPresentationDuration;

    if (!presentationDuration) {
      presentationDuration = TXml.parseAttr(
          mpd, 'mediaPresentationDuration', TXml.parseDuration);
      this.manifestPatchContext_.mediaPresentationDuration =
          presentationDuration;
    }

    let seekRangeStart = 0;
    if (this.manifest_ && this.manifest_.presentationTimeline &&
        this.isTransitionFromDynamicToStatic_) {
      seekRangeStart = this.manifest_.presentationTimeline.getSeekRangeStart();
    }

    const periods = [];
    let prevEnd = seekRangeStart;
    const periodNodes = TXml.findChildren(mpd, 'Period');
    const usePeriodCache = context.dynamic;
    if (!usePeriodCache) {
      this.parsedPeriodCache_.clear();
    }
    let offset = 0;
    const oldInnerIds = (usePeriodCache && !newPeriod) ?
        new Set(this.lastManifestUpdatePeriodIds_.slice(1, -1)) : null;

    for (let i = 0; i < periodNodes.length; i++) {
      const elem = periodNodes[i];
      const next = periodNodes[i + 1];
      let start = /** @type {number|null} */ (
        TXml.parseAttr(elem, 'start', TXml.parseDuration, null));
      let periodId = elem.attributes['id'];
      const givenDuration =
          TXml.parseAttr(elem, 'duration', TXml.parseDuration);
      if (i == 0 && this.isTransitionFromDynamicToStatic_) {
        offset = seekRangeStart - (start || 0);
      }
      if (start == null) {
        start = prevEnd;
      } else {
        if (this.isTransitionFromDynamicToStatic_) {
          start = start + offset;
        }
      }
      let periodDuration = null;
      if (next) {
        // "The difference between the start time of a Period and the start time
        // of the following Period is the duration of the media content
        // represented by this Period."
        const nextStart =
            TXml.parseAttr(next, 'start', TXml.parseDuration);
        if (nextStart != null) {
          periodDuration = nextStart - start + seekRangeStart;
        }
      } else if (presentationDuration != null) {
        // "The Period extends until the Period.start of the next Period, or
        // until the end of the Media Presentation in the case of the last
        // Period."
        periodDuration = presentationDuration - start + seekRangeStart;
      }

      const threshold =
          shaka.util.ManifestParserUtils.GAP_OVERLAP_TOLERANCE_SECONDS;
      if (periodDuration && givenDuration &&
          Math.abs(periodDuration - givenDuration) > threshold) {
        shaka.log.warning('There is a gap/overlap between Periods', elem);

        // This means it's a gap, the distance between period starts is
        // larger than the period's duration
        if (periodDuration > givenDuration) {
          this.gapCount_++;
        }
      }
      // Only use the @duration in the MPD if we can't calculate it.  We should
      // favor the @start of the following Period.  This ensures that there
      // aren't gaps between Periods.
      if (periodDuration == null) {
        periodDuration = givenDuration;
      }

      /**
       * This is to improve robustness when the player observes manifest with
       * past periods that are inconsistent to previous ones.
       *
       * This may happen when a CDN or proxy server switches its upstream from
       * one encoder to another redundant encoder.
       *
       * Skip periods that match all of the following criteria:
       * - Start time is earlier than latest period start time ever seen
       * - Period ID is never seen in the previous manifest
       * - Not the last period in the manifest
       *
       * Periods that meet the aforementioned criteria are considered invalid
       * and should be safe to discard.
       */

      if (this.largestPeriodStartTime_ !== null &&
        periodId != null && start !== null &&
        start < this.largestPeriodStartTime_ &&
        !this.lastManifestUpdatePeriodIds_.includes(periodId) &&
        i + 1 != periodNodes.length) {
        shaka.log.debug(
            `Skipping Period with ID ${periodId} as its start time is smaller` +
            ' than the largest period start time that has been seen, and ID ' +
            'is unseen before');
        continue;
      }


      // Save maximum period start time if it is the last period
      if (start !== null &&
        (this.largestPeriodStartTime_ === null ||
          start > this.largestPeriodStartTime_)) {
        this.largestPeriodStartTime_ = start;
      }

      // Parse child nodes.
      const info = {
        start: start,
        duration: periodDuration,
        node: elem,
        isLastPeriod: periodDuration == null || !next,
      };
      let period = null;
      const isInnerId = i > 0 && i < periodNodes.length - 1;
      if (usePeriodCache &&
        oldInnerIds &&
        isInnerId &&
        !newPeriod) {
        periodId ??= this.periodIdFallback_(start);
        if (oldInnerIds.has(periodId)) {
          const parsedPeriod =
            this.parsedPeriodCache_.get(periodId);
          if (parsedPeriod) {
            period = parsedPeriod;
          }
        }
      }
      if (!period) {
        period = this.parsePeriod_(context, getBaseUris, info);

        if (usePeriodCache && period.id) {
          this.parsedPeriodCache_.set(period.id, period);
        }
      }
      periods.push(period);

      if (period.id && periodDuration) {
        this.periodDurations_.set(period.id, periodDuration);
      }

      if (periodDuration == null) {
        if (next) {
          // If the duration is still null and we aren't at the end, then we
          // will skip any remaining periods.
          shaka.log.warning(
              'Skipping Period', i + 1, 'and any subsequent Periods:', 'Period',
              i + 1, 'does not have a valid start time.', next);
        }

        // The duration is unknown, so the end is unknown.
        prevEnd = null;
        break;
      }

      prevEnd = start + periodDuration;
    } // end of period parsing loop

    if (usePeriodCache && !newPeriod) {
      this.prunePeriodCache_(periods);
    }

    if (newPeriod) {
      // append new period from the patch manifest
      for (const el of periods) {
        const periodID = el.id;
        if (!this.lastManifestUpdatePeriodIds_.includes(periodID)) {
          this.lastManifestUpdatePeriodIds_.push(periodID);
        }
      }
    } else {
      // Replace previous seen periods with the current one.
      this.lastManifestUpdatePeriodIds_ = periods.map((el) => el.id);
    }

    if (presentationDuration != null) {
      if (prevEnd != null) {
        const threshold =
            shaka.util.ManifestParserUtils.GAP_OVERLAP_TOLERANCE_SECONDS;
        const difference = prevEnd - seekRangeStart - presentationDuration;
        if (Math.abs(difference) > threshold) {
          shaka.log.warning(
              '@mediaPresentationDuration does not match the total duration ',
              'of all Periods.');
          // Assume @mediaPresentationDuration is correct.
        }
      }
      return {
        periods: periods,
        duration: presentationDuration + seekRangeStart,
        durationDerivedFromPeriods: false,
      };
    } else {
      return {
        periods: periods,
        duration: prevEnd,
        durationDerivedFromPeriods: true,
      };
    }
  }

  /**
   * @param {!Array<shaka.extern.Period>} periods
   * @private
   */
  prunePeriodCache_(periods) {
    const activeIds = new Set(periods.map((period) => period.id));
    for (const id of Array.from(this.parsedPeriodCache_.keys())) {
      if (!activeIds.has(id)) {
        this.parsedPeriodCache_.delete(id);
      }
    }
  }

  /**
   * @param {number} start
   * @return {string}
   * @private
   */
  periodIdFallback_(start) {
    return '__shaka_period_' + start;
  }

  /**
   * Clean StreamMap Object to remove reference of deleted Stream Object
   * @private
   */
  cleanStreamMap_() {
    const oldPeriodIds = Array.from(this.indexStreamMap_.keys());
    const diffPeriodsIDs = oldPeriodIds.filter((pId) => {
      return !this.lastManifestUpdatePeriodIds_.includes(pId);
    });
    for (const pId of diffPeriodsIDs) {
      let shouldDeleteIndex = true;
      for (const contextId of this.indexStreamMap_.get(pId)) {
        const stream = this.streamMap_.get(contextId);
        if (!stream) {
          continue;
        }
        if (stream.segmentIndex && !stream.segmentIndex.isEmpty()) {
          shouldDeleteIndex = false;
          continue;
        }
        if (this.periodCombiner_) {
          this.periodCombiner_.deleteStream(stream, pId);
        }
        this.streamMap_.delete(contextId);
      }
      if (shouldDeleteIndex) {
        this.indexStreamMap_.delete(pId);
      }
    }
  }

  /**
   * Clean continuityCache Object to remove reference of removed periods.
   * This should end up running after the current manifest has been processed
   * so that it can use previous periods to calculate the continuity of the new
   * periods.
   * @param {!Array<shaka.extern.Period>} periods
   * @private
   */
  cleanContinuityCache_(periods) {
    const activePeriodId = new Set(periods.map((p) => p.id));
    for (const key of this.continuityCache_.keys()) {
      if (!activePeriodId.has(key)) {
        this.continuityCache_.delete(key);
      }
    }
  }

  /**
   * Parses a Period XML element.  Unlike the other parse methods, this is not
   * given the Node; it is given a PeriodInfo structure.  Also, partial parsing
   * was done before this was called so start and duration are valid.
   *
   * @param {shaka.dash.DashParser.Context} context
   * @param {function(): !Array<string>} getBaseUris
   * @param {shaka.dash.DashParser.PeriodInfo_} periodInfo
   * @return {shaka.extern.Period}
   * @private
   */
  parsePeriod_(context, getBaseUris, periodInfo) {
    const Functional = shaka.util.Functional;
    const TXml = shaka.util.TXml;
    const ContentType = shaka.util.ManifestParserUtils.ContentType;

    goog.asserts.assert(periodInfo.node, 'periodInfo.node should exist');
    context.period = this.createFrame_(periodInfo.node, null, getBaseUris);
    context.periodInfo = periodInfo;
    context.period.availabilityTimeOffset = context.availabilityTimeOffset;

    // If the period doesn't have an ID, give it one based on its start time.
    if (!context.period.id) {
      shaka.log.info(
          'No Period ID given for Period with start time ' + periodInfo.start +
          ',  Assigning a default');
      context.period.id = this.periodIdFallback_(periodInfo.start);
    }

    const eventStreamNodes =
        TXml.findChildren(periodInfo.node, 'EventStream');
    const availabilityStart =
        context.presentationTimeline.getSegmentAvailabilityStart();

    for (const node of eventStreamNodes) {
      this.parseEventStream_(
          periodInfo.start, periodInfo.duration, node, availabilityStart);
    }


    const supplementals =
        shaka.dash.MpdUtils.parseSupplementalProperties(periodInfo.node);
    for (const prop of supplementals) {
      if (shaka.dash.DashParser.URL_PARAM_DESCRIPTOR_SCHEMES_.has(
          prop.schemeIdUri)) {
        const urlParams = this.getURLParametersFunction_(prop.element);
        if (urlParams) {
          context.urlParams = urlParams;
        }
      }
    }
    // Parse Period-level RequestParam elements (urlparam:2025 scheme)
    const periodUrlParams =
        this.findRequestParamFn_(periodInfo.node, 'segment');
    if (periodUrlParams) {
      context.urlParams = periodUrlParams;
    }

    let adaptationSets =
        TXml.findChildren(periodInfo.node, 'AdaptationSet')
            .map((node, position) =>
              this.parseAdaptationSet_(context, position, node))
            .filter(Functional.isNotNull);

    // For dynamic manifests, we use rep IDs internally, and they must be
    // unique.
    if (context.dynamic) {
      const uniqueIds = new Set();
      let totalIds = 0;
      for (let i = 0; i < adaptationSets.length; i++) {
        const repIds = adaptationSets[i].representationIds;
        for (let j = 0; j < repIds.length; j++) {
          uniqueIds.add(repIds[j]);
          totalIds++;
        }
      }

      if (totalIds != uniqueIds.size) {
        throw new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.MANIFEST,
            shaka.util.Error.Code.DASH_DUPLICATE_REPRESENTATION_ID);
      }
    }

    /** @type {!Map<string, shaka.extern.Stream>} */
    const dependencyStreamMap = new Map();
    for (const adaptationSet of adaptationSets) {
      for (const [dependencyId, stream] of adaptationSet.dependencyStreamMap) {
        dependencyStreamMap.set(dependencyId, stream);
      }
    }

    if (dependencyStreamMap.size) {
      // Collect which AdaptationSet indices contain streams that need
      // dependency-stream clones so we only re-parse those specific sets.
      /** @type {!Map<number, !Array<string>>} */
      const setsNeedingReparse = new Map();
      for (let i = 0; i < adaptationSets.length; i++) {
        const streams = adaptationSets[i].streams;
        for (let j = 0; j < streams.length; j++) {
          if (dependencyStreamMap.has(streams[j].originalId)) {
            if (!setsNeedingReparse.has(i)) {
              setsNeedingReparse.set(i, []);
            }
            setsNeedingReparse.get(i).push(streams[j].originalId);
          }
        }
      }

      if (setsNeedingReparse.size) {
        const adaptationSetNodes =
            TXml.findChildren(periodInfo.node, 'AdaptationSet');
        const originalContextName = context.name;
        context.name = 'dependencyStream';

        setsNeedingReparse.forEach((originalIds, setIndex) => {
          const asNode = adaptationSetNodes[setIndex];
          if (!asNode) {
            return;
          }
          const duplicateSet =
              this.parseAdaptationSet_(context, setIndex, asNode);
          if (!duplicateSet) {
            return;
          }
          const streamsWithDependencyStream = [];
          for (let k = 0; k < originalIds.length; k++) {
            const origId = originalIds[k];
            const newStream = duplicateSet.streams.find(
                (s) => s.originalId == origId);
            if (newStream) {
              const depStream =
                  dependencyStreamMap.get(newStream.originalId || '');
              newStream.dependencyStream = depStream;
              newStream.originalId += depStream.originalId;
              newStream.baseOriginalId =
                  depStream.baseOriginalId;
              streamsWithDependencyStream.push(newStream);
            }
          }
          if (streamsWithDependencyStream.length) {
            adaptationSets[setIndex].streams.push(
                ...streamsWithDependencyStream);
          }
        });

        context.name = originalContextName;
      }
    }

    adaptationSets =
        this.processPreselections_(context, periodInfo, adaptationSets);

    const [trickModeAdaptationSets, normalAdaptationSets] =
        shaka.util.ArrayUtils.partition(
            adaptationSets, (as) => !!as.trickModeFor);

    // Trick mode adaptation sets only contain I-frames.
    for (const trickModeSet of trickModeAdaptationSets) {
      for (const stream of trickModeSet.streams) {
        stream.isIframe = true;
      }
    }

    // Attach trick mode tracks to normal tracks.
    if (!this.config_.disableIFrames) {
      for (const trickModeSet of trickModeAdaptationSets) {
        const targetIds = trickModeSet.trickModeFor.split(' ');
        for (const normalSet of normalAdaptationSets) {
          if (targetIds.includes(normalSet.id)) {
            for (const stream of normalSet.streams) {
              shaka.util.StreamUtils.setBetterIFrameStream(
                  stream, trickModeSet.streams);
            }
          }
        }
      }
    }

    const audioStreams = this.getStreamsFromSets_(
        this.config_.disableAudio,
        normalAdaptationSets,
        ContentType.AUDIO);
    const videoStreams = this.getStreamsFromSets_(
        this.config_.disableVideo,
        normalAdaptationSets,
        ContentType.VIDEO);
    const textStreams = this.getStreamsFromSets_(
        this.config_.disableText,
        normalAdaptationSets,
        ContentType.TEXT);
    const imageStreams = this.getStreamsFromSets_(
        this.config_.disableThumbnails,
        normalAdaptationSets,
        ContentType.IMAGE);

    if (videoStreams.length === 0 && audioStreams.length === 0) {
      throw new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.DASH_EMPTY_PERIOD,
      );
    }

    return {
      id: context.period.id,
      audioStreams,
      videoStreams,
      textStreams,
      imageStreams,
    };
  }

  /**
   * Gets the streams from the given sets or returns an empty array if disabled
   * or no streams are found.
   * @param {boolean} disabled
   * @param {!Array<!shaka.dash.DashParser.AdaptationInfo_>} adaptationSets
   * @param {string} contentType
   * @private
   */
  getStreamsFromSets_(disabled, adaptationSets, contentType) {
    if (disabled || !adaptationSets.length) {
      return [];
    }

    return adaptationSets.reduce((all, part) => {
      if (part.contentType != contentType) {
        return all;
      }

      all.push(...part.streams);
      return all;
    }, []);
  }

  /**
   * Processes Preselections (ISO/IEC 23009-1 clause 5.3.11) signaled through
   * Period-level Preselection elements or through preselection descriptors on
   * AdaptationSets.
   *
   * Only Preselections whose components resolve to a single audio
   * AdaptationSet are supported for now: those correspond to media components
   * multiplexed at the elementary-stream level (for example Dolby AC-4 or
   * MPEG-H presentations), where each Preselection re-describes the same
   * segments as a different experience.  Each of them is materialized as a
   * copy of the AdaptationSet streams with the Preselection annotations
   * (language, label, codecs, channels, roles) applied, so every experience
   * surfaces as a regular audio track.  Preselections referencing multiple
   * AdaptationSets or ContentComponents are not supported yet and are
   * ignored.
   *
   * @param {shaka.dash.DashParser.Context} context
   * @param {shaka.dash.DashParser.PeriodInfo_} periodInfo
   * @param {!Array<!shaka.dash.DashParser.AdaptationInfo_>} adaptationSets
   * @return {!Array<!shaka.dash.DashParser.AdaptationInfo_>}
   * @private
   */
  processPreselections_(context, periodInfo, adaptationSets) {
    const TXml = shaka.util.TXml;
    const ContentType = shaka.util.ManifestParserUtils.ContentType;

    const periodNode = periodInfo.node;
    goog.asserts.assert(periodNode, 'periodInfo.node should exist');

    // Normalized Preselection definitions gathered from both signaling forms.
    // Element-based definitions keep their node so the common attributes and
    // elements (clause 5.3.11.3) can be applied to the resulting streams;
    // descriptor-based definitions carry no overrides.
    /**
     * @type {!Array<{
     *   id: string,
     *   tag: ?string,
     *   componentIds: !Array<string>,
     *   node: ?shaka.extern.xml.Node,
     * }>}
     */
    const definitions = [];

    for (const node of TXml.findChildren(periodNode, 'Preselection')) {
      const components = node.attributes['preselectionComponents'];
      if (!components) {
        shaka.log.warning('Preselection element is missing the required ' +
            '@preselectionComponents attribute. Ignoring it.');
        continue;
      }
      definitions.push({
        id: node.attributes['id'] || '1',
        tag: node.attributes['tag'] || null,
        componentIds: components.trim().split(/\s+/),
        node,
      });
    }

    for (const adaptationSet of adaptationSets) {
      for (const descriptor of adaptationSet.preselectionDescriptors) {
        if (descriptor.componentIds.length) {
          definitions.push({
            id: descriptor.tag || '1',
            tag: descriptor.tag,
            componentIds: descriptor.componentIds,
            node: null,
          });
        }
      }
    }

    if (!definitions.length &&
        !adaptationSets.some((as) => as.preselectionDescriptors.length)) {
      return adaptationSets;
    }

    const adaptationSetNodes =
        TXml.findChildren(periodNode, 'AdaptationSet');

    // AdaptationSet ids referenced by at least one supported Preselection.
    /** @type {!Set<string>} */
    const referencedIds = new Set();
    // Per-Preselection stream copies, keyed by AdaptationSet id.
    /** @type {!Map<string, !Array<shaka.extern.Stream>>} */
    const streamCopies = new Map();

    for (const definition of definitions) {
      const componentIds = [...new Set(definition.componentIds)];
      const referenced = componentIds.map(
          (id) => adaptationSets.find((as) => as.id == id));
      if (referenced.some((as) => !as)) {
        shaka.log.warning('Preselection', definition.id, 'references ids',
            componentIds, 'that do not all match an AdaptationSet ' +
            '(ContentComponent references are not supported). Ignoring it.');
        continue;
      }
      if (referenced.length != 1) {
        shaka.log.warning('Preselection', definition.id, 'references ' +
            'multiple AdaptationSets, which is not supported yet. ' +
            'Ignoring it.');
        continue;
      }
      const adaptationSet = referenced[0];
      if (adaptationSet.trickModeFor ||
          adaptationSet.contentType != ContentType.AUDIO) {
        shaka.log.warning('Preselection', definition.id, 'does not reference ',
            'an audio AdaptationSet, which is not supported yet. ' +
            'Ignoring it.');
        continue;
      }

      referencedIds.add(adaptationSet.id);

      const preselectionNode = definition.node;
      if (!preselectionNode) {
        // A descriptor-based Preselection over a single AdaptationSet carries
        // no overrides: the AdaptationSet itself already describes the
        // experience, so just link its streams to the Preselection.
        for (const stream of adaptationSet.streams) {
          if (!stream.preselection) {
            stream.preselection = {id: definition.id, tag: definition.tag};
          }
        }
        continue;
      }

      const nodeIndex = adaptationSetNodes.findIndex(
          (node) => node.attributes['id'] == adaptationSet.id);
      if (nodeIndex < 0) {
        continue;
      }

      // Re-parse the AdaptationSet under a Preselection-specific context name
      // so the copies are distinct stream objects with stable identity across
      // manifest updates (same pattern as dependency streams).
      const originalContextName = context.name;
      context.name = 'preselection_' + definition.id;
      const duplicateSet = this.parseAdaptationSet_(
          context, nodeIndex, adaptationSetNodes[nodeIndex]);
      context.name = originalContextName;
      if (!duplicateSet) {
        continue;
      }

      for (const stream of duplicateSet.streams) {
        this.applyPreselectionToStream_(stream, definition.id,
            preselectionNode);
      }
      if (streamCopies.has(adaptationSet.id)) {
        streamCopies.get(adaptationSet.id).push(...duplicateSet.streams);
      } else {
        streamCopies.set(adaptationSet.id, duplicateSet.streams);
      }
    }

    return adaptationSets.filter((adaptationSet) => {
      const copies = streamCopies.get(adaptationSet.id);
      const essential = adaptationSet.preselectionDescriptors.some(
          (descriptor) => descriptor.essential);
      if (copies) {
        if (essential) {
          // Only consumable as part of a Preselection: expose the
          // per-Preselection streams instead of the plain ones.
          adaptationSet.streams = copies;
        } else {
          adaptationSet.streams = adaptationSet.streams.concat(copies);
        }
        return true;
      }
      if (essential && !referencedIds.has(adaptationSet.id)) {
        shaka.log.warning('AdaptationSet', adaptationSet.id, 'is only ' +
            'consumable through a Preselection that is not supported. ' +
            'Ignoring it.');
        return false;
      }
      return true;
    });
  }

  /**
   * Applies the annotations of a Preselection element (ISO/IEC 23009-1
   * clause 5.3.11.3) to one of its stream copies.  Per that clause, the
   * attributes of the Preselection re-describe the experience: in particular
   * its codecs attribute replaces the codecs of the Adaptation Set.
   *
   * @param {shaka.extern.Stream} stream
   * @param {string} preselectionId
   * @param {!shaka.extern.xml.Node} node The Preselection element.
   * @private
   */
  applyPreselectionToStream_(stream, preselectionId, node) {
    const TXml = shaka.util.TXml;

    // Streams may be reused from the stream map on manifest updates, so all
    // of these mutations must be idempotent.
    stream.preselection = {
      id: preselectionId,
      tag: node.attributes['tag'] || null,
    };

    const suffix = '_preselection_' + preselectionId;
    if (!stream.originalId || !stream.originalId.endsWith(suffix)) {
      stream.originalId = (stream.originalId || '') + suffix;
    }
    // Keep the copies out of the audio group of the original streams, so ABR
    // never hops between different Preselections of the same AdaptationSet.
    if (stream.groupId && !stream.groupId.endsWith(suffix)) {
      stream.groupId += suffix;
    }

    const lang = node.attributes['lang'];
    if (lang) {
      stream.language = shaka.util.LanguageUtils.normalize(lang);
      stream.originalLanguage = lang;
    }

    const codecs = node.attributes['codecs'];
    if (codecs) {
      stream.codecs = codecs;
      stream.fullMimeTypes = new Set([shaka.util.MimeUtils.getFullType(
          stream.mimeType, codecs)]);
    }

    const label = this.parseLabel_(node);
    if (label) {
      stream.label = label;
    }

    const channelsCount = this.parseAudioChannels_(
        TXml.findChildren(node, 'AudioChannelConfiguration'));
    if (channelsCount) {
      stream.channelsCount = channelsCount;
    }

    const parsedRoles = this.parseRoles_(node);
    if (parsedRoles.roleValues.length) {
      stream.roles = parsedRoles.roleValues;
      stream.primary = parsedRoles.main;
    }

    for (const accessibility of TXml.findChildren(node, 'Accessibility')) {
      const scheme = accessibility.attributes['schemeIdUri'];
      if (scheme == 'urn:tva:metadata:cs:AudioPurposeCS:2007') {
        const purpose = this.getAudioAccessibilityPurpose_(
            accessibility.attributes['value']);
        if (purpose) {
          stream.accessibilityPurpose = purpose;
        }
      }
    }
  }

  /**
   * Parses an AdaptationSet XML element.
   *
   * @param {shaka.dash.DashParser.Context} context
   * @param {number} position
   * @param {!shaka.extern.xml.Node} elem The AdaptationSet element.
   * @return {?shaka.dash.DashParser.AdaptationInfo_}
   * @private
   */
  parseAdaptationSet_(context, position, elem) {
    const TXml = shaka.util.TXml;
    const ManifestParserUtils = shaka.util.ManifestParserUtils;
    const ContentType = ManifestParserUtils.ContentType;

    context.adaptationSet = this.createFrame_(elem, context.period, null);
    context.adaptationSet.position = position;

    const parsedRoles = this.parseRoles_(elem);
    const main = parsedRoles.main;
    const roleValues = parsedRoles.roleValues;

    // Default kind for text streams is 'subtitle' if unspecified in the
    // manifest.
    let kind = parsedRoles.kind;
    const isText = context.adaptationSet.contentType == ContentType.TEXT;
    if (isText && kind === undefined) {
      kind = ManifestParserUtils.TextStreamKind.SUBTITLE;
    }

    // Parallel for HLS VIDEO-RANGE as defined in DASH-IF IOP v4.3 6.2.5.1.
    let videoRange;

    let colorGamut;

    // Ref. https://dashif.org/docs/DASH-IF-IOP-v4.3.pdf
    // If signaled, a Supplemental or Essential Property descriptor
    // shall be used, with the schemeIdUri set to
    // urn:mpeg:mpegB:cicp:<Parameter> as defined in
    // ISO/IEC 23001-8 [49] and <Parameter> one of the
    // following: ColourPrimaries, TransferCharacteristics,
    // or MatrixCoefficients.
    const scheme = 'urn:mpeg:mpegB:cicp';
    const transferCharacteristicsScheme = `${scheme}:TransferCharacteristics`;
    const colourPrimariesScheme = `${scheme}:ColourPrimaries`;

    const getVideoRangeFromTransferCharacteristicCICP = (cicp) => {
      switch (cicp) {
        case 1:
        case 6:
        case 13:
        case 14:
        case 15:
          return 'SDR';
        case 16:
          return 'PQ';
        case 18:
          return 'HLG';
      }
      return undefined;
    };

    const getColorGamutFromColourPrimariesCICP = (cicp) => {
      switch (cicp) {
        case 1:
        case 5:
        case 6:
        case 7:
          return 'srgb';
        case 9:
          return 'rec2020';
        case 11:
        case 12:
          return 'p3';
      }
      return undefined;
    };

    const parseFont = (element) => {
      const fontFamily = element.attributes['dvb:fontFamily'];
      const fontUrl = element.attributes['dvb:url'];
      if (fontFamily && fontUrl) {
        const uris = shaka.util.URL.resolveUris(
            context.adaptationSet.getBaseUris(), [fontUrl],
            context.urlParams());
        this.playerInterface_.addFont(fontFamily, uris[0]);
      }
    };

    const essentialProperties =
        shaka.dash.MpdUtils.parseEssentialProperties(elem);
    const supplementalProperties =
        shaka.dash.MpdUtils.parseSupplementalProperties(elem);
    // ID of real AdaptationSet if this is a trick mode set:
    let trickModeFor = null;
    let isFastSwitching = false;
    let adaptationSetUrlParams = null;
    let unrecognizedEssentialProperty = false;

    /** @type {!Array<!shaka.dash.DashParser.PreselectionDescriptor_>} */
    const preselectionDescriptors = [];

    // Parses a preselection descriptor (ISO/IEC 23009-1 clause 5.3.11.2).
    // Its @value, when present, is "<tag>,<id list>": the Preselection Tag,
    // a comma, and a white-space-separated list of AdaptationSet or
    // ContentComponent ids (the first one being the Main AdaptationSet).
    // Without a value, the descriptor only marks the AdaptationSet as being
    // part of some Preselection defined elsewhere.
    /**
     * @param {?string} value
     * @param {boolean} essential
     */
    const parsePreselectionDescriptor = (value, essential) => {
      let tag = null;
      let componentIds = [];
      if (value) {
        // The id list is made of digits and white space only, so the last
        // comma is the tag/id-list separator even if the tag contains commas.
        const separator = value.lastIndexOf(',');
        if (separator >= 0) {
          tag = value.substring(0, separator).trim();
          componentIds = value.substring(separator + 1).trim().split(/\s+/)
              .filter((id) => id.length > 0);
        }
      }
      preselectionDescriptors.push({tag, componentIds, essential});
    };

    for (const prop of essentialProperties) {
      const schemeId = prop.schemeIdUri;
      if (!shaka.dash.DashParser.SUPPORTED_ESSENTIAL_PROPERTIES_.has(
          schemeId)) {
        unrecognizedEssentialProperty = true;
        continue;
      }
      if (schemeId == 'http://dashif.org/guidelines/trickmode') {
        trickModeFor = prop.value;
      } else if (schemeId == transferCharacteristicsScheme) {
        videoRange = getVideoRangeFromTransferCharacteristicCICP(
            parseInt(prop.value, 10),
        );
      } else if (schemeId == colourPrimariesScheme) {
        colorGamut = getColorGamutFromColourPrimariesCICP(
            parseInt(prop.value, 10),
        );
      } else if (schemeId == 'urn:mpeg:dash:ssr:2023') {
        // Fast switching (SSR) is essential: if the client has it disabled, the
        // containing AdaptationSet cannot be used.
        if (this.config_.dash.enableFastSwitching) {
          isFastSwitching = true;
        } else {
          unrecognizedEssentialProperty = true;
        }
      } else if (schemeId == 'urn:dvb:dash:fontdownload:2014') {
        parseFont(prop.element);
      } else if (schemeId == 'urn:mpeg:dash:preselection:2016') {
        // An essential preselection descriptor means this AdaptationSet is
        // only consumable as part of a Preselection (clause 5.3.11.2).
        parsePreselectionDescriptor(prop.value, /* essential= */ true);
      } else if (shaka.dash.DashParser.URL_PARAM_DESCRIPTOR_SCHEMES_.has(
          schemeId)) {
        adaptationSetUrlParams = this.getURLParametersFunction_(prop.element);
        if (!adaptationSetUrlParams) {
          unrecognizedEssentialProperty = true;
        }
      }
      // Other recognized schemes (MatrixCoefficients, pattern:2024,
      // urlparam:2025) are intentionally ignored at AdaptationSet level.
    }

    // According to DASH spec (2014) section 5.8.4.8, "the successful processing
    // of the descriptor is essential to properly use the information in the
    // parent element".  According to DASH IOP v3.3, section 3.3.4, "if the
    // scheme or the value" for EssentialProperty is not recognized, "the DASH
    // client shall ignore the parent element."
    if (unrecognizedEssentialProperty) {
      // Stop parsing this AdaptationSet and let the caller filter out the
      // nulls.
      return null;
    }

    let lastSegmentNumber = null;

    for (const prop of supplementalProperties) {
      const schemeId = prop.schemeIdUri;
      if (schemeId == 'http://dashif.org/guidelines/last-segment-number') {
        lastSegmentNumber = parseInt(prop.value, 10) - 1;
      } else if (schemeId == transferCharacteristicsScheme) {
        videoRange = getVideoRangeFromTransferCharacteristicCICP(
            parseInt(prop.value, 10),
        );
      } else if (schemeId == colourPrimariesScheme) {
        colorGamut = getColorGamutFromColourPrimariesCICP(
            parseInt(prop.value, 10),
        );
      } else if (schemeId == 'urn:dvb:dash:fontdownload:2014') {
        parseFont(prop.element);
      } else if (schemeId == 'urn:mpeg:dash:preselection:2016') {
        // A supplemental preselection descriptor: the AdaptationSet is part
        // of a Preselection but also consumable on its own.
        parsePreselectionDescriptor(prop.value, /* essential= */ false);
      } else if (shaka.dash.DashParser.URL_PARAM_DESCRIPTOR_SCHEMES_.has(
          schemeId)) {
        adaptationSetUrlParams = this.getURLParametersFunction_(prop.element);
      }
    }
    // Parse AdaptationSet-level RequestParam elements (urlparam:2025 scheme)
    const asUrlParams = this.findRequestParamFn_(elem, 'segment');
    if (asUrlParams) {
      adaptationSetUrlParams = asUrlParams;
    }

    if (adaptationSetUrlParams) {
      context.urlParams = adaptationSetUrlParams;
    }

    const accessibilities = TXml.findChildren(elem, 'Accessibility');
    const closedCaptions = new Map();
    /** @type {?shaka.media.ManifestParser.AccessibilityPurpose} */
    let accessibilityPurpose;
    for (const prop of accessibilities) {
      const schemeId = prop.attributes['schemeIdUri'];
      const value = prop.attributes['value'];
      if (schemeId == 'urn:scte:dash:cc:cea-608:2015' &&
          !this.config_.disableText) {
        ManifestParserUtils.parseCEA608Captions(value, closedCaptions);
      } else if (schemeId == 'urn:scte:dash:cc:cea-708:2015' &&
          !this.config_.disableText) {
        ManifestParserUtils.parseCEA708Captions(value, closedCaptions);
      } else if (schemeId == 'urn:mpeg:dash:role:2011') {
        // See DASH IOP 3.9.2 Table 4.
        if (value != null) {
          roleValues.push(value);
          if (value == 'captions') {
            kind = ManifestParserUtils.TextStreamKind.CLOSED_CAPTION;
          }
        }
      } else if (schemeId == 'urn:tva:metadata:cs:AudioPurposeCS:2007') {
        const purpose =
            this.getAudioAccessibilityPurpose_(value);
        if (purpose) {
          accessibilityPurpose = purpose;
        }
      }
    }

    const contentProtectionElements =
        TXml.findChildren(elem, 'ContentProtection');
    const contentProtection = this.contentProtection_.parseFromAdaptationSet(
        contentProtectionElements,
        this.config_.ignoreDrmInfo,
        this.config_.dash.keySystemsByURI);

    // We use contentProtectionElements instead of drmInfos as the latter is
    // not populated yet, and we need the encrypted flag for the upcoming
    // parseRepresentation that will set the encrypted flag to the init seg.
    context.adaptationSet.encrypted = contentProtectionElements.length > 0;

    const language = shaka.util.LanguageUtils.normalize(
        context.adaptationSet.language || 'und');

    const label = context.adaptationSet.label;

    /** @type {!Map<string, shaka.extern.Stream>} */
    const dependencyStreamMap = new Map();

    // Parse Representations into Streams.
    const representations = TXml.findChildren(elem, 'Representation');
    if (!this.config_.ignoreSupplementalCodecs) {
      const supplementalRepresentations = [];
      for (const rep of representations) {
        const supplementalCodecs = TXml.getAttributeNS(
            rep, shaka.dash.DashParser.SCTE214_, 'supplementalCodecs');
        if (supplementalCodecs) {
          // Duplicate representations with their supplementalCodecs
          const obj = shaka.util.ObjectUtils.cloneObject(rep);
          obj.attributes['codecs'] = supplementalCodecs.split(' ').join(',');
          if (obj.attributes['id']) {
            obj.attributes['supplementalId'] =
                obj.attributes['id'] + '_supplementalCodecs';
          }
          supplementalRepresentations.push(obj);
        }
      }
      representations.push(...supplementalRepresentations);
    }
    const streams = representations.map((representation) => {
      const parsedRepresentation = this.parseRepresentation_(context,
          contentProtection, kind, language, label, main, roleValues,
          closedCaptions, representation, accessibilityPurpose,
          lastSegmentNumber);
      if (parsedRepresentation) {
        parsedRepresentation.hdr = parsedRepresentation.hdr || videoRange;
        parsedRepresentation.colorGamut =
            parsedRepresentation.colorGamut || colorGamut;
        parsedRepresentation.fastSwitching = isFastSwitching;
        const dependencyId = representation.attributes['dependencyId'];
        if (dependencyId) {
          parsedRepresentation.baseOriginalId = dependencyId;
          dependencyStreamMap.set(dependencyId, parsedRepresentation);
          return null;
        }
      }
      return parsedRepresentation;
    }).filter((s) => !!s);

    if (streams.length == 0 && dependencyStreamMap.size == 0) {
      const isImage = context.adaptationSet.contentType == ContentType.IMAGE;
      // Ignore empty AdaptationSets if ignoreEmptyAdaptationSet is true
      // or they are for text/image content.
      if (this.config_.dash.ignoreEmptyAdaptationSet || isText || isImage) {
        return null;
      }
      throw new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.DASH_EMPTY_ADAPTATION_SET);
    }

    // If AdaptationSet's type is unknown or is ambiguously "application",
    // guess based on the information in the first stream.  If the attributes
    // mimeType and codecs are split across levels, they will both be inherited
    // down to the stream level by this point, so the stream will have all the
    // necessary information.
    if (!context.adaptationSet.contentType ||
        context.adaptationSet.contentType == ContentType.APPLICATION) {
      const mimeType = streams[0].mimeType;
      const codecs = streams[0].codecs;
      context.adaptationSet.contentType =
          shaka.dash.DashParser.guessContentType_(mimeType, codecs);

      for (const stream of streams) {
        stream.type = context.adaptationSet.contentType;
      }
    }

    const adaptationId = context.adaptationSet.id ||
        ('__fake__' + this.globalId_++);

    for (const stream of streams) {
      if (stream.type == ContentType.TEXT && parsedRoles.kind) {
        stream[shaka.util.StreamUtils.EXPLICIT_TEXT_ROLE] = parsedRoles.kind;
      }
      // Some DRM license providers require that we have a default
      // key ID from the manifest in the wrapped license request.
      // Thus, it should be put in drmInfo to be accessible to request filters.
      for (const drmInfo of contentProtection.drmInfos) {
        drmInfo.keyIds = drmInfo.keyIds && stream.keyIds ?
            new Set([...drmInfo.keyIds, ...stream.keyIds]) :
            drmInfo.keyIds || stream.keyIds;
      }
      if (this.config_.enableAudioGroups) {
        stream.groupId = adaptationId;
      }
    }

    const repIds = representations
        .map((node) => {
          return node.attributes['supplementalId'] || node.attributes['id'];
        }).filter(shaka.util.Functional.isNotNull);

    return {
      id: adaptationId,
      contentType: context.adaptationSet.contentType,
      language: language,
      main: main,
      streams: streams,
      drmInfos: contentProtection.drmInfos,
      trickModeFor: trickModeFor,
      representationIds: repIds,
      dependencyStreamMap,
      preselectionDescriptors,
    };
  }

  /**
   * Returns the URL query-parameters function for a urlparam:2014 or
   * urlparam:2016 EssentialProperty/SupplementalProperty descriptor, reading
   * its UrlQueryInfo (2014) or ExtUrlQueryInfo (2016) child element.
   *
   * @param {!shaka.extern.xml.Node} elem
   * @return {?function():string}
   * @private
   */
  getURLParametersFunction_(elem) {
    const TXml = shaka.util.TXml;
    const DashParser = shaka.dash.DashParser;
    const info =
        TXml.findChildNS(elem, DashParser.UP_NAMESPACE_2014_, 'UrlQueryInfo') ||
        TXml.findChildNS(
            elem, DashParser.UP_NAMESPACE_2016_, 'ExtUrlQueryInfo');
    if (!info) {
      return null;
    }
    return this.buildUrlQueryFn_(info);
  }

  /**
   * Returns the URL params function for the last matching RequestParam child
   * element whose includeInRequests attribute contains includeInType or '*'.
   *
   * @param {!shaka.extern.xml.Node} node
   * @param {string} includeInType
   * @return {(?shaka.extern.UrlParamsFunction|undefined)}
   * @private
   */
  findRequestParamFn_(node, includeInType) {
    const TXml = shaka.util.TXml;
    let result;
    for (const param of TXml.findChildren(node, 'RequestParam')) {
      const includeIn = (param.attributes['includeInRequests'] || 'segment')
          .split(/\s+/);
      if (includeIn.includes(includeInType) || includeIn.includes('*')) {
        const fn = this.buildUrlQueryFn_(param);
        if (fn) {
          result = fn;
        }
      }
    }
    return result;
  }

  /**
   * Builds a URL query-parameters function from an element carrying the
   * UrlQueryInfo / ExtendedUrlInfo attributes (@useMPDUrlQuery, @queryString
   * and @queryTemplate).  This is the shared engine for the urlparam:2014,
   * urlparam:2016 and urlparam:2025 schemes (ISO/IEC 23009-1 Annex I); the
   * element is either a UrlQueryInfo/ExtUrlQueryInfo child (2014/2016) or a
   * RequestParam element (2025).
   *
   * @param {!shaka.extern.xml.Node} elem
   * @return {?shaka.extern.UrlParamsFunction}
   * @private
   */
  buildUrlQueryFn_(elem) {
    const TXml = shaka.util.TXml;
    const StringUtils = shaka.util.StringUtils;
    const useMPDUrlQuery = TXml.parseAttr(
        elem, 'useMPDUrlQuery', TXml.parseBoolean, /* defaultValue= */ false);
    // Decode XML entities (&amp; → &) since TXml does not decode them in
    // attribute values, but attribute values in real MPDs use &amp; for &.
    const queryString = StringUtils.htmlUnescape(
        elem.attributes['queryString'] || '');
    const queryTemplate = StringUtils.htmlUnescape(
        elem.attributes['queryTemplate'] || '');
    // A template is required. Without a source of parameters (the MPD URL
    // query or an explicit @queryString), only the template's own content
    // (e.g. "d=$urn:mpeg:dash:state:execution-delta#42$") is inserted.
    if (!queryTemplate) {
      return null;
    }
    if (!useMPDUrlQuery && !queryString &&
        !queryTemplate.replace(/\$querypart\$|\$query:.*?\$|&/g, '')) {
      return null;
    }
    return (/** shaka.extern.UrlParamsStateResolver= */ stateResolver) => {
      // initialQueryString (Annex I.2.3.2): the MPD URL query (when
      // @useMPDUrlQuery is set) concatenated with @queryString.
      const initialParts = [];
      if (useMPDUrlQuery && this.lastManifestQueryParams_) {
        initialParts.push(this.lastManifestQueryParams_);
      }
      if (queryString) {
        // Identifiers in @queryString ("a=$urn:XYZ$") are computed by the
        // client too (Annex I.2.3.3).
        initialParts.push(this.replaceIdentifiers_(queryString, stateResolver));
      }
      const initialQueryString = initialParts.join('&');
      if (queryTemplate == '$querypart$') {
        return initialQueryString;
      }
      let queryData;
      const parameters = queryTemplate.split('&').map((param) => {
        if (param == '$querypart$') {
          return initialQueryString;
        }
        const queryParamMatch = /\$query:(.*?)\$/.exec(param);
        if (queryParamMatch) {
          const paramName = queryParamMatch[1];
          if (!queryData) {
            queryData = new URLSearchParams(initialQueryString);
          }
          const value = queryData.get(paramName);
          if (value) {
            return `${paramName}=${value}`;
          }
          return '';
        }
        return this.replaceIdentifiers_(param, stateResolver);
      });
      return parameters.filter(Boolean).join('&');
    };
  }

  /**
   * Replaces the $<ParamIdentifier>$ identifiers of a query string or
   * template part (ISO/IEC 23009-1 Annex I.2.2.2): "$$" becomes "$", a
   * player state parameter (Annex I.4) becomes the value given by the state
   * resolver, or the value the spec defines for an unknown state, and any
   * other identifier becomes an empty string.
   *
   * @param {string} str
   * @param {shaka.extern.UrlParamsStateResolver=} stateResolver
   * @return {string}
   * @private
   */
  replaceIdentifiers_(str, stateResolver) {
    const DashParser = shaka.dash.DashParser;
    return str.replace(/\$\$|\$([^$]+)\$/g, (match, identifier) => {
      if (match == '$$') {
        return '$';
      }
      if (identifier.startsWith(DashParser.STATE_PREFIX_)) {
        // "execution-delta#42" → name "execution-delta", key "42"
        const suffix = identifier.substring(DashParser.STATE_PREFIX_.length);
        const hash = suffix.indexOf('#');
        const name = hash == -1 ? suffix : suffix.substring(0, hash);
        const key = hash == -1 ? '' : suffix.substring(hash + 1);
        const value = stateResolver ? stateResolver(name, key) : null;
        if (value != null) {
          return value;
        }
        return DashParser.UNKNOWN_STATE_VALUES_.get(name) || '';
      }
      return '';
    });
  }

  /**
   * Parses a Representation XML element.
   *
   * @param {shaka.dash.DashParser.Context} context
   * @param {shaka.dash.ContentProtection.Context} contentProtection
   * @param {(string|undefined)} kind
   * @param {string} language
   * @param {?string} label
   * @param {boolean} isPrimary
   * @param {!Array<string>} roles
   * @param {Map<string, string>} closedCaptions
   * @param {!shaka.extern.xml.Node} node
   * @param {?shaka.media.ManifestParser.AccessibilityPurpose
   *        } accessibilityPurpose
   * @param {?number} lastSegmentNumber
   *
   * @return {?shaka.extern.Stream} The Stream, or null when there is a
   *   non-critical parsing error.
   * @private
   */
  parseRepresentation_(context, contentProtection, kind, language, label,
      isPrimary, roles, closedCaptions, node, accessibilityPurpose,
      lastSegmentNumber) {
    const TXml = shaka.util.TXml;
    const ContentType = shaka.util.ManifestParserUtils.ContentType;

    const periodId = context.period.id;

    context.representation =
        this.createFrame_(node, context.adaptationSet, null);

    const representationId = context.representation.id;

    this.minTotalAvailabilityTimeOffset_ =
        Math.min(this.minTotalAvailabilityTimeOffset_,
            context.representation.availabilityTimeOffset);

    this.isLowLatency_ = this.minTotalAvailabilityTimeOffset_ > 0;

    if (!this.verifyRepresentation_(context.representation)) {
      shaka.log.warning('Skipping Representation', context.representation);
      return null;
    }
    const periodStart = context.periodInfo.start;

    // NOTE: bandwidth is a mandatory attribute according to the spec, and zero
    // does not make sense in the DASH spec's bandwidth formulas.
    // In some content, however, the attribute is missing or zero.
    // To avoid NaN at the variant level on broken content, fall back to zero.
    // https://github.com/shaka-project/shaka-player/issues/938#issuecomment-317278180
    context.bandwidth =
        TXml.parseAttr(node, 'bandwidth', TXml.parsePositiveInt) || 0;

    context.roles = roles;

    const essentialProperties =
        shaka.dash.MpdUtils.parseEssentialProperties(node);
    const supplementalProperties =
        shaka.dash.MpdUtils.parseSupplementalProperties(node);
    const contentProtectionElements =
        TXml.findChildren(node, 'ContentProtection');

    const isUrlParamDescriptor = (d) =>
      shaka.dash.DashParser.URL_PARAM_DESCRIPTOR_SCHEMES_.has(d.schemeIdUri);
    let representationUrlParams = null;
    const urlParamsDescriptor =
        essentialProperties.find(isUrlParamDescriptor) ||
        supplementalProperties.find(isUrlParamDescriptor);
    if (urlParamsDescriptor) {
      representationUrlParams =
          this.getURLParametersFunction_(urlParamsDescriptor.element);
    }

    // Also check RequestParam elements directly (urlparam:2025 scheme)
    const repUrlParams = this.findRequestParamFn_(node, 'segment');
    if (repUrlParams) {
      representationUrlParams = repUrlParams;
    }

    if (representationUrlParams) {
      context.urlParams = representationUrlParams;
    }

    /** @type {?shaka.dash.DashParser.StreamInfo} */
    let streamInfo;

    const contentType = context.representation.contentType;
    const isText = contentType == ContentType.TEXT ||
                   contentType == ContentType.APPLICATION;
    const isImage = contentType == ContentType.IMAGE;

    if (contentProtectionElements.length) {
      context.adaptationSet.encrypted = true;
    }

    try {
      /** @type {shaka.extern.aesKey|undefined} */
      let aesKey = undefined;
      if (contentProtection.aes128Info) {
        const getBaseUris = context.representation.getBaseUris;
        const urlParams = context.urlParams;
        const uris = shaka.util.URL.resolveUris(
            getBaseUris(), [contentProtection.aes128Info.keyUri], urlParams());
        const requestType = shaka.net.NetworkingEngine.RequestType.KEY;
        const request = shaka.net.NetworkingEngine.makeRequest(
            uris, this.config_.retryParameters);

        aesKey = {
          bitsKey: 128,
          blockCipherMode: 'CBC',
          iv: contentProtection.aes128Info.iv,
          firstMediaSequenceNumber: 0,
        };

        // Don't download the key object until the segment is parsed, to
        // avoid a startup delay for long manifests with lots of keys.
        aesKey.fetchKey = async () => {
          const keyResponse =
              await this.makeNetworkRequest_(request, requestType);

          // keyResponse.status is undefined when URI is
          // "data:text/plain;base64,"
          if (!keyResponse.data || keyResponse.data.byteLength != 16) {
            throw new shaka.util.Error(
                shaka.util.Error.Severity.CRITICAL,
                shaka.util.Error.Category.MANIFEST,
                shaka.util.Error.Code.AES_128_INVALID_KEY_LENGTH);
          }

          const algorithm = {
            name: 'AES-CBC',
          };
          aesKey.cryptoKey = await window.crypto.subtle.importKey(
              'raw', keyResponse.data, algorithm, true, ['decrypt']);
          aesKey.fetchKey = undefined; // No longer needed.
        };
      }
      context.representation.aesKey = aesKey;

      const requestSegment = (uris, startByte, endByte, isInit) => {
        return this.requestSegment_(uris, startByte, endByte, isInit);
      };
      if (context.representation.segmentBase) {
        streamInfo = shaka.dash.SegmentBase.createStreamInfo(
            context, requestSegment, aesKey);
      } else if (context.representation.segmentList) {
        streamInfo = shaka.dash.SegmentList.createStreamInfo(
            context, this.streamMap_, aesKey);
      } else if (context.representation.segmentTemplate) {
        const hasManifest = !!this.manifest_;

        streamInfo = shaka.dash.SegmentTemplate.createStreamInfo(
            context, requestSegment, this.streamMap_, hasManifest,
            this.config_.dash.initialSegmentLimit, this.periodDurations_,
            aesKey, lastSegmentNumber, /* isPatchUpdate= */ false,
            this.continuityCache_);
      } else {
        goog.asserts.assert(isText,
            'Must have Segment* with non-text streams.');

        const duration = context.periodInfo.duration || 0;
        const getBaseUris = context.representation.getBaseUris;
        const mimeType = context.representation.mimeType;
        const codecs = context.representation.codecs;
        streamInfo = {
          endTime: -1,
          timeline: -1,
          generateSegmentIndex: () => {
            const segmentIndex = shaka.media.SegmentIndex.forSingleSegment(
                periodStart, duration, getBaseUris());
            segmentIndex.forEachTopLevelReference((ref) => {
              ref.mimeType = mimeType;
              ref.codecs = codecs;
            });
            return Promise.resolve(segmentIndex);
          },
          timescale: 1,
          initSegmentReference: null,
        };
      }
    } catch (error) {
      if ((isText || isImage) &&
          error.code == shaka.util.Error.Code.DASH_NO_SEGMENT_INFO) {
        // We will ignore any DASH_NO_SEGMENT_INFO errors for text/image
        // streams.
        return null;
      }

      // For anything else, re-throw.
      throw error;
    }

    const keyId = this.contentProtection_.parseFromRepresentation(
        contentProtectionElements, contentProtection,
        this.config_.ignoreDrmInfo,
        this.config_.dash.keySystemsByURI);
    const keyIds = new Set(keyId ? [keyId] : []);

    // Detect the presence of E-AC3 JOC audio content, using DD+JOC signaling.
    // See: ETSI TS 103 420 V1.2.1 (2018-10)
    const hasJoc = shaka.dash.MpdUtils.hasDescriptor(supplementalProperties,
        'tag:dolby.com,2018:dash:EC3_ExtensionType:2018', 'JOC');

    // Dolby AC-4 Online Delivery Kit 1.5 - AC4_DASH spec
    // https://ott.dolby.com/OnDelKits/AC-4/Dolby_AC-4_Online_Delivery_Kit_1.5/Documentation/Specs/AC4_DASH/help_files/topics/MPEG_dynmc_adpt_strmg_c_mpd_for_ims.html
    const hasAc4Ims = shaka.dash.MpdUtils.hasDescriptor(supplementalProperties,
        'tag:dolby.com,2016:dash:virtualized_content:2016', '1');

    const spatialAudio = hasJoc || hasAc4Ims;

    let forced = false;
    if (isText) {
      // See: https://github.com/shaka-project/shaka-player/issues/2122 and
      // https://github.com/Dash-Industry-Forum/DASH-IF-IOP/issues/165
      forced = roles.includes('forced_subtitle') ||
          roles.includes('forced-subtitle');
    }

    // If there are no roles, and we have defaulted to the subtitle "kind" for
    // this track, add the implied subtitle role.
    if (!roles.length &&
        kind === shaka.util.ManifestParserUtils.TextStreamKind.SUBTITLE) {
      roles.push(shaka.util.ManifestParserUtils.TextStreamKind.SUBTITLE);
    }

    let tilesLayout;
    if (isImage) {
      const expectedUris = [
        'http://dashif.org/thumbnail_tile',
        'http://dashif.org/guidelines/thumbnail_tile',
      ];
      const thumbnailTileDescriptor = essentialProperties.find(
          (d) => expectedUris.includes(d.schemeIdUri));
      if (thumbnailTileDescriptor) {
        tilesLayout = thumbnailTileDescriptor.value;
      }
      // Filter image adaptation sets that has no tilesLayout.
      if (!tilesLayout) {
        return null;
      }
    }

    let hdr;
    const profiles = context.profiles;
    const codecs = context.representation.codecs;

    const hevcHDR = 'http://dashif.org/guidelines/dash-if-uhd#hevc-hdr-pq10';
    if (profiles.includes(hevcHDR) && (codecs.includes('hvc1.2.4.L153.B0') ||
        codecs.includes('hev1.2.4.L153.B0'))) {
      hdr = 'PQ';
    }

    let contextId = representationId ? periodId + ',' + representationId : '';

    if (contextId && context.name) {
      contextId += context.name;
    }

    if (this.patchLocationNodes_.length && contextId) {
      this.contextCache_.set(contextId, this.cloneContext_(context));
    }

    if (context.representation.producerReferenceTime) {
      this.parseProducerReferenceTime_(
          context.representation.producerReferenceTime,
          streamInfo,
          context.presentationTimeline);
    }

    if (streamInfo.endTime != -1 &&
      periodId != null &&
      representationId != null) {
      const cache = this.continuityCache_.get(periodId);
      if (cache) {
        cache.endTime = streamInfo.endTime;
        if (!cache.reps.includes(representationId)) {
          cache.reps.push(representationId);
        }
        this.continuityCache_.set(periodId, cache);
      } else {
        const cache = {
          endTime: streamInfo.endTime,
          timeline: streamInfo.timeline,
          reps: [representationId],
        };
        this.continuityCache_.set(periodId, cache);
      }
    }

    /** @type {shaka.extern.Stream} */
    let stream;

    if (contextId && this.streamMap_.has(contextId)) {
      stream = this.streamMap_.get(contextId);
    } else {
      stream = {
        id: this.globalId_++,
        originalId: representationId,
        groupId: null,
        createSegmentIndex: () => Promise.resolve(),
        closeSegmentIndex: () => {
          if (stream.segmentIndex) {
            stream.segmentIndex.release();
            stream.segmentIndex = null;
          }
        },
        segmentIndex: null,
        mimeType: context.representation.mimeType,
        codecs,
        supplementalCodecs: context.representation.supplementalCodecs,
        frameRate: context.representation.frameRate,
        pixelAspectRatio: context.representation.pixelAspectRatio,
        bandwidth: context.bandwidth,
        width: context.representation.width,
        height: context.representation.height,
        kind,
        encrypted: contentProtection.drmInfos.length > 0,
        drmInfos: contentProtection.drmInfos,
        keyIds,
        language,
        originalLanguage: context.adaptationSet.language,
        label,
        type: context.adaptationSet.contentType,
        primary: isPrimary,
        trickModeVideo: null,
        dependencyStream: null,
        emsgSchemeIdUris:
            context.representation.emsgSchemeIdUris,
        roles,
        forced,
        channelsCount: context.representation.numChannels,
        audioSamplingRate: context.representation.audioSamplingRate,
        spatialAudio,
        closedCaptions,
        hdr,
        colorGamut: undefined,
        videoLayout: undefined,
        tilesLayout,
        accessibilityPurpose,
        external: false,
        fastSwitching: false,
        fullMimeTypes: new Set([shaka.util.MimeUtils.getFullType(
            context.representation.mimeType, context.representation.codecs)]),
        isAudioMuxedInVideo: false,
        baseOriginalId: null,
        isIframe: false,
        preselection: null,
      };
    }

    stream.createSegmentIndex = async () => {
      if (!stream.segmentIndex) {
        stream.segmentIndex = await streamInfo.generateSegmentIndex();
      }
    };

    if (contextId && context.dynamic && !this.streamMap_.has(contextId)) {
      this.streamMap_.set(contextId, stream);
      this.indexStreamMap_.getOrInsertComputed(periodId || '', () => [])
          .push(contextId);
    }

    // Some packagers signal the encryption of a Representation without
    // declaring a @cenc:default_KID for it.  Without a key ID we cannot map
    // the EME key statuses onto this stream, so restrictions reported by the
    // CDM (such as HDCP output protection) would be silently ignored.  In that
    // case, read the default KID from the 'tenc' box of the init segment, the
    // same way the HLS parser does.
    const initSegmentReference = streamInfo.initSegmentReference;
    if (initSegmentReference && this.needsKeyIdFromInitSegment_(stream)) {
      this.streamsWithUnknownKeyId_.push({stream, initSegmentReference});
    }

    return stream;
  }

  /**
   * Returns true if we should look for the key ID of this stream in its init
   * segment.
   *
   * @param {shaka.extern.Stream} stream
   * @return {boolean}
   * @private
   */
  needsKeyIdFromInitSegment_(stream) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    if (!stream.encrypted || stream.keyIds.size) {
      return false;
    }
    // Only audio and video streams are decrypted by the CDM, and the 'tenc'
    // box only exists in ISO BMFF content.
    if (stream.type != ContentType.AUDIO && stream.type != ContentType.VIDEO) {
      return false;
    }
    return stream.mimeType.includes('mp4');
  }

  /**
   * Reads the default KID from the init segment of every encrypted stream
   * whose key ID was not declared in the manifest, and assigns it to the
   * stream and to its DrmInfos.
   *
   * @return {!Promise}
   * @private
   */
  async fillMissingKeyIds_() {
    const streams = this.streamsWithUnknownKeyId_;
    this.streamsWithUnknownKeyId_ = [];
    if (!streams.length) {
      return;
    }
    await Promise.all(streams.map(async (info) => {
      const keyId = await this.getKeyIdFromInitSegment_(
          info.initSegmentReference);
      if (!keyId) {
        return;
      }
      this.addKeyIdToStream_(info.stream, keyId);

      // On a manifest update, the variants have already been built from copies
      // of this stream, so those copies need the key ID, too.  PeriodCombiner
      // keeps the ID of the stream it copied.
      if (this.manifest_) {
        for (const variant of this.manifest_.variants) {
          const streams = shaka.util.StreamUtils.getVariantStreams(variant);
          for (const stream of streams) {
            if (stream.id == info.stream.id) {
              this.addKeyIdToStream_(stream, keyId);
            }
          }
        }
      }
    }));
  }

  /**
   * @param {shaka.extern.Stream} stream
   * @param {string} keyId
   * @private
   */
  addKeyIdToStream_(stream, keyId) {
    stream.keyIds.add(keyId);
    for (const drmInfo of stream.drmInfos) {
      drmInfo.keyIds.add(keyId);
    }
  }

  /**
   * Reads the default KID of an init segment, caching the result.
   *
   * A successful read is cached permanently, even when the init segment turns
   * out to carry no usable key ID.  A failed read is not cached, so that the
   * next manifest update can try again.
   *
   * @param {!shaka.media.InitSegmentReference} initSegmentReference
   * @return {!Promise<?string>}
   * @private
   */
  getKeyIdFromInitSegment_(initSegmentReference) {
    const cacheKey = initSegmentReference.getUris().join('') + '-' +
        initSegmentReference.getStartByte() + '-' +
        initSegmentReference.getEndByte();

    const cached = this.initSegmentToKidMap_.get(cacheKey);
    if (cached) {
      return cached;
    }

    const keyIdPromise = this.readKeyIdFromInitSegment_(initSegmentReference)
        .catch((error) => {
          // Not knowing the key ID is not fatal; the content may still be
          // playable.  Forget the failure so that we can try again later.
          this.initSegmentToKidMap_.delete(cacheKey);
          shaka.log.warning(
              'Unable to read the key ID from the init segment', error);
          return null;
        });
    this.initSegmentToKidMap_.set(cacheKey, keyIdPromise);
    return keyIdPromise;
  }

  /**
   * @param {!shaka.media.InitSegmentReference} initSegmentReference
   * @return {!Promise<?string>}
   * @private
   */
  async readKeyIdFromInitSegment_(initSegmentReference) {
    let data = await this.requestSegment_(
        initSegmentReference.getUris(),
        initSegmentReference.getStartByte(),
        initSegmentReference.getEndByte(), /* isInit= */ true);
    if (initSegmentReference.aesKey) {
      data = await shaka.media.SegmentUtils.aesDecrypt(
          data, initSegmentReference.aesKey, /* position= */ 0);
    }
    const keyId = shaka.media.SegmentUtils.getDefaultKID(data);
    // An all-zero KID is a placeholder, not a real key ID.
    if (keyId == shaka.dash.DashParser.DUMMY_KEY_ID_) {
      return null;
    }
    return keyId;
  }

  /**
   * @param {!shaka.extern.xml.Node} prftNode
   * @param {!shaka.dash.DashParser.StreamInfo} streamInfo
   * @param {!shaka.media.PresentationTimeline} presentationTimeline
   * @private
   */
  parseProducerReferenceTime_(prftNode, streamInfo, presentationTimeline) {
    const TXml = shaka.util.TXml;

    if (this.parsedPrftNodes_.has(prftNode)) {
      return;
    }

    this.parsedPrftNodes_.add(prftNode);
    const presentationTime = TXml.parseAttr(
        prftNode, 'presentationTime', TXml.parseNonNegativeInt) || 0;
    const utcTiming = TXml.findChild(prftNode, 'UTCTiming');
    let wallClockTime;
    const parseAsNtp = !utcTiming || !utcTiming.attributes['schemeIdUri'] ||
        shaka.dash.DashParser.isNtpScheme_(utcTiming.attributes['schemeIdUri']);
    if (parseAsNtp) {
      const ntpTimestamp = TXml.parseAttr(
          prftNode, 'wallClockTime', TXml.parseNonNegativeInt) || 0;
      wallClockTime = shaka.util.TimeUtils.convertNtp(ntpTimestamp);
    } else {
      wallClockTime = (TXml.parseAttr(
          prftNode, 'wallClockTime', TXml.parseDate) || 0) * 1000;
    }
    const programStartDate = new Date(wallClockTime -
      (presentationTime / streamInfo.timescale) * 1000);
    const programStartTime = programStartDate.getTime() / 1000;
    if (!isNaN(programStartTime)) {
      if (!presentationTimeline.isStartTimeLocked()) {
        presentationTimeline.setInitialProgramDateTime(programStartTime);
      }
      /** @type {shaka.extern.ProducerReferenceTime} */
      const prftInfo = {
        wallClockTime,
        programStartDate,
      };
      const eventName = shaka.util.FakeEvent.EventName.Prft;
      const data = (new Map()).set('detail', prftInfo);
      const event = new shaka.util.FakeEvent(eventName, data);
      this.playerInterface_.onEvent(event);
    }
  }

  /**
   * Clone context and remove xml document references.
   *
   * @param {!shaka.dash.DashParser.Context} context
   * @return {!shaka.dash.DashParser.Context}
   * @private
   */
  cloneContext_(context) {
    /**
     * @param {?shaka.dash.DashParser.InheritanceFrame} frame
     * @return {?shaka.dash.DashParser.InheritanceFrame}
     */
    const cloneFrame = (frame) => {
      if (!frame) {
        return null;
      }
      const clone = shaka.util.ObjectUtils.shallowCloneObject(frame);
      clone.segmentBase = null;
      clone.segmentList = null;
      clone.segmentTemplate = shaka.util.TXml.cloneNode(clone.segmentTemplate);
      clone.producerReferenceTime = null;
      return clone;
    };
    const contextClone = shaka.util.ObjectUtils.shallowCloneObject(context);
    contextClone.period = cloneFrame(contextClone.period);
    contextClone.adaptationSet = cloneFrame(contextClone.adaptationSet);
    contextClone.representation = cloneFrame(contextClone.representation);

    if (contextClone.periodInfo) {
      contextClone.periodInfo =
        shaka.util.ObjectUtils.shallowCloneObject(contextClone.periodInfo);
      contextClone.periodInfo.node = null;
    }

    return contextClone;
  }

  /**
   * Called when the update timer ticks.
   *
   * @return {!Promise}
   * @private
   */
  async onUpdate_() {
    goog.asserts.assert(this.updatePeriod_ >= 0,
        'There should be an update period');

    shaka.log.info('Updating manifest...');

    // Default the update delay to 0 seconds so that if there is an error we can
    // try again right away.
    let updateDelay = 0;

    try {
      updateDelay = await this.requestManifest_();
    } catch (error) {
      goog.asserts.assert(error instanceof shaka.util.Error,
          'Should only receive a Shaka error');

      // Try updating again, but ensure we haven't been destroyed.
      if (this.playerInterface_) {
        if (this.config_.raiseFatalErrorOnManifestUpdateRequestFailure) {
          this.playerInterface_.onError(error);
          return;
        }
        // We will retry updating, so override the severity of the error.
        error.severity = shaka.util.Error.Severity.RECOVERABLE;
        this.playerInterface_.onError(error);
      }
    }

    // Detect a call to stop()
    if (!this.playerInterface_) {
      return;
    }

    this.playerInterface_.onManifestUpdated();

    this.setUpdateTimer_(updateDelay);
  }

  /**
   * Update now the manifest
   *
   * @private
   */
  updateNow_() {
    this.updateTimer_.tickNow();
  }

  /**
   * Sets the update timer.  Does nothing if the manifest does not specify an
   * update period.
   *
   * @param {number} offset An offset, in seconds, to apply to the manifest's
   *   update period.
   * @private
   */
  setUpdateTimer_(offset) {
    // NOTE: An updatePeriod_ of -1 means the attribute was missing.
    // An attribute which is present and set to 0 should still result in
    // periodic updates.  For more, see:
    // https://github.com/Dash-Industry-Forum/Guidelines-TimingModel/issues/48
    if (this.updatePeriod_ < 0) {
      return;
    }
    // A minimumUpdatePeriod of 0 means the MPD may change at any time, not
    // that it should be fetched continuously; use a 1 second floor, as
    // dash.js does.
    let updateTime = this.updatePeriod_ || 1;
    if (this.config_.updatePeriod >= 0) {
      updateTime = this.config_.updatePeriod;
    }

    const finalDelay = Math.max(
        updateTime - offset,
        this.averageUpdateDuration_.getEstimate());

    // We do not run the timer as repeating because part of update is async and
    // we need schedule the update after it finished.
    this.updateTimer_.tickAfter(/* seconds= */ finalDelay);
  }

  /**
   * Creates a new inheritance frame for the given element.
   *
   * @param {!shaka.extern.xml.Node} elem
   * @param {?shaka.dash.DashParser.InheritanceFrame} parent
   * @param {?function(): !Array<string>} getBaseUris
   * @return {shaka.dash.DashParser.InheritanceFrame}
   * @private
   */
  createFrame_(elem, parent, getBaseUris) {
    goog.asserts.assert(parent || getBaseUris,
        'Must provide either parent or getBaseUris');
    const SegmentUtils = shaka.media.SegmentUtils;
    const TXml = shaka.util.TXml;
    parent = parent || /** @type {shaka.dash.DashParser.InheritanceFrame} */ ({
      contentType: '',
      mimeType: '',
      codecs: '',
      supplementalCodecs: '',
      emsgSchemeIdUris: [],
      frameRate: undefined,
      pixelAspectRatio: undefined,
      numChannels: null,
      audioSamplingRate: null,
      availabilityTimeOffset: 0,
      segmentSequenceCadence: 1,
      encrypted: false,
    });
    getBaseUris = getBaseUris || parent.getBaseUris;

    const parseNumber = TXml.parseNonNegativeInt;
    const evalDivision = TXml.evalDivision;

    const id = elem.attributes['id'];
    const supplementalId = elem.attributes['supplementalId'];
    const uriObjs = TXml.findChildren(elem, 'BaseURL');
    let calculatedBaseUris;
    let someLocationValid = false;
    if (this.contentSteeringManager_) {
      for (const uriObj of uriObjs) {
        const serviceLocation = uriObj.attributes['serviceLocation'];
        const uri = TXml.getContents(uriObj);
        if (serviceLocation && uri) {
          this.contentSteeringManager_.addLocation(
              id, serviceLocation, uri);
          someLocationValid = true;
        }
      }
    }
    if (!someLocationValid || !this.contentSteeringManager_) {
      calculatedBaseUris = uriObjs.map(TXml.getContents);
    }

    // Here we are creating local variable to avoid direct references to `this`
    // in a callback function. By doing this we can ensure that garbage
    // collector can clean up `this` object when it is no longer needed.
    const contentSteeringManager = this.contentSteeringManager_;

    const getFrameUris = () => {
      if (!uriObjs.length) {
        return [];
      }
      if (contentSteeringManager && someLocationValid) {
        return contentSteeringManager.getLocations(id);
      }
      if (calculatedBaseUris) {
        return calculatedBaseUris;
      }
      return [];
    };

    let contentType = elem.attributes['contentType'] || parent.contentType;
    const mimeType = elem.attributes['mimeType'] || parent.mimeType;
    const allCodecs = [
      elem.attributes['codecs'] || parent.codecs,
    ];
    const codecs = SegmentUtils.codecsFiltering(allCodecs).join(',');
    const allSupplementalCodecs = [
      TXml.getAttributeNS(
          elem, shaka.dash.DashParser.SCTE214_, 'supplementalCodecs') ||
        parent.supplementalCodecs,
    ];
    const supplementalCodecs =
        SegmentUtils.codecsFiltering(allSupplementalCodecs).join(',');
    const frameRate =
        TXml.parseAttr(elem, 'frameRate', evalDivision) || parent.frameRate;
    const pixelAspectRatio =
        elem.attributes['sar'] || parent.pixelAspectRatio;
    const emsgSchemeIdUris = this.emsgSchemeIdUris_(
        TXml.findChildren(elem, 'InbandEventStream'),
        parent.emsgSchemeIdUris);
    const audioChannelConfigs =
        TXml.findChildren(elem, 'AudioChannelConfiguration');
    const numChannels =
        this.parseAudioChannels_(audioChannelConfigs) || parent.numChannels;
    const audioSamplingRate =
        TXml.parseAttr(elem, 'audioSamplingRate', parseNumber) ||
        parent.audioSamplingRate;

    if (!contentType) {
      contentType = shaka.dash.DashParser.guessContentType_(mimeType, codecs);
    }

    const segmentBase = TXml.findChild(elem, 'SegmentBase');
    const segmentTemplate = TXml.findChild(elem, 'SegmentTemplate');

    // The availabilityTimeOffset is the sum of all @availabilityTimeOffset
    // values that apply to the adaptation set, via BaseURL, SegmentBase,
    // or SegmentTemplate elements.
    const segmentBaseAto = segmentBase ?
        (TXml.parseAttr(segmentBase, 'availabilityTimeOffset',
            TXml.parseFloat) || 0) : 0;
    const segmentTemplateAto = segmentTemplate ?
        (TXml.parseAttr(segmentTemplate, 'availabilityTimeOffset',
            TXml.parseFloat) || 0) : 0;
    const baseUriAto = uriObjs && uriObjs.length ?
        (TXml.parseAttr(uriObjs[0], 'availabilityTimeOffset',
            TXml.parseFloat) || 0) : 0;

    const availabilityTimeOffset = parent.availabilityTimeOffset + baseUriAto +
        segmentBaseAto + segmentTemplateAto;

    let segmentSequenceCadence = null;
    const segmentSequenceProperties =
        TXml.findChild(elem, 'SegmentSequenceProperties');
    if (segmentSequenceProperties) {
      const cadence = TXml.parseAttr(segmentSequenceProperties, 'cadence',
          TXml.parsePositiveInt);
      if (cadence) {
        segmentSequenceCadence = cadence;
      }
    }

    const label = this.parseLabel_(elem);

    return {
      getBaseUris:
          () => shaka.util.URL.resolveUris(getBaseUris(), getFrameUris()),
      segmentBase: segmentBase || parent.segmentBase,
      segmentList:
          TXml.findChild(elem, 'SegmentList') || parent.segmentList,
      segmentTemplate: segmentTemplate || parent.segmentTemplate,
      producerReferenceTime: TXml.findChild(elem, 'ProducerReferenceTime') ||
        parent.producerReferenceTime,
      width: TXml.parseAttr(elem, 'width', parseNumber) || parent.width,
      height: TXml.parseAttr(elem, 'height', parseNumber) || parent.height,
      contentType: contentType,
      mimeType: mimeType,
      codecs: codecs,
      supplementalCodecs: supplementalCodecs.split(' ').join(','),
      frameRate: frameRate,
      pixelAspectRatio: pixelAspectRatio,
      emsgSchemeIdUris: emsgSchemeIdUris,
      id: supplementalId || id,
      originalId: id,
      language: elem.attributes['lang'],
      numChannels: numChannels,
      audioSamplingRate: audioSamplingRate,
      availabilityTimeOffset: availabilityTimeOffset,
      initialization: null,
      segmentSequenceCadence:
          segmentSequenceCadence || parent.segmentSequenceCadence,
      label: label || null,
      encrypted: false,
    };
  }

  /**
   * Returns a new array of InbandEventStream schemeIdUri containing the union
   * of the ones parsed from inBandEventStreams and the ones provided in
   * emsgSchemeIdUris.
   *
   * @param {!Array<!shaka.extern.xml.Node>} inBandEventStreams
   *     Array of InbandEventStream
   *     elements to parse and add to the returned array.
   * @param {!Array<string>} emsgSchemeIdUris Array of parsed
   *     InbandEventStream schemeIdUri attributes to add to the returned array.
   * @return {!Array<string>} schemeIdUris Array of parsed
   *     InbandEventStream schemeIdUri attributes.
   * @private
   */
  emsgSchemeIdUris_(inBandEventStreams, emsgSchemeIdUris) {
    const schemeIdUris = emsgSchemeIdUris.slice();
    for (const event of inBandEventStreams) {
      const schemeIdUri = event.attributes['schemeIdUri'];
      if (!schemeIdUris.includes(schemeIdUri)) {
        schemeIdUris.push(schemeIdUri);
      }
    }
    return schemeIdUris;
  }

  /**
   * @param {!Array<!shaka.extern.xml.Node>} audioChannelConfigs An array of
   *   AudioChannelConfiguration elements.
   * @return {?number} The number of audio channels, or null if unknown.
   * @private
   */
  parseAudioChannels_(audioChannelConfigs) {
    for (const elem of audioChannelConfigs) {
      const scheme = elem.attributes['schemeIdUri'];
      if (!scheme) {
        continue;
      }

      const value = elem.attributes['value'];
      if (!value) {
        continue;
      }

      switch (scheme) {
        case 'urn:mpeg:dash:outputChannelPositionList:2012':
          // A space-separated list of speaker positions, so the number of
          // channels is the length of this list.
          return value.trim().split(/ +/).length;

        case 'urn:mpeg:dash:23003:3:audio_channel_configuration:2011':
        case 'urn:dts:dash:audio_channel_configuration:2012': {
          // As far as we can tell, this is a number of channels.
          const intValue = parseInt(value, 10);
          if (!intValue) {  // 0 or NaN
            shaka.log.warning('Channel parsing failure! ' +
                          'Ignoring scheme and value', scheme, value);
            continue;
          }
          return intValue;
        }

        case 'tag:dolby.com,2015:dash:audio_channel_configuration:2015': {
          // ETSI TS 103 190-2 v1.2.1, Annex G.3
          // LSB-to-MSB order
          const channelCountMapping =
            [2, 1, 2, 2, 2, 2, 1, 2, 2, 1, 1, 1, 1, 2, 1, 1, 2, 2];
          const hexValue = parseInt(value, 16);
          if (!hexValue) {  // 0 or NaN
            shaka.log.warning('Channel parsing failure! ' +
                          'Ignoring scheme and value', scheme, value);
            continue;
          }
          let numBits = 0;
          for (let i = 0; i < channelCountMapping.length; i++) {
            if (hexValue & (1<<i)) {
              numBits += channelCountMapping[i];
            }
          }
          if (numBits) {
            return numBits;
          }
          continue;
        }

        case 'tag:dolby.com,2014:dash:audio_channel_configuration:2011':
        case 'urn:dolby:dash:audio_channel_configuration:2011': {
          // Defined by https://ott.dolby.com/OnDelKits/DDP/Dolby_Digital_Plus_Online_Delivery_Kit_v1.5/Documentation/Content_Creation/SDM/help_files/topics/ddp_mpeg_dash_c_mpd_auchlconfig.html
          // keep list in order of the spec; reverse for LSB-to-MSB order
          const channelCountMapping =
            [1, 1, 1, 1, 1, 2, 2, 1, 1, 2, 2, 2, 1, 2, 1, 1].reverse();
          const hexValue = parseInt(value, 16);
          if (!hexValue) {  // 0 or NaN
            shaka.log.warning('Channel parsing failure! ' +
                          'Ignoring scheme and value', scheme, value);
            continue;
          }
          let numBits = 0;
          for (let i = 0; i < channelCountMapping.length; i++) {
            if (hexValue & (1<<i)) {
              numBits += channelCountMapping[i];
            }
          }
          if (numBits) {
            return numBits;
          }
          continue;
        }

        // Defined by https://dashif.org/identifiers/audio_source_metadata/ and clause 8.2, in ISO/IEC 23001-8.
        case 'urn:mpeg:mpegB:cicp:ChannelConfiguration': {
          const noValue = 0;
          const channelCountMapping = [
            noValue, 1, 2, 3, 4, 5, 6, 8, 2, 3, /* 0--9 */
            4, 7, 8, 24, 8, 12, 10, 12, 14, 12, /* 10--19 */
            14, /* 20 */
          ];
          const intValue = parseInt(value, 10);
          if (!intValue) {  // 0 or NaN
            shaka.log.warning('Channel parsing failure! ' +
                          'Ignoring scheme and value', scheme, value);
            continue;
          }
          if (intValue > noValue && intValue < channelCountMapping.length) {
            return channelCountMapping[intValue];
          }
          continue;
        }

        default:
          shaka.log.warning(
              'Unrecognized audio channel scheme:', scheme, value);
          continue;
      }
    }

    return null;
  }

  /**
   * Parses the Role elements of an AdaptationSet or Preselection element.
   *
   * @param {!shaka.extern.xml.Node} elem
   * @return {{
   *   roleValues: !Array<string>,
   *   main: boolean,
   *   kind: (string|undefined),
   * }}
   * @private
   */
  parseRoles_(elem) {
    const TXml = shaka.util.TXml;

    const roleElements = TXml.findChildren(elem, 'Role');

    let main = false;
    let kind = undefined;

    for (const roleElement of roleElements) {
      const scheme = roleElement.attributes['schemeIdUri'];
      if (scheme == null || scheme == 'urn:mpeg:dash:role:2011') {
        // These only apply for the given scheme, but allow them to be
        // specified if there is no scheme specified.
        // See: DASH section 5.8.5.5
        const value = roleElement.attributes['value'];
        switch (value) {
          case 'main':
            main = true;
            break;
          case 'caption':
          case 'subtitle':
            kind = value;
            break;
        }
      }
    }

    // A Role value that was already consumed above to set "kind" (e.g.
    // value="caption") is conveyed via stream.kind and should not be
    // duplicated in stream.roles. Other Role values (e.g. "main") still
    // populate roles as before.
    const roleValues = roleElements.map((role) => {
      return role.attributes['value'];
    }).filter(shaka.util.Functional.isNotNull)
        .filter((value) => value !== kind);

    return {roleValues, main, kind};
  }

  /**
   * Gets the label of an element, from its label attribute (currently
   * non-standard, but supported by Kaltura) or from its first Label child
   * element (see DASH IOP 4.3,
   * https://dashif.org/docs/DASH-IF-IOP-v4.3.pdf, page 35).
   *
   * @param {!shaka.extern.xml.Node} elem
   * @return {?string}
   * @private
   */
  parseLabel_(elem) {
    const TXml = shaka.util.TXml;

    let label = elem.attributes['label'];

    const labelElements = TXml.findChildren(elem, 'Label');
    if (labelElements && labelElements.length) {
      // NOTE: Right now only one label field is supported.
      const firstLabelElement = labelElements[0];
      if (TXml.getTextContents(firstLabelElement)) {
        label = TXml.getTextContents(firstLabelElement);
      }
    }

    return label || null;
  }

  /**
   * Maps the value of an Accessibility descriptor with the
   * urn:tva:metadata:cs:AudioPurposeCS:2007 scheme to an
   * AccessibilityPurpose.
   * See DASH DVB Document A168 Rev.6 Table 5.
   *
   * @param {?string} value
   * @return {?shaka.media.ManifestParser.AccessibilityPurpose}
   * @private
   */
  getAudioAccessibilityPurpose_(value) {
    const AccessibilityPurpose =
        shaka.media.ManifestParser.AccessibilityPurpose;
    switch (value) {
      case '1':
        return AccessibilityPurpose.VISUALLY_IMPAIRED;
      case '2':
        return AccessibilityPurpose.HARD_OF_HEARING;
      case '9':
        return AccessibilityPurpose.SPOKEN_SUBTITLES;
      default:
        return null;
    }
  }

  /**
   * Verifies that a Representation has exactly one Segment* element.  Prints
   * warnings if there is a problem.
   *
   * @param {shaka.dash.DashParser.InheritanceFrame} frame
   * @return {boolean} True if the Representation is usable; otherwise return
   *   false.
   * @private
   */
  verifyRepresentation_(frame) {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;

    let n = 0;
    n += frame.segmentBase ? 1 : 0;
    n += frame.segmentList ? 1 : 0;
    n += frame.segmentTemplate ? 1 : 0;

    if (n == 0) {
      // TODO: Extend with the list of MIME types registered to TextEngine.
      if (frame.contentType == ContentType.TEXT ||
          frame.contentType == ContentType.APPLICATION) {
        return true;
      } else {
        shaka.log.warning(
            'Representation does not contain a segment information source:',
            'the Representation must contain one of SegmentBase, SegmentList,',
            'SegmentTemplate, or explicitly indicate that it is "text".',
            frame);
        return false;
      }
    }

    if (n != 1) {
      shaka.log.warning(
          'Representation contains multiple segment information sources:',
          'the Representation should only contain one of SegmentBase,',
          'SegmentList, or SegmentTemplate.',
          frame);
      if (frame.segmentBase) {
        shaka.log.info('Using SegmentBase by default.');
        frame.segmentList = null;
        frame.segmentTemplate = null;
      } else {
        goog.asserts.assert(frame.segmentList, 'There should be a SegmentList');
        shaka.log.info('Using SegmentList by default.');
        frame.segmentTemplate = null;
      }
    }

    return true;
  }

  /**
   * Makes a request to the given URI and calculates the clock offset.
   *
   * @param {function(): !Array<string>} getBaseUris
   * @param {string} uri
   * @param {string} method
   * @return {!Promise<number>}
   * @private
   */
  async requestForTiming_(getBaseUris, uri, method) {
    const uris = [shaka.util.StringUtils.htmlUnescape(uri)];
    const requestUris = shaka.util.URL.resolveUris(getBaseUris(), uris);
    const request = shaka.net.NetworkingEngine.makeRequest(
        requestUris, this.config_.retryParameters);
    request.method = method;
    const type = shaka.net.NetworkingEngine.RequestType.TIMING;

    const operation =
    this.playerInterface_.networkingEngine.request(
        type, request, {isPreload: this.isPreloadFn_()});
    this.operationManager_.manage(operation);

    const response = await operation.promise;
    let text;
    if (method == 'HEAD') {
      if (!response.headers || !response.headers['date']) {
        shaka.log.warning('UTC timing response is missing',
            'expected date header');
        return 0;
      }
      text = response.headers['date'];
    } else {
      text = shaka.util.StringUtils.fromUTF8(response.data);
    }
    const date = Date.parse(text);
    if (isNaN(date)) {
      shaka.log.warning('Unable to parse date from UTC timing response');
      return 0;
    }
    return (date - Date.now());
  }

  /**
   * Parses an array of UTCTiming elements.
   *
   * @param {function(): !Array<string>} getBaseUris
   * @param {!Array<!shaka.extern.xml.Node>} elements
   * @return {!Promise<number>}
   * @private
   */
  async parseUtcTiming_(getBaseUris, elements) {
    const schemesAndValues = elements.map((elem) => {
      return {
        scheme: elem.attributes['schemeIdUri'],
        value: elem.attributes['value'],
      };
    });

    // If there's nothing specified in the manifest, but we have a default from
    // the config, use that.
    const clockSyncUri = this.config_.dash.clockSyncUri;
    if (!schemesAndValues.length && clockSyncUri) {
      schemesAndValues.push({
        scheme: 'urn:mpeg:dash:utc:http-head:2014',
        value: clockSyncUri,
      });
    }

    for (const sv of schemesAndValues) {
      try {
        const scheme = sv.scheme;
        const value = sv.value;
        switch (scheme) {
          // See DASH IOP Guidelines Section 4.7
          // https://bit.ly/DashIop3-2
          // Some old ISO23009-1 drafts used 2012.
          case 'urn:mpeg:dash:utc:http-head:2014':
          case 'urn:mpeg:dash:utc:http-head:2012':
            // eslint-disable-next-line no-await-in-loop
            return await this.requestForTiming_(getBaseUris, value, 'HEAD');
          case 'urn:mpeg:dash:utc:http-xsdate:2014':
          case 'urn:mpeg:dash:utc:http-iso:2014':
          case 'urn:mpeg:dash:utc:http-xsdate:2012':
          case 'urn:mpeg:dash:utc:http-iso:2012':
            // eslint-disable-next-line no-await-in-loop
            return await this.requestForTiming_(getBaseUris, value, 'GET');
          case 'urn:mpeg:dash:utc:direct:2014':
          case 'urn:mpeg:dash:utc:direct:2012': {
            const date = Date.parse(value);
            return isNaN(date) ? 0 : (date - Date.now());
          }

          case 'urn:mpeg:dash:utc:http-ntp:2014':
          case 'urn:mpeg:dash:utc:ntp:2014':
          case 'urn:mpeg:dash:utc:sntp:2014':
            shaka.log.alwaysWarn('NTP UTCTiming scheme is not supported');
            break;
          default:
            shaka.log.alwaysWarn(
                'Unrecognized scheme in UTCTiming element', scheme);
            break;
        }
      } catch (e) {
        shaka.log.warning('Error fetching time from UTCTiming elem', e.message);
      }
    }

    shaka.log.alwaysWarn(
        'A UTCTiming element should always be given in live manifests! ' +
        'This content may not play on clients with bad clocks!');
    return 0;
  }

  /**
   * Parses an EventStream element.
   *
   * @param {number} periodStart
   * @param {?number} periodDuration
   * @param {!shaka.extern.xml.Node} elem
   * @param {number} availabilityStart
   * @private
   */
  parseEventStream_(periodStart, periodDuration, elem, availabilityStart) {
    const TXml = shaka.util.TXml;
    const parseNumber = shaka.util.TXml.parseNonNegativeInt;

    const schemeIdUri = elem.attributes['schemeIdUri'] || '';
    const value = elem.attributes['value'] || '';
    const timescale = TXml.parseAttr(elem, 'timescale', parseNumber) || 1;
    const presentationTimeOffset =
      TXml.parseAttr(elem, 'presentationTimeOffset', parseNumber) || 0;

    // Map schemeIdUri to the RequestParam includeInRequests type per DASH 6th
    // ed. Table I.4: 'altmpd' for alternativeMPD events, 'callback' for
    // callback events, undefined for all other schemes.
    let requestParamType;
    if (schemeIdUri === 'urn:mpeg:dash:event:alternativeMPD:insert:2025' ||
        schemeIdUri === 'urn:mpeg:dash:event:alternativeMPD:replace:2025') {
      requestParamType = 'altmpd';
    } else if (schemeIdUri === 'urn:mpeg:dash:event:callback:2015') {
      requestParamType = 'callback';
    }
    const eventStreamUrlParams = requestParamType ?
        this.findRequestParamFn_(elem, requestParamType) : undefined;

    for (const eventNode of TXml.findChildren(elem, 'Event')) {
      const presentationTime =
          TXml.parseAttr(eventNode, 'presentationTime', parseNumber) || 0;
      const duration =
          TXml.parseAttr(eventNode, 'duration', parseNumber) || 0;

      // Ensure start time won't be lower than period start.
      let startTime = Math.max(
          (presentationTime - presentationTimeOffset) / timescale + periodStart,
          periodStart);
      let endTime = startTime + (duration / timescale);
      if (periodDuration != null) {
        // An event should not go past the Period, even if the manifest says so.
        // See: Dash sec. 5.10.2.1
        startTime = Math.min(startTime, periodStart + periodDuration);
        endTime = Math.min(endTime, periodStart + periodDuration);
      }

      // Don't add unavailable regions to the timeline.
      if (endTime < availabilityStart) {
        continue;
      }

      /** @type {shaka.extern.TimelineRegionInfo} */
      const region = {
        schemeIdUri: schemeIdUri,
        value: value,
        startTime: startTime,
        endTime: endTime,
        id: eventNode.attributes['id'] || '',
        timescale: timescale,
        eventNode: TXml.cloneNode(eventNode),
        urlParams: eventStreamUrlParams,
      };

      this.playerInterface_.onTimelineRegionAdded(region);
      const scte35 = shaka.util.Scte35.fromRegion(region);
      if (scte35) {
        this.playerInterface_.onScte35Event(scte35);
      }
    }
  }

  /**
   * Makes a network request on behalf of SegmentBase.createStreamInfo.
   *
   * @param {!Array<string>} uris
   * @param {?number} startByte
   * @param {?number} endByte
   * @param {boolean} isInit
   * @return {!Promise<BufferSource>}
   * @private
   */
  async requestSegment_(uris, startByte, endByte, isInit) {
    const requestType = shaka.net.NetworkingEngine.RequestType.SEGMENT;
    const type = isInit ?
        shaka.net.NetworkingEngine.AdvancedRequestType.INIT_SEGMENT :
        shaka.net.NetworkingEngine.AdvancedRequestType.MEDIA_SEGMENT;

    const request = shaka.net.NetworkingUtils.createSegmentRequest(
        uris,
        startByte,
        endByte,
        this.playerInterface_.getStreamingRetryParameters());

    const response = await this.makeNetworkRequest_(
        request, requestType, {type});
    return response.data;
  }

  /**
   * Guess the content type based on MIME type and codecs.
   *
   * @param {string} mimeType
   * @param {string} codecs
   * @return {string}
   * @private
   */
  static guessContentType_(mimeType, codecs) {
    const fullMimeType = shaka.util.MimeUtils.getFullType(mimeType, codecs);

    if (shaka.text.TextEngine.isTypeSupported(fullMimeType)) {
      // If it's supported by TextEngine, it's definitely text.
      // We don't check MediaSourceEngine, because that would report support
      // for platform-supported video and audio types as well.
      return shaka.util.ManifestParserUtils.ContentType.TEXT;
    }

    // Otherwise, just split the MIME type.  This handles video and audio
    // types well.
    return mimeType.split('/')[0];
  }


  /**
   * Create a networking request. This will manage the request using the
   * parser's operation manager.
   *
   * @param {shaka.extern.Request} request
   * @param {shaka.net.NetworkingEngine.RequestType} type
   * @param {shaka.extern.RequestContext=} context
   * @return {!Promise<shaka.extern.Response>}
   * @private
   */
  makeNetworkRequest_(request, type, context) {
    if (!context) {
      context = {};
    }
    context.isPreload = this.isPreloadFn_();
    const op = this.playerInterface_.networkingEngine.request(
        type, request, context);
    this.operationManager_.manage(op);
    return op.promise;
  }

  /**
   * @param {!shaka.extern.xml.Node} patchNode
   * @private
   */
  updatePatchLocationNodes_(patchNode) {
    const TXml = shaka.util.TXml;
    TXml.modifyNodes(this.patchLocationNodes_, patchNode);
  }

  /**
   * @return {!Array<string>}
   * @private
   */
  getPatchLocationUris_() {
    const TXml = shaka.util.TXml;
    const mpdId = this.manifestPatchContext_.mpdId;
    const publishTime = this.manifestPatchContext_.publishTime;
    if (!mpdId || !publishTime || !this.patchLocationNodes_.length) {
      return [];
    }
    const now = Date.now() / 1000;
    const patchLocations = this.patchLocationNodes_.filter((patchLocation) => {
      const ttl = TXml.parseNonNegativeInt(patchLocation.attributes['ttl']);
      return !ttl || publishTime + ttl > now;
    })
        .map(TXml.getContents)
        .filter(shaka.util.Functional.isNotNull);

    if (!patchLocations.length) {
      return [];
    }
    return shaka.util.URL.resolveUris(this.manifestUris_, patchLocations);
  }

  /**
   * @param {string} scheme
   * @return {boolean}
   * @private
   */
  static isNtpScheme_(scheme) {
    return scheme === 'urn:mpeg:dash:utc:http-ntp:2014' ||
        scheme === 'urn:mpeg:dash:utc:ntp:2014' ||
        scheme === 'urn:mpeg:dash:utc:sntp:2014';
  }

  /**
   * @return {string}
   * @private
   * @noinline
   */
  static defaultUrlParams_() {
    return '';
  }

  /**
   * @param {?shaka.util.ContentSteeringManager} contentSteeringManager
   * @param {boolean} someLocationValid
   * @param {Array<string>} lastCalculatedBaseUris
   * @return {function():!Array<string>}
   * @private
   * @noinline
   */
  static makeBaseUriGetter_(contentSteeringManager, someLocationValid,
      lastCalculatedBaseUris) {
    return () => {
      if (contentSteeringManager && someLocationValid) {
        return contentSteeringManager.getLocations('BaseURL');
      }
      // Return the copy, because caller of this function is not an owner
      // of the array.
      return lastCalculatedBaseUris.slice();
    };
  }
};

/**
 * @typedef {{
 *   mpdId: string,
 *   type: string,
 *   mediaPresentationDuration: ?number,
 *   profiles: !Array<string>,
 *   availabilityTimeOffset: number,
 *   getBaseUris: ?function():!Array<string>,
 *   publishTime: number,
 * }}
 *
 * @property {string} mpdId
 *   ID of the original MPD file.
 * @property {string} type
 *   Specifies the type of the dash manifest i.e. "static"
 * @property {?number} mediaPresentationDuration
 *   Media presentation duration, or null if unknown.
 * @property {!Array<string>} profiles
 *   Profiles of DASH are defined to enable interoperability and the
 *   signaling of the use of features.
 * @property {number} availabilityTimeOffset
 *   Specifies the total availabilityTimeOffset of the segment.
 * @property {?function():!Array<string>} getBaseUris
 *   An array of absolute base URIs.
 * @property {number} publishTime
 *   Time when manifest has been published, in seconds.
 * @private
 */
shaka.dash.DashParser.PatchContext_;


/**
 * @const {string}
 * @private
 */
shaka.dash.DashParser.SCTE214_ = 'urn:scte:dash:scte214-extensions';


/**
 * Namespace of the UrlQueryInfo element used by the urlparam:2014 scheme.
 * @const {string}
 * @private
 */
shaka.dash.DashParser.UP_NAMESPACE_2014_ = 'urn:mpeg:dash:schema:urlparam:2014';


/**
 * Namespace of the ExtUrlQueryInfo / ExtHttpHeaderInfo elements used by the
 * urlparam:2016 scheme.
 * @const {string}
 * @private
 */
shaka.dash.DashParser.UP_NAMESPACE_2016_ = 'urn:mpeg:dash:schema:urlparam:2016';


/**
 * The EssentialProperty/SupplementalProperty scheme URIs that signal flexible
 * insertion of URL query parameters via a UrlQueryInfo (2014) or
 * ExtUrlQueryInfo (2016) child element (ISO/IEC 23009-1 Annex I).  The
 * urlparam:2025 scheme is handled separately through RequestParam elements.
 *
 * @const {!Set<string>}
 * @private
 */
shaka.dash.DashParser.URL_PARAM_DESCRIPTOR_SCHEMES_ = new Set([
  'urn:mpeg:dash:urlparam:2014',
  'urn:mpeg:dash:urlparam:2016',
]);


/**
 * Prefix of the player state parameters of ISO/IEC 23009-1 Annex I.4.
 *
 * @const {string}
 * @private
 */
shaka.dash.DashParser.STATE_PREFIX_ = 'urn:mpeg:dash:state:';


/**
 * The values Annex I.4 (Table I.5) defines for a player state parameter whose
 * value is not known, keyed by parameter name (without the "#[id]" part).
 * The player does not track these states yet, so they always take these
 * values; the other parameters (audio, video, encryption, cmcd) have no
 * defined fallback and are replaced with an empty string.
 *
 * @const {!Map<string, string>}
 * @private
 */
shaka.dash.DashParser.UNKNOWN_STATE_VALUES_ = new Map([
  ['execution-delta', '0'],
  ['expected-duration', '-1'],
  ['execution-count', '-1'],
  ['previous-state', 'normal'],
  ['lang', 'und'],
]);


/**
 * The set of EssentialProperty scheme URIs recognized by the parser.  This is
 * the single source of truth for EssentialProperty support and is used to:
 *  - enforce the MPD-level conformance rule of ISO/IEC 23009-1 clause 5.8.4.8
 *    (if an MPD-level EssentialProperty, or a group sharing the same id
 *    attribute, uses only schemes outside this set, the presentation must be
 *    terminated); and
 *  - decide in parseAdaptationSet_ whether an unrecognized EssentialProperty
 *    makes the containing AdaptationSet unusable.
 *
 * Keep this in sync with the scheme handling in parseAdaptationSet_ and
 * parseRepresentation_.  Schemes that are recognized but intentionally ignored
 * (e.g. MatrixCoefficients, pattern:2024, urlparam:2025) are listed here
 * without dedicated handling.
 *
 * @const {!Set<string>}
 * @private
 */
shaka.dash.DashParser.SUPPORTED_ESSENTIAL_PROPERTIES_ = new Set([
  'http://dashif.org/guidelines/trickmode',
  'http://dashif.org/thumbnail_tile',
  'http://dashif.org/guidelines/thumbnail_tile',
  'urn:mpeg:mpegB:cicp:TransferCharacteristics',
  'urn:mpeg:mpegB:cicp:ColourPrimaries',
  'urn:mpeg:mpegB:cicp:MatrixCoefficients',
  'urn:mpeg:dash:ssr:2023',
  'urn:mpeg:dash:preselection:2016',
  'urn:dvb:dash:fontdownload:2014',
  'urn:mpeg:dash:urlparam:2014',
  'urn:mpeg:dash:urlparam:2016',
  'urn:mpeg:dash:urlparam:2025',
  'urn:mpeg:dash:pattern:2024',
]);


/**
 * @typedef {
 *   function(!Array<string>, ?number, ?number, boolean):
 *     !Promise<BufferSource>
 * }
 */
shaka.dash.DashParser.RequestSegmentCallback;


/**
 * @typedef {{
 *   segmentBase: ?shaka.extern.xml.Node,
 *   segmentList: ?shaka.extern.xml.Node,
 *   segmentTemplate: ?shaka.extern.xml.Node,
 *   producerReferenceTime: ?shaka.extern.xml.Node,
 *   getBaseUris: function():!Array<string>,
 *   width: (number|undefined),
 *   height: (number|undefined),
 *   contentType: string,
 *   mimeType: string,
 *   codecs: string,
 *   supplementalCodecs: string,
 *   frameRate: (number|undefined),
 *   pixelAspectRatio: (string|undefined),
 *   emsgSchemeIdUris: !Array<string>,
 *   id: ?string,
 *   originalId: ?string,
 *   position: (number|undefined),
 *   language: ?string,
 *   numChannels: ?number,
 *   audioSamplingRate: ?number,
 *   availabilityTimeOffset: number,
 *   initialization: ?string,
 *   aesKey: (shaka.extern.aesKey|undefined),
 *   segmentSequenceCadence: number,
 *   label: ?string,
 *   encrypted: boolean,
 * }}
 *
 * @description
 * A collection of elements and properties which are inherited across levels
 * of a DASH manifest.
 *
 * @property {?shaka.extern.xml.Node} segmentBase
 *   The XML node for SegmentBase.
 * @property {?shaka.extern.xml.Node} segmentList
 *   The XML node for SegmentList.
 * @property {?shaka.extern.xml.Node} segmentTemplate
 *   The XML node for SegmentTemplate.
 * @property {?shaka.extern.xml.Node} producerReferenceTime
 *  The XML node for ProducerReferenceTime.
 * @property {function():!Array<string>} getBaseUris
 *   Function than returns an array of absolute base URIs for the frame.
 * @property {(number|undefined)} width
 *   The inherited width value.
 * @property {(number|undefined)} height
 *   The inherited height value.
 * @property {string} contentType
 *   The inherited media type.
 * @property {string} mimeType
 *   The inherited MIME type value.
 * @property {string} codecs
 *   The inherited codecs value.
 * @property {string} supplementalCodecs
 *   The inherited supplemental codecs value.
 * @property {(number|undefined)} frameRate
 *   The inherited framerate value.
 * @property {(string|undefined)} pixelAspectRatio
 *   The inherited pixel aspect ratio value.
 * @property {!Array<string>} emsgSchemeIdUris
 *   emsg registered schemeIdUris.
 * @property {?string} id
 *   The ID of the element.
 * @property {?string} originalId
 *   The original ID of the element.
 * @property {number|undefined} position
 *   Position of the element used for indexing in case of no id
 * @property {?string} language
 *   The original language of the element.
 * @property {?number} numChannels
 *   The number of audio channels, or null if unknown.
 * @property {?number} audioSamplingRate
 *   Specifies the maximum sampling rate of the content, or null if unknown.
 * @property {number} availabilityTimeOffset
 *   Specifies the total availabilityTimeOffset of the segment, or 0 if unknown.
 * @property {?string} initialization
 *   Specifies the file where the init segment is located, or null.
 * @property {(shaka.extern.aesKey|undefined)} aesKey
 *   AES-128 Content protection key
 * @property {number} segmentSequenceCadence
 *   Specifies the cadence of independent segments in Segment Sequence
 *   Representation.
 * @property {?string} label
 *   Label or null if unknown.
 * @property {boolean} encrypted
 *   Specifies is encrypted or not.
 */
shaka.dash.DashParser.InheritanceFrame;


/**
 * @typedef {{
 *   dynamic: boolean,
 *   presentationTimeline: !shaka.media.PresentationTimeline,
 *   period: ?shaka.dash.DashParser.InheritanceFrame,
 *   periodInfo: ?shaka.dash.DashParser.PeriodInfo_,
 *   adaptationSet: ?shaka.dash.DashParser.InheritanceFrame,
 *   representation: ?shaka.dash.DashParser.InheritanceFrame,
 *   bandwidth: number,
 *   indexRangeWarningGiven: boolean,
 *   availabilityTimeOffset: number,
 *   mediaPresentationDuration: ?number,
 *   profiles: !Array<string>,
 *   roles: ?Array<string>,
 *   urlParams: function():string,
 *   name: string,
 * }}
 *
 * @description
 * Contains context data for the streams.  This is designed to be
 * shallow-copyable, so the parser must overwrite (not modify) each key as the
 * parser moves through the manifest and the parsing context changes.
 *
 * @property {boolean} dynamic
 *   True if the MPD is dynamic (not all segments available at once)
 * @property {!shaka.media.PresentationTimeline} presentationTimeline
 *   The PresentationTimeline.
 * @property {?shaka.dash.DashParser.InheritanceFrame} period
 *   The inheritance from the Period element.
 * @property {?shaka.dash.DashParser.PeriodInfo_} periodInfo
 *   The Period info for the current Period.
 * @property {?shaka.dash.DashParser.InheritanceFrame} adaptationSet
 *   The inheritance from the AdaptationSet element.
 * @property {?shaka.dash.DashParser.InheritanceFrame} representation
 *   The inheritance from the Representation element.
 * @property {number} bandwidth
 *   The bandwidth of the Representation, or zero if missing.
 * @property {boolean} indexRangeWarningGiven
 *   True if the warning about SegmentURL@indexRange has been printed.
 * @property {number} availabilityTimeOffset
 *   The sum of the availabilityTimeOffset values that apply to the element.
 * @property {!Array<string>} profiles
 *   Profiles of DASH are defined to enable interoperability and the signaling
 *   of the use of features.
 * @property {?number} mediaPresentationDuration
 *   Media presentation duration, or null if unknown.
 * @property {function():string} urlParams
 *   The query params for the segments.
 * @property {string} name
 *   The name of the context if this is needed.
 *   Eg: clone streams for dependencyStream.
 */
shaka.dash.DashParser.Context;


/**
 * @typedef {{
 *   start: number,
 *   duration: ?number,
 *   node: ?shaka.extern.xml.Node,
 *   isLastPeriod: boolean,
 * }}
 *
 * @description
 * Contains information about a Period element.
 *
 * @property {number} start
 *   The start time of the period.
 * @property {?number} duration
 *   The duration of the period; or null if the duration is not given.  This
 *   will be non-null for all periods except the last.
 * @property {?shaka.extern.xml.Node} node
 *   The XML Node for the Period.
 * @property {boolean} isLastPeriod
 *   Whether this Period is the last one in the manifest.
 * @private
 */
shaka.dash.DashParser.PeriodInfo_;


/**
 * @typedef {{
 *   id: string,
 *   contentType: ?string,
 *   language: string,
 *   main: boolean,
 *   streams: !Array<shaka.extern.Stream>,
 *   drmInfos: !Array<shaka.extern.DrmInfo>,
 *   trickModeFor: ?string,
 *   representationIds: !Array<string>,
 *   dependencyStreamMap: !Map<string, shaka.extern.Stream>,
 *   preselectionDescriptors:
 *       !Array<!shaka.dash.DashParser.PreselectionDescriptor_>,
 * }}
 *
 * @description
 * Contains information about an AdaptationSet element.
 *
 * @property {string} id
 *   The unique ID of the adaptation set.
 * @property {?string} contentType
 *   The content type of the AdaptationSet.
 * @property {string} language
 *   The language of the AdaptationSet.
 * @property {boolean} main
 *   Whether the AdaptationSet has the 'main' type.
 * @property {!Array<shaka.extern.Stream>} streams
 *   The streams this AdaptationSet contains.
 * @property {!Array<shaka.extern.DrmInfo>} drmInfos
 *   The DRM info for the AdaptationSet.
 * @property {?string} trickModeFor
 *   If non-null, this AdaptationInfo represents trick mode tracks.  This
 *   property is the ID of the normal AdaptationSet these tracks should be
 *   associated with.
 * @property {!Array<string>} representationIds
 *   An array of the IDs of the Representations this AdaptationSet contains.
 * @property {!Map<string, string>} dependencyStreamMap
 *   A map of dependencyStream
 * @property {!Array<!shaka.dash.DashParser.PreselectionDescriptor_>
 *          } preselectionDescriptors
 *   The preselection descriptors (urn:mpeg:dash:preselection:2016) found on
 *   the AdaptationSet.
 * @private
 */
shaka.dash.DashParser.AdaptationInfo_;


/**
 * @typedef {{
 *   tag: ?string,
 *   componentIds: !Array<string>,
 *   essential: boolean
 * }}
 *
 * @description
 * A parsed preselection descriptor (ISO/IEC 23009-1 clause 5.3.11.2).
 *
 * @property {?string} tag
 *   The Preselection Tag, or null if the descriptor had no value and only
 *   marks the AdaptationSet as being part of some Preselection.
 * @property {!Array<string>} componentIds
 *   The ids of the AdaptationSets or ContentComponents that form the
 *   Preselection, in processing order.  The first id references the Main
 *   AdaptationSet.  Empty if the descriptor had no value.
 * @property {boolean} essential
 *   True if the descriptor was an EssentialProperty, meaning the
 *   AdaptationSet is only consumable as part of a Preselection.
 * @private
 */
shaka.dash.DashParser.PreselectionDescriptor_;


/**
 * @typedef {function(): !Promise<shaka.media.SegmentIndex>}
 * @description
 * An async function which generates and returns a SegmentIndex.
 * @private
 */
shaka.dash.DashParser.GenerateSegmentIndexFunction_;


/**
 * @typedef {{
 *   timeline: number,
 *   endTime: number,
 *   generateSegmentIndex: shaka.dash.DashParser.GenerateSegmentIndexFunction_,
 *   timescale: number,
 *   initSegmentReference: shaka.media.InitSegmentReference,
 * }}
 *
 * @description
 * Contains information about a Stream. This is passed from the createStreamInfo
 * methods.
 *
 * @property {number} timeline
 *    The continuity timeline, if it has one.
 * @property {number} endTime
 *    The current timeline's end time, if it has one.
 * @property {shaka.dash.DashParser.GenerateSegmentIndexFunction_
 *           } generateSegmentIndex
 *   An async function to create the SegmentIndex for the stream.
 * @property {number} timescale
 *  The timescale of the stream.
 * @property {shaka.media.InitSegmentReference} initSegmentReference
 *   The init segment of the stream, if it has one.
 */
shaka.dash.DashParser.StreamInfo;


/**
 * A placeholder key ID used by some packagers in the 'tenc' box of clear
 * content.  It never identifies a real key.
 *
 * @private {string}
 * @const
 */
shaka.dash.DashParser.DUMMY_KEY_ID_ = '00000000000000000000000000000000';


shaka.media.ManifestParser.registerParserByMime(
    'application/dash+xml', () => new shaka.dash.DashParser());
shaka.media.ManifestParser.registerParserByMime(
    'video/vnd.mpeg.dash.mpd', () => new shaka.dash.DashParser());
