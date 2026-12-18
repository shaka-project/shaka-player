/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.Utils');

goog.require('shaka.net.NetworkingEngine');
goog.require('shaka.util.StringUtils');
goog.requireType('shaka.ads.InterstitialTracker');
goog.requireType('shaka.ads.LayoutRenderer');
goog.requireType('shaka.ads.PresentationSelector');


/**
 * A class responsible for ad utils.
 * @export
 */
shaka.ads.Utils = class {
  /**
   * Whether the interstitial replaces the primary content, rather than being
   * presented together with it.
   *
   * @param {shaka.ads.Interstitial} interstitial
   * @return {boolean}
   */
  static isLinear(interstitial) {
    const layout = interstitial.layouts[0];
    return !layout || layout.linear;
  }

  /**
   * Whether the interstitial is rendered as an image or an HTML document,
   * rather than loaded into a media element.
   *
   * @param {shaka.ads.Interstitial} interstitial
   * @return {boolean}
   */
  static isStatic(interstitial) {
    return shaka.ads.Utils.isStaticType(interstitial.mimeType);
  }

  /**
   * Whether content of the given MIME type is rendered as an image, an HTML
   * document or a CSS background, rather than played as a media stream
   * (SVTA2053-3, 5.3.2).
   *
   * @param {?string|undefined} mimeType
   * @return {boolean}
   */
  static isStaticType(mimeType) {
    return !!mimeType && (mimeType.startsWith('image/') ||
        mimeType == 'text/html' || mimeType == 'text/css');
  }

  /**
   * Returns true if a URI from an ad is safe to navigate to or load in a frame.
   *
   * URIs come from manifests and ad decision responses, which are not trusted
   * input. A javascript: URI executes in the page's origin, so restrict them
   * to http(s). Control characters and whitespace are stripped before the
   * scheme is read, because browsers ignore them when resolving the scheme of
   * a URL. A URI with no scheme is relative and resolves against the page, so
   * it is allowed.
   *
   * @param {string} uri
   * @return {boolean}
   */
  static isHttpOrRelativeUri(uri) {
    // eslint-disable-next-line no-control-regex
    const normalizedUri = uri.replace(/[\u0000-\u0020]+/g, '');
    const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(normalizedUri);
    if (!schemeMatch) {
      return true;
    }
    const scheme = schemeMatch[1].toLowerCase();
    return scheme == 'http' || scheme == 'https';
  }

  /**
   * Creates an interstitial. Only the fields that differ from the defaults
   * need to be given.
   *
   * @param {!Object} fields
   * @return {!shaka.ads.Interstitial}
   */
  static createInterstitial(fields) {
    return /** @type {!shaka.ads.Interstitial} */ (Object.assign({
      id: null,
      groupId: null,
      startTime: 0,
      endTime: null,
      uri: null,
      mimeType: null,
      isSkippable: false,
      skipOffset: null,
      skipFor: null,
      canJump: true,
      resumeOffset: null,
      playoutLimit: null,
      once: false,
      pre: false,
      post: false,
      timelineRange: false,
      loop: false,
      layouts: [],
      clickThroughUrl: null,
      tracking: [],
    }, fields));
  }

  /**
   * Creates an interstitial resource that is resolved by fetching a JSON
   * document when the manager schedules it.
   *
   * @param {!Object} fields The fields of the resource, which must include
   *   those of shaka.ads.DeferredInterstitial that describe its timing.
   * @param {!shaka.net.NetworkingEngine} networkingEngine
   * @param {function(number,
   *     ?shaka.ads.PresentationSelector.Capabilities):string} getUri Returns
   *   the URI to fetch for a playback offset and the capabilities of the
   *   device.
   * @param {function(*, string, number, !shaka.ads.DeferredInterstitial,
   *     ?shaka.ads.PresentationSelector.Capabilities):
   *     !Array<shaka.ads.Interstitial>} parse Parses the document, given
   *   its URI after redirects, the playback offset, the resource and the
   *   capabilities of the device.
   * @param {shaka.extern.RequestContext=} context
   * @return {!shaka.ads.DeferredInterstitial}
   */
  static createDeferredInterstitial(fields, networkingEngine, getUri, parse,
      context) {
    /** @type {?shaka.net.NetworkingEngine.PendingRequest} */
    let pending = null;
    const resource = /** @type {!shaka.ads.DeferredInterstitial} */ (
      Object.assign({
        resolving: false,
        resolved: false,
        resolve: async (offset, capabilities = null) => {
          const NetworkingEngine = shaka.net.NetworkingEngine;
          const request = NetworkingEngine.makeRequest(
              [getUri(offset, capabilities)],
              NetworkingEngine.defaultRetryParameters());
          pending = networkingEngine.request(
              NetworkingEngine.RequestType.ADS, request, context);
          const response = await pending.promise;
          pending = null;
          return parse(
              JSON.parse(shaka.util.StringUtils.fromUTF8(response.data)),
              response.uri, offset, resource, capabilities);
        },
        abort: () => pending ? pending.abort() : Promise.resolve(),
      }, fields));
    return resource;
  }
};


/**
 * @typedef {{
 *   id: ?string,
 *   groupId: ?string,
 *   startTime: number,
 *   endTime: ?number,
 *   uri: ?string,
 *   playbackMode: (string|undefined),
 *   adCreativeSignaling: (?shaka.extern.AdCreativeSignaling.Slot|undefined),
 *   pod: (?shaka.extern.AdCreativeSignaling.Pod|undefined),
 *   podOffset: (number|undefined),
 *   startOffset: (number|undefined),
 *   podSize: (number|undefined),
 *   podPosition: (number|undefined),
 *   mimeType: ?string,
 *   isSkippable: boolean,
 *   skipOffset: ?number,
 *   skipFor: ?number,
 *   canJump: boolean,
 *   resumeOffset: ?number,
 *   playoutLimit: ?number,
 *   clip: (boolean|undefined),
 *   startWithOffset: (boolean|undefined),
 *   urlParams: (?shaka.extern.UrlParamsFunction|undefined),
 *   once: boolean,
 *   pre: boolean,
 *   post: boolean,
 *   timelineRange: boolean,
 *   resolutionTimeOffset: (number|undefined),
 *   loop: boolean,
 *   layouts: !Array<!shaka.ads.LayoutRenderer.Layout>,
 *   layoutOptions:
 *     (!Array<!shaka.extern.AdCreativeSignaling.LayoutOption>|undefined),
 *   clickThroughUrl: ?string,
 *   tracking: !Array<shaka.ads.InterstitialTracker.Event>,
 * }}
 *
 * @description
 * An interstitial, as the player schedules and presents it. Every format is
 * parsed into it, and the interstitials an application adds are translated
 * into it, so that it can change without changing the public
 * <code>shaka.extern.AdInterstitial</code>. Its tracking is a list of events
 * with the VAST names, with an offset for progress events, and its other
 * fields have the same meaning as those of
 * <code>shaka.extern.AdInterstitial</code>, except for these ones:
 *
 * @property {!Array<!shaka.ads.LayoutRenderer.Layout>} layouts
 *   The layouts the interstitial can be presented with, in order of
 *   preference, which replace the positions of
 *   <code>shaka.extern.AdInterstitial</code>. Without layouts, it is
 *   presented in place of the primary content, over the whole container.
 *   Without a URI, the media of each layout is the media of its assets, as in
 *   an SVTA concurrent slot (SVTA2053-3, 5.3.3); otherwise, it is the media of
 *   the interstitial, which has a single layout.
 *   The positions of <code>shaka.extern.AdInterstitial</code> are not part
 *   of it: those an interstitial is given are only kept to be given back to
 *   the application in events.
 * @property {(!Array<!shaka.extern.AdCreativeSignaling.LayoutOption>|
 *   undefined)} layoutOptions
 *   The SVTA2053 layout options the layouts were translated from, if any,
 *   only kept to be given back to the application in events, since the
 *   layouts cannot be translated back into them exactly.
 * @property {(boolean|undefined)} clip
 *   When playback joins in the middle of the interstitial, whether the time
 *   elapsed since <code>startTime</code> is deducted from
 *   <code>playoutLimit</code> (<code>true</code>), or the whole
 *   <code>playoutLimit</code> is played and the primary content resumes that
 *   long after the join point (<code>false</code>). An interstitial with
 *   nothing left to play is not played. <code>undefined</code> means
 *   <code>true</code>. This maps to the DASH
 *   <code>ReplacePresentation@clip</code> attribute.
 * @property {(boolean|undefined)} startWithOffset
 *   When playback joins in the middle of the interstitial, whether it starts at
 *   the matching offset within the interstitial (<code>true</code>) or at its
 *   beginning (<code>false</code>). <code>undefined</code> means
 *   <code>true</code>. This maps to the DASH
 *   <code>ReplacePresentation@startWithOffset</code> attribute, whose default
 *   is <code>false</code>.
 * @property {(?shaka.extern.UrlParamsFunction|undefined)} urlParams
 *   For DASH alternative MPD events, the URL parameters of the request
 *   (ISO/IEC 23009-1 Annex I). <code>uri</code> carries them with the values
 *   of an unknown player state; the player builds them again with the actual
 *   state when it requests the interstitial.
 */
shaka.ads.Interstitial;


/**
 * @typedef {{
 *   id: ?string,
 *   startTime: number,
 *   endTime: ?number,
 *   pre: boolean,
 *   post: boolean,
 *   canJump: boolean,
 *   timelineRange: boolean,
 *   playoutLimit: ?number,
 *   resolutionTimeOffset: (number|undefined),
 *   resolving: boolean,
 *   resolved: boolean,
 *   resolve: function(number,
 *       ?shaka.ads.PresentationSelector.Capabilities=):
 *       !Promise<!Array<shaka.ads.Interstitial>>,
 *   abort: function():!Promise,
 * }}
 *
 * @description
 * Interstitials whose media is only known once a document is fetched, such
 * as an HLS X-ASSET-LIST, which <code>resolve</code> fetches and parses for a
 * playback offset and the capabilities of the device.
 */
shaka.ads.DeferredInterstitial;


/**
 * The playback mode of interstitials whose media is already present in the
 * content.
 *
 * @const {string}
 * @noinline
 */
shaka.ads.Utils.EMBEDDED = 'embedded';

/**
 * The event name for when a sequence of ads has been loaded.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.ADS_LOADED = 'ads-loaded';

/**
 * The event name for when an ad has started playing.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_STARTED = 'ad-started';


/**
 * The event name for when an ad actually starts playback.
 *
 * This is fired when the ad's media element enters the 'playing' state,
 * indicating that playback has begun with media data available.
 *
 * Unlike AD_STARTED, which signals the intent to start an ad,
 * this event guarantees that the ad is truly rendering and advancing
 * its playhead.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_PLAYING = 'ad-playing';


/**
 * The event name for when an ad playhead crosses first quartile.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_FIRST_QUARTILE = 'ad-first-quartile';


/**
 * The event name for when an ad playhead crosses midpoint.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_MIDPOINT = 'ad-midpoint';


/**
 * The event name for when an ad playhead crosses third quartile.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_THIRD_QUARTILE = 'ad-third-quartile';


/**
 * The event name for when an ad has completed playing.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_COMPLETE = 'ad-complete';


/**
 * The event name for when an ad has finished playing
 * (played all the way through, was skipped, or was unable to proceed
 * due to an error).
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_STOPPED = 'ad-stopped';


/**
 * The event name for when an ad is skipped by the user..
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_SKIPPED = 'ad-skipped';


/**
 * The event name for when the ad volume has changed.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_VOLUME_CHANGED = 'ad-volume-changed';


/**
 * The event name for when the ad was muted.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_MUTED = 'ad-muted';


/**
 * The event name for when the ad was paused.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_PAUSED = 'ad-paused';


/**
 * The event name for when the ad was resumed after a pause.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_RESUMED = 'ad-resumed';


/**
 * The event name for when the ad's skip status changes
 * (usually it becomes skippable when it wasn't before).
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_SKIP_STATE_CHANGED = 'ad-skip-state-changed';


/**
 * The event name for when the ad's cue points (start/end markers)
 * have changed.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.CUEPOINTS_CHANGED = 'ad-cue-points-changed';


/**
 * The event name for when the native IMA ad manager object has
 * loaded and become available.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.IMA_AD_MANAGER_LOADED = 'ima-ad-manager-loaded';


/**
 * The event name for when the native IMA stream manager object has
 * loaded and become available.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.IMA_STREAM_MANAGER_LOADED = 'ima-stream-manager-loaded';


/**
 * The event name for when the ad was clicked.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_CLICKED = 'ad-clicked';


/**
 * The event name for when there is an update to the current ad's progress.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_PROGRESS = 'ad-progress';


/**
 * The event name for when the ad is buffering.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_BUFFERING = 'ad-buffering';


/**
 * The event name for when the ad's URL was hit.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_IMPRESSION = 'ad-impression';


/**
 * The event name for when the ad's duration changed.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_DURATION_CHANGED = 'ad-duration-changed';


/**
 * The event name for when the ad was closed by the user.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_CLOSED = 'ad-closed';


/**
 * The event name for when the ad data becomes available.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_LOADED = 'ad-loaded';


/**
 * The event name for when all the ads were completed.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.ALL_ADS_COMPLETED = 'all-ads-completed';


/**
 * The event name for when the ad changes from or to linear.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_LINEAR_CHANGED = 'ad-linear-changed';


/**
 * The event name for when the ad's metadata becomes available.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_METADATA = 'ad-metadata';


/**
 * The event name for when the ad display encountered a recoverable
 * error.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_RECOVERABLE_ERROR = 'ad-recoverable-error';

/**
 * The event name for when the ad manager dispatch errors.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_ERROR = 'ad-error';

/**
 * The event name for when the client side SDK signalled its readiness
 * to play a VPAID ad or an ad rule.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_BREAK_READY = 'ad-break-ready';

/**
 * The event name for when the ad manager starts an ad break.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_BREAK_STARTED = 'ad-break-started';

/**
 * The event name for when the ad manager ends an ad break.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_BREAK_ENDED = 'ad-break-ended';

/**
 * The event name for when the ad manager starts the preload of an interstitial.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_INTERSTITIAL_PRELOAD = 'ad-interstitial-preload';

/**
 * The event name for when the ad manager finish the preload of an interstitial.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_INTERSTITIAL_PRELOADED = 'ad-interstitial-preloaded';


/**
 * The event name for when the interaction callback for the ad was
 * triggered.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_INTERACTION = 'ad-interaction';


/**
 * The name of the event for when an ad requires the main content to be paused.
 * Fired when the platform does not support multiple media elements.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_CONTENT_PAUSE_REQUESTED = 'ad-content-pause-requested';


/**
 * The name of the event for when an ad requires the main content to be resumed.
 * Fired when the platform does not support multiple media elements.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_CONTENT_RESUME_REQUESTED = 'ad-content-resume-requested';


/**
 * The name of the event for when an ad requires the video of the main content
 * to be attached.
 *
 * @const {string}
 * @noinline
 * @export
 */
shaka.ads.Utils.AD_CONTENT_ATTACH_REQUESTED = 'ad-content-attach-requested';

