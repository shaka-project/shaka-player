/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.SvtaInterstitialParser');

goog.require('shaka.ads.LayoutRenderer');
goog.require('shaka.ads.Utils');
goog.require('shaka.log');
goog.require('shaka.net.NetworkingEngine');
goog.require('shaka.util.StringUtils');
goog.require('shaka.util.TXml');
goog.require('shaka.util.URL');
goog.require('shaka.util.Uint8ArrayUtils');
goog.requireType('shaka.ads.PresentationSelector');


/** Parses SVTA2053 version 2 creative signaling, without loading resources. */
shaka.ads.SvtaInterstitialParser = class {
  /**
   * @param {shaka.extern.HLSMetadata} metadata
   * @return {boolean}
   */
  static isValidMetadata(metadata) {
    return metadata.values.some((value) =>
      value.key == shaka.ads.SvtaInterstitialParser.KEY_);
  }

  /**
   * @param {shaka.extern.TimelineRegionInfo} region
   * @return {boolean}
   */
  static isValidRegion(region) {
    return !!region.eventNode &&
        (region.schemeIdUri ==
            'urn:svta:advertising-wg:ad-creative-signaling' ||
        region.schemeIdUri == 'urn:svta:advertising-wg:ad-id-signaling');
  }

  /**
   * @param {shaka.extern.HLSMetadata} metadata
   * @param {?shaka.net.NetworkingEngine=} networkingEngine Used to resolve
   *   remote pod slots. Without it, pods with remote slots are ignored.
   * @return {!shaka.ads.SvtaInterstitialParser.Result}
   */
  static parseMetadata(metadata, networkingEngine = null) {
    const id = metadata.values.find((value) => value.key == 'ID');
    return shaka.ads.SvtaInterstitialParser.parseInterstitials(
        shaka.ads.SvtaInterstitialParser.decodeMetadata(metadata),
        metadata.startTime, id ? String(id.data) : 'hls_' + metadata.startTime,
        networkingEngine);
  }

  /**
   * @param {shaka.extern.HLSMetadata} metadata
   * @return {*} The decoded signaling, or null if there is none.
   */
  static decodeMetadata(metadata) {
    const frame = metadata.values.find((value) =>
      value.key == shaka.ads.SvtaInterstitialParser.KEY_);
    try {
      return JSON.parse(shaka.util.StringUtils.fromUTF8(
          shaka.util.Uint8ArrayUtils.fromBase64(
              /** @type {string} */ (frame.data))));
    } catch (error) {
      shaka.log.warning('Invalid SVTA HLS signaling', error);
      return null;
    }
  }

  /**
   * @param {shaka.extern.TimelineRegionInfo} region
   * @param {?shaka.net.NetworkingEngine=} networkingEngine Used to resolve
   *   remote pod slots. Without it, pods with remote slots are ignored.
   * @param {string=} baseUri The URI of the manifest, which relative URIs of
   *   the signaling are resolved against.
   * @return {!shaka.ads.SvtaInterstitialParser.Result}
   */
  static parseRegion(region, networkingEngine = null, baseUri = '') {
    const Parser = shaka.ads.SvtaInterstitialParser;
    if (!region.eventNode || !Parser.isValidRegion(region)) {
      return {interstitials: [], deferred: [], pods: []};
    }
    try {
      const envelope = JSON.parse(
          shaka.util.TXml.getTextContents(region.eventNode) || 'null');
      // Concurrent presentations are carried in this scheme (SVTA2053-3,
      // 6.7), in DASH and in MoQ.
      return Parser.parseInterstitials(envelope, region.startTime,
          region.id || 'dash_' + region.startTime, networkingEngine,
          /* concurrent= */ true, baseUri);
    } catch (error) {
      shaka.log.warning('Invalid SVTA DASH signaling', error);
      return {interstitials: [], deferred: [], pods: []};
    }
  }

  /**
   * Validates an envelope before any of its payload is used. The version is
   * not checked, so earlier signaling without version, envelope type, slot
   * type or identifiers is accepted.
   *
   * @param {*} data
   * @param {string=} expectedType
   * @param {boolean=} concurrent Whether the carriage of the envelope
   *   presents concurrent presentations (SVTA2053-3, 5.3). Otherwise slots
   *   with layout options are not accepted, as their feature is unsupported.
   * @return {?shaka.extern.AdCreativeSignaling.CarriageEnvelope}
   */
  static parseEnvelope(data, expectedType = '', concurrent = false) {
    const Parser = shaka.ads.SvtaInterstitialParser;
    if (!data || typeof data != 'object' ||
        !Array.isArray(data['payload']) || !data['payload'].length) {
      return null;
    }
    // Without a type, the payload is what the caller expects (slots for
    // carriage, the requested field for remote responses).
    const type = data['type'] || expectedType || 'slot';
    if (expectedType && type != expectedType) {
      return null;
    }
    const features = data['features'] || {};
    for (const key in features) {
      if (features[key] && key != 'remoteFields' &&
          (key != 'concurrentPresentation' || !concurrent)) {
        shaka.log.warning('Unsupported SVTA feature', key);
        return null;
      }
    }
    const remoteFields = !!features['remoteFields'];
    const validators = {
      'slot': (value) => Parser.isSlot_(value, remoteFields, !!concurrent),
      'pod': (value) => Parser.isPod_(value, remoteFields, !!concurrent),
      'trackingEvent': (value) => Parser.isTrackingEvent_(value),
    };
    const validate = validators[type];
    const payload = /** @type {!Array<*>} */ (data['payload']);
    if (!validate || !payload.every(validate)) {
      return null;
    }
    return /** @type {!shaka.extern.AdCreativeSignaling.CarriageEnvelope} */ (
      data);
  }

  /**
   * @param {*} data
   * @param {number} anchor
   * @param {string} id
   * @param {?shaka.net.NetworkingEngine=} networkingEngine Used to resolve
   *   remote pod slots. Without it, pods with remote slots are ignored.
   * @param {boolean=} concurrent Whether the carriage presents concurrent
   *   presentations.
   * @param {string=} baseUri What relative URIs of the signaling are resolved
   *   against.
   * @return {!shaka.ads.SvtaInterstitialParser.Result}
   */
  static parseInterstitials(data, anchor, id, networkingEngine = null,
      concurrent = false, baseUri = '') {
    const Parser = shaka.ads.SvtaInterstitialParser;
    /** @type {!shaka.ads.SvtaInterstitialParser.Result} */
    const result = {interstitials: [], deferred: [], pods: []};
    const envelope = Parser.parseEnvelope(data, '', concurrent);
    if (!envelope || !Number.isFinite(anchor)) {
      return result;
    }
    // The carriage of a concurrent presentation (SVTA2053-3, 6.7) declares
    // its feature, and places its pods with the cue of the envelope.
    const placement = {
      concurrent: !!(concurrent && envelope.features &&
          envelope.features.concurrentPresentation),
      pre: false,
      post: false,
      once: false,
    };
    if (placement.concurrent) {
      const cue = /** @type {!Object} */ (data)['cue'];
      if (cue != null) {
        if (!Parser.isNonEmptyArray_(cue, (value) =>
          ['PRE', 'POST', 'ONCE'].includes(/** @type {?} */ (value))) ||
            (cue.includes('PRE') && cue.includes('POST'))) {
          shaka.log.warning('Invalid SVTA cue', cue);
          return result;
        }
        placement.pre = cue.includes('PRE');
        placement.post = cue.includes('POST');
        placement.once = cue.includes('ONCE');
      }
    }
    for (const item of envelope.payload) {
      Parser.resolveUris_(/** @type {!Object} */ (item), baseUri);
    }
    const interstitials = result.interstitials;
    const type = envelope.type || 'slot';
    if (type == 'slot') {
      const slots = /** @type {!Array<shaka.extern.AdCreativeSignaling.Slot>} */
        (envelope.payload);
      interstitials.push(...Parser.createInterstitials_(
          Parser.resolvePod(null, slots, anchor, id), placement));
    } else if (type == 'pod') {
      const pods = /** @type {!Array<shaka.extern.AdCreativeSignaling.Pod>} */
        (envelope.payload);
      for (let i = 0; i < pods.length; i++) {
        const pod = pods[i];
        const podId = id + '_pod_' + i;
        const start = anchor + (pod.start || 0);
        if (pod.$remote && pod.$remote.slots) {
          // A pod with remote slots is not playable until they are resolved,
          // which the manager schedules like any other deferred resource.
          if (networkingEngine) {
            result.deferred.push(Parser.createDeferredPod_(
                pod, start, podId, networkingEngine, concurrent, placement));
          }
        } else if (!pod.slots.length) {
          // The slots of the pod are carried separately (SVTA2053 section
          // 5.2.2), so they are linked to it once both are known.
          result.pods.push({id: podId, pod, startTime: start,
            endTime: start + pod.duration});
        } else if (Parser.canPlace_(pod.slots, placement)) {
          interstitials.push(...Parser.createInterstitials_(
              Parser.resolvePod(pod, pod.slots, start, podId), placement));
        }
      }
    }
    return result;
  }

  /**
   * @param {!shaka.extern.AdCreativeSignaling.Pod} pod
   * @param {number} startTime
   * @param {string} id
   * @param {!shaka.net.NetworkingEngine} networkingEngine
   * @param {boolean} concurrent
   * @param {shaka.ads.SvtaInterstitialParser.Placement_} placement
   * @return {!shaka.ads.DeferredInterstitial}
   * @private
   */
  static createDeferredPod_(pod, startTime, id, networkingEngine,
      concurrent, placement) {
    const Parser = shaka.ads.SvtaInterstitialParser;
    const uri = /** @type {string} */ (pod.$remote.slots);
    return shaka.ads.Utils.createDeferredInterstitial({
      id,
      startTime,
      endTime: startTime + pod.duration,
      pre: placement.pre,
      post: placement.post,
      canJump: true,
      timelineRange: true,
      playoutLimit: null,
    }, networkingEngine, (offset, capabilities) =>
      // The capabilities of the device are sent with the request for the
      // slots of a concurrent presentation (SVTA2053-3, 6.7.4).
      placement.concurrent ? Parser.withCapabilities(uri, capabilities) : uri,
    (data, responseUri) => {
      const envelope = Parser.parseEnvelope(data, 'slot', concurrent);
      if (!envelope) {
        throw new Error('Invalid SVTA remote slots');
      }
      // Remote slots replace the inline ones.
      const slots =
      /** @type {!Array<!shaka.extern.AdCreativeSignaling.Slot>} */ (
          envelope.payload);
      for (const slot of slots) {
        Parser.resolveUris_(slot, responseUri);
      }
      if (!Parser.canPlace_(slots, placement)) {
        return [];
      }
      const $remote = {tracking: pod.$remote.tracking};
      const resolved = /** @type {!shaka.extern.AdCreativeSignaling.Pod} */ (
        Object.assign({}, pod, {slots, $remote}));
      return Parser.createInterstitials_(
          Parser.resolvePod(resolved, slots, startTime, id), placement);
    });
  }

  /**
   * Appends the capabilities of the device to a request for signaling, so
   * that what is answered can be presented (SVTA2053-3, 5.3.3).
   *
   * @param {string} uri
   * @param {?shaka.ads.PresentationSelector.Capabilities} capabilities
   * @return {string}
   */
  static withCapabilities(uri, capabilities) {
    if (!capabilities) {
      return uri;
    }
    const params = new Map()
        .set('sgai-video-decoders', String(capabilities.concurrentVideo))
        .set('sgai-image-over-video', capabilities.concurrentImage ? '1' : '0');
    try {
      return shaka.util.URL.appendParams(uri, params);
    } catch (error) {
      // A relative URI, which has no base to be resolved against.
      return uri;
    }
  }

  /**
   * Whether the slots of a pod of a concurrent presentation are one behind
   * the other, without gaps or overlaps (SVTA2053-3, 6.7.3). Slots carried
   * otherwise are placed by their start.
   *
   * @param {!Array<!shaka.extern.AdCreativeSignaling.Slot>} slots
   * @param {shaka.ads.SvtaInterstitialParser.Placement_} placement
   * @return {boolean}
   * @private
   */
  static canPlace_(slots, placement) {
    if (!placement.concurrent) {
      return true;
    }
    let end = 0;
    for (const slot of slots) {
      if (Math.abs(slot.start - end) > 0.001) {
        shaka.log.warning('SVTA slots with a gap or an overlap', slots);
        return false;
      }
      end = slot.start + slot.duration;
    }
    return true;
  }

  /**
   * Resolves the relative URIs of a pod or of a slot, and of the slots of a
   * pod, against the URI of what carries them (SVTA2053-3, 6.7.4).
   *
   * @param {!Object} item
   * @param {string} baseUri
   * @private
   */
  static resolveUris_(item, baseUri) {
    if (!baseUri) {
      return;
    }
    const Parser = shaka.ads.SvtaInterstitialParser;
    /**
     * @param {*} uri
     * @return {*}
     */
    const resolve = (uri) => {
      if (typeof uri != 'string' || !uri) {
        return uri;
      }
      try {
        // The base itself may be relative to the page, like the URI of a
        // manifest loaded from it.
        return shaka.util.URL.resolve(
            shaka.util.URL.resolve(window.location.href, baseUri), uri);
      } catch (error) {
        return uri;
      }
    };
    const remote = item['$remote'];
    if (remote) {
      for (const key in remote) {
        remote[key] = resolve(remote[key]);
      }
    }
    for (const event of item['tracking'] || []) {
      event['urls'] = (event['urls'] || []).map(resolve);
    }
    for (const slot of item['slots'] || []) {
      Parser.resolveUris_(slot, baseUri);
    }
    for (const media of item['media'] || []) {
      media['uri'] = resolve(media['uri']);
    }
    for (const option of item['layoutOptions'] || []) {
      for (const asset of option['layout']['assets']) {
        asset['uri'] = resolve(asset['uri']);
      }
    }
    if (item['clickThrough']) {
      item['clickThrough'] = resolve(item['clickThrough']);
    }
  }

  /**
   * Places the slots of a pod in it. This is the first phase of parsing,
   * shared by every carriage of slots (a payload of slots, a pod with its
   * slots, the remote slots of a pod and the assets of an ASSET-LIST), before
   * the slots are turned into interstitials or decorate them.
   *
   * @param {?shaka.extern.AdCreativeSignaling.Pod} pod The pod, or null for
   *   slots carried without one.
   * @param {!Array<?shaka.extern.AdCreativeSignaling.Slot>} slots The slots,
   *   in the order they are carried. A null entry is a position that carries
   *   no slot, like an asset of an ASSET-LIST without signaling.
   * @param {number} startTime The start of the pod in the presentation
   *   timeline.
   * @param {string} id Identifies the pod across manifest updates, unless
   *   the pod carries an id of its own.
   * @return {!shaka.ads.SvtaInterstitialParser.ParsedPod}
   */
  static resolvePod(pod, slots, startTime, id) {
    // The ids of a pod and of its slots are the same each time they are
    // signaled (SVTA2053-3, 5.2.1), wherever the signaling is carried, so
    // they identify them better than where they are carried.
    if (pod && pod.id != null) {
      id = 'svta_pod_' + pod.id;
    }
    /** @type {!Array<!shaka.ads.SvtaInterstitialParser.ParsedSlot>} */
    const parsed = [];
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (slot) {
        let slotId = id + '_slot_' + i;
        if (slot.id != null) {
          // A slot id is unique within its pod.
          slotId = (pod ? id + '_slot_' : 'svta_slot_') + slot.id;
        }
        parsed.push({
          id: slotId,
          index: i,
          slot,
          podPosition: parsed.length + 1,
        });
      }
    }
    return {
      id,
      pod,
      startTime,
      slots: parsed,
    };
  }

  /**
   * Reads the signaling of an ASSET-LIST: the pod at its top level and the
   * slot of each of its assets. The assets must have been validated.
   *
   * @param {!Object} data The ASSET-LIST.
   * @param {number} startTime The start of the interstitial in the
   *   presentation timeline.
   * @param {string} id Identifies the interstitial.
   * @return {!shaka.ads.SvtaInterstitialParser.ParsedPod} The pod, whose
   *   slots are indexed by the position of their asset.
   */
  static parseAssetList(data, startTime, id) {
    const Parser = shaka.ads.SvtaInterstitialParser;
    const podEnvelope = Parser.parseEnvelope(data[Parser.KEY_], 'pod');
    const pod = podEnvelope ?
        /** @type {!shaka.extern.AdCreativeSignaling.Pod} */
        (podEnvelope.payload[0]) : null;
    const assets = /** @type {!Array<!Object>} */ (data['ASSETS']);
    const slots = assets.map((asset) => {
      // An asset carries a single slot.
      const envelope = Parser.parseEnvelope(asset[Parser.KEY_], 'slot');
      return envelope && envelope.payload.length == 1 ?
          /** @type {!shaka.extern.AdCreativeSignaling.Slot} */ (
            envelope.payload[0]) : null;
    });
    return Parser.resolvePod(pod, slots, startTime, id);
  }

  /**
   * Turns the slots of a pod into interstitials: embedded in the primary
   * content, or presented with it when they are concurrent.
   *
   * @param {!shaka.ads.SvtaInterstitialParser.ParsedPod} pod
   * @param {shaka.ads.SvtaInterstitialParser.Placement_} placement
   * @return {!Array<!shaka.ads.Interstitial>}
   * @private
   */
  static createInterstitials_(pod, placement) {
    const interstitials = [];
    for (const slot of pod.slots) {
      const interstitial = shaka.ads.SvtaInterstitialParser.makeInterstitial_(
          slot, pod, placement);
      if (interstitial) {
        interstitials.push(interstitial);
      }
    }
    return interstitials;
  }

  /**
   * The interstitial of an asset of an ASSET-LIST of the HLS concurrent
   * interstitial class (SVTA2053-3, 6.6): the slot its envelope carries,
   * presented with its layout options, or else the URI of the asset as a
   * linear default. Null if it has neither.
   *
   * @param {*} data The X-AD-CREATIVE-SIGNALING envelope of the asset.
   * @param {?string} uri The URI of the asset, resolved.
   * @param {number} startTime The start of the asset in the presentation
   *   timeline.
   * @param {number} duration The duration of the asset.
   * @param {string} id Identifies the asset.
   * @param {string} groupId Identifies the range of the asset.
   * @param {string} baseUri The URI of the ASSET-LIST.
   * @return {?shaka.ads.Interstitial}
   */
  static parseConcurrentAsset(data, uri, startTime, duration, id, groupId,
      baseUri) {
    const Parser = shaka.ads.SvtaInterstitialParser;
    /** @type {shaka.ads.SvtaInterstitialParser.Placement_} */
    const placement = {concurrent: true, pre: false, post: false, once: false};
    const linearDefault = uri ? {uri, type: ''} : null;
    const envelope = data == null ? null :
        Parser.parseEnvelope(data, 'slot', /* concurrent= */ true);
    if (envelope && envelope.payload.length == 1) {
      const slot = /** @type {!shaka.extern.AdCreativeSignaling.Slot} */ (
        envelope.payload[0]);
      Parser.resolveUris_(slot, baseUri);
      // An asset carries a single slot, placed within the asset.
      const pod = Parser.resolvePod(null, [slot], startTime, groupId);
      pod.slots[0].id = id;
      return Parser.makeInterstitial_(pod.slots[0], pod, placement,
          linearDefault);
    }
    if (data != null) {
      shaka.log.warning('Invalid SVTA concurrent signaling', data);
    }
    if (!linearDefault || !duration) {
      return null;
    }
    // Without a slot that can be presented, the asset is presented full
    // frame, while the primary content keeps playing underneath
    // (SVTA2053-3, 6.6.4).
    return shaka.ads.Utils.createInterstitial({
      id,
      groupId,
      startTime,
      endTime: startTime + duration,
      playoutLimit: duration,
      resumeOffset: duration,
      layouts: Parser.toLayouts([], uri, null),
    });
  }

  /**
   * Attaches validated slot metadata to media identified by another format,
   * if the signaling describes a single slot. SVTA does not supply the URI or
   * change stitching decisions.
   *
   * @param {!shaka.ads.Interstitial} interstitial
   * @param {*} data
   * @param {?shaka.extern.AdCreativeSignaling.Pod=} pod
   */
  static decorateInterstitial(interstitial, data, pod = null) {
    const Parser = shaka.ads.SvtaInterstitialParser;
    const envelope = Parser.parseEnvelope(data, 'slot');
    if (!envelope || envelope.payload.length != 1) {
      return;
    }
    shaka.ads.SvtaInterstitialParser.decorateWithSlot(interstitial,
        /** @type {!shaka.extern.AdCreativeSignaling.Slot} */ (
          envelope.payload[0]), pod);
  }

  /**
   * Attaches a validated slot to media identified by another format, like
   * decorateInterstitial().
   *
   * @param {!shaka.ads.Interstitial} interstitial
   * @param {!shaka.extern.AdCreativeSignaling.Slot} slot
   * @param {?shaka.extern.AdCreativeSignaling.Pod=} pod
   */
  static decorateWithSlot(interstitial, slot, pod = null) {
    interstitial.adCreativeSignaling = slot;
    interstitial.pod = pod;
    interstitial.podOffset = slot.start;
    interstitial.clickThroughUrl = slot.clickThrough || null;
    if (slot.skipOffset != null && interstitial.isSkippable) {
      interstitial.skipOffset = slot.skipOffset;
    }
  }

  /**
   * Attaches a slot placed in its pod to media identified by another format,
   * like decorateWithSlot(), along with its position in the pod.
   *
   * @param {!shaka.ads.Interstitial} interstitial
   * @param {!shaka.ads.SvtaInterstitialParser.ParsedSlot} slot
   * @param {!shaka.ads.SvtaInterstitialParser.ParsedPod} pod
   */
  static decorateWithParsedSlot(interstitial, slot, pod) {
    shaka.ads.SvtaInterstitialParser.decorateWithSlot(
        interstitial, slot.slot, pod.pod);
    interstitial.podSize = pod.slots.length;
    interstitial.podPosition = slot.podPosition;
  }

  /**
   * The layouts of the layout options of a concurrent presentation, followed
   * by the layout of its linear default, if it has media, which is presented
   * over the whole container.
   *
   * @param {!Array<!shaka.extern.AdCreativeSignaling.LayoutOption>} options
   * @param {?string|undefined} uri The URI of the linear default.
   * @param {?string|undefined} mimeType The MIME type of the linear default.
   * @return {!Array<!shaka.ads.LayoutRenderer.Layout>}
   */
  static toLayouts(options, uri, mimeType) {
    const layouts = options.map((option) =>
      shaka.ads.SvtaInterstitialParser.fromLayoutControl_(option.layout));
    if (uri) {
      layouts.push(shaka.ads.LayoutRenderer.createLayout(/* linear= */ true, {
        uri,
        mimeType: mimeType || null,
      }));
    }
    return layouts;
  }

  /**
   * Converts the layout of a concurrent presentation (SVTA2053-3, 4.4.7,
   * 4.4.8) into a layout placed within the picture of the primary content.
   * Missing and invalid values take the defaults of the specification.
   *
   * @param {shaka.extern.AdCreativeSignaling.LayoutControl} layout
   * @return {!shaka.ads.LayoutRenderer.Layout}
   * @private
   */
  static fromLayoutControl_(layout) {
    const LayoutRenderer = shaka.ads.LayoutRenderer;
    /** @type {shaka.extern.AdCreativeSignaling.AssetLayout} */
    const primary = layout.primaryContent || {};
    /**
     * @param {*} value
     * @return {?shaka.ads.LayoutRenderer.Viewport}
     */
    const viewport = (value) => typeof value == 'string' ?
        LayoutRenderer.parseViewport(value) : null;
    /**
     * @param {*} value
     * @param {number} fallback
     * @return {number}
     */
    const number = (value, fallback) =>
      typeof value == 'number' && value >= 0 ? value : fallback;
    return {
      linear: false,
      area: LayoutRenderer.Area.PICTURE,
      primary: {
        // Without a layout, the primary content keeps the whole area.
        viewport: viewport(primary.viewport),
        zDepth: number(primary.zDepth, 0),
      },
      assets: layout.assets.map((asset, i) => ({
        uri: asset.uri || null,
        mimeType: asset.type || null,
        // An invalid viewport is the whole Player area, as SVTA2053-3 4.2.3
        // recommends.
        viewport: viewport(asset.viewport) || LayoutRenderer.FULL_VIEWPORT,
        width: 0,
        height: 0,
        // Without a zDepth, the assets are stacked over the primary content
        // in the order they are listed.
        zDepth: number(asset.zDepth, i + 1),
        fit: asset.fit == 'scaleDown' ?
            LayoutRenderer.Fit.SCALE_DOWN : LayoutRenderer.Fit.CONTAIN,
        // Without a volume, an asset is muted.
        volume: Math.min(number(asset.volume, 0), 100),
        background: null,
      })),
    };
  }

  /**
   * @param {!shaka.ads.SvtaInterstitialParser.ParsedSlot} parsed
   * @param {!shaka.ads.SvtaInterstitialParser.ParsedPod} pod
   * @param {shaka.ads.SvtaInterstitialParser.Placement_} placement
   * @param {?{uri: string, type: string}=} linearDefault
   *   The media presented when no layout option can be, if it is not the
   *   media of the slot.
   * @return {?shaka.ads.Interstitial} Null when the slot is skipped.
   * @private
   */
  static makeInterstitial_(parsed, pod, placement, linearDefault) {
    const slot = parsed.slot;
    let options = slot.layoutOptions;
    const fields = {
      id: parsed.id,
      groupId: pod.id,
      isSkippable: slot.skipOffset != null,
      skipOffset: slot.skipOffset ?? null,
      clickThroughUrl: slot.clickThrough || null,
      adCreativeSignaling: slot,
      pod: pod.pod,
      podOffset: slot.start,
      podSize: pod.slots.length,
      podPosition: parsed.podPosition,
    };
    let startTime = pod.startTime + slot.start;
    if (!options && !placement.concurrent) {
      // A linear slot is embedded.
      return shaka.ads.Utils.createInterstitial(Object.assign(fields, {
        startTime,
        endTime: startTime + slot.duration,
        playbackMode: shaka.ads.Utils.EMBEDDED,
        timelineRange: true,
      }));
    }
    // A concurrent slot is presented over the primary content, which keeps
    // playing, for its duration (SVTA2053-3, 5.3.1). Its media is chosen
    // among its options when it is presented. The linear default of a slot
    // is the first media reference with a URI (SVTA2053-3, 6.7.2), and a
    // slot of a concurrent presentation without options is presented through
    // it, as a linear ad.
    if (linearDefault === undefined) {
      linearDefault = (slot.media || []).find((ref) => !!ref.uri) || null;
    }
    let endTime = startTime + slot.duration;
    // When the linear default is presented, the primary content keeps
    // playing, so it resumes at the end of the window.
    let resumeOffset = slot.duration;
    if (placement.pre) {
      // From where playback starts, whatever the start of the window, one
      // slot after the other (SVTA2053-3, 6.7.6).
      startTime = 0;
      endTime = null;
    } else if (placement.post) {
      // There is no primary content to present it over, so only the linear
      // defaults are presented, in order.
      options = null;
      startTime = pod.startTime;
      endTime = null;
      resumeOffset = null;
    }
    const layouts = shaka.ads.SvtaInterstitialParser.toLayouts(options || [],
        linearDefault && linearDefault.uri,
        linearDefault && linearDefault.type);
    if (!layouts.length) {
      // With nothing to present, the slot is skipped (SVTA2053-3, 6.7.5).
      return null;
    }
    return shaka.ads.Utils.createInterstitial(Object.assign(fields, {
      startTime,
      endTime,
      playoutLimit: slot.duration,
      resumeOffset,
      layouts,
      layoutOptions: options || undefined,
      pre: placement.pre,
      post: placement.post,
      once: placement.once,
    }));
  }

  /**
   * @param {?Object} value
   * @param {boolean} remoteFields
   * @param {boolean} concurrent Whether layout options are accepted.
   * @return {boolean}
   * @private
   */
  static isSlot_(value, remoteFields, concurrent) {
    const Parser = shaka.ads.SvtaInterstitialParser;
    // Only what playback and measurement use is validated. Verifications
    // are not used.
    const type = value && value['type'];
    const layoutOptions = value && value['layoutOptions'];
    const valid = !!value &&
        (layoutOptions == null ?
            type == null || type == 'linear' :
            concurrent &&
            Parser.isNonEmptyArray_(layoutOptions, Parser.isLayoutOption_)) &&
        (value['id'] == null || typeof value['id'] == 'string') &&
        Parser.isArray_(value['media'], Parser.isMediaReference_) &&
        Parser.isTime_(value['start']) && value['duration'] > 0 &&
        Parser.isTime_(value['duration']) &&
        Parser.isArray_(value['identifiers'], (id) => !!id) &&
        (value['skipOffset'] == null || Parser.isTime_(value['skipOffset'])) &&
        (value['clickThrough'] == null ||
          typeof value['clickThrough'] == 'string') &&
        Parser.isArray_(value['tracking'], Parser.isTrackingEvent_) &&
        Parser.isRemote_(value['$remote'], remoteFields);
    if (valid) {
      // Defaults to an empty array, so users of the slot need no checks.
      value['identifiers'] = value['identifiers'] || [];
    }
    return valid;
  }

  /**
   * @param {?Object} value
   * @param {boolean} remoteFields
   * @param {boolean} concurrent Whether layout options are accepted.
   * @return {boolean}
   * @private
   */
  static isPod_(value, remoteFields, concurrent) {
    const Parser = shaka.ads.SvtaInterstitialParser;
    const valid = !!value && value['duration'] > 0 &&
        (value['id'] == null || typeof value['id'] == 'string') &&
        Parser.isTime_(value['duration']) &&
        (value['start'] == null || Parser.isTime_(value['start'])) &&
        Parser.isArray_(value['slots'], (slot) =>
          Parser.isSlot_(slot, remoteFields, concurrent)) &&
        Parser.isArray_(value['tracking'], Parser.isTrackingEvent_) &&
        Parser.isRemote_(value['$remote'], remoteFields);
    if (valid) {
      // Defaults to an empty array, so users of the pod need no checks.
      // Remote slots, if any, are resolved later.
      value['slots'] = value['slots'] || [];
    }
    return valid;
  }

  /**
   * @param {?Object} value
   * @return {boolean}
   * @private
   */
  static isMediaReference_(value) {
    return !!value && typeof value['uri'] == 'string' &&
        (value['type'] == null || typeof value['type'] == 'string');
  }

  /**
   * Only what is needed to present a layout option is validated: other
   * values take their defaults when it is converted.
   *
   * @param {?Object} value
   * @return {boolean}
   * @private
   */
  static isLayoutOption_(value) {
    const layout = value && value['layout'];
    return !!layout && shaka.ads.SvtaInterstitialParser.isNonEmptyArray_(
        layout['assets'], (asset) => !!asset &&
            typeof asset['uri'] == 'string' &&
            typeof asset['type'] == 'string');
  }

  /**
   * @param {?Object} value
   * @return {boolean}
   * @private
   */
  static isTrackingEvent_(value) {
    return !!value && typeof value['type'] == 'string' &&
        shaka.ads.SvtaInterstitialParser.isArray_(value['urls'],
            (url) => typeof url == 'string') &&
        (value['offset'] == null ||
          shaka.ads.SvtaInterstitialParser.isTime_(value['offset']));
  }

  /**
   * Remote fields are URLs, only allowed when the envelope declares them.
   *
   * @param {?Object} value
   * @param {boolean} enabled
   * @return {boolean}
   * @private
   */
  static isRemote_(value, enabled) {
    return value == null || (enabled && typeof value == 'object' &&
        Object.keys(value).every((key) => typeof value[key] == 'string'));
  }

  /**
   * @param {*} value
   * @return {boolean}
   * @private
   */
  static isTime_(value) {
    return typeof value == 'number' && Number.isFinite(value) && value >= 0;
  }

  /**
   * Whether an optional array is valid: missing, or with every element
   * valid. An empty array is valid.
   *
   * @param {*} value
   * @param {function(?Object):boolean} validate
   * @return {boolean}
   * @private
   */
  static isArray_(value, validate) {
    return value == null || (Array.isArray(value) && value.every(validate));
  }

  /**
   * Whether a required array is valid: present, with at least one element,
   * and with every element valid.
   *
   * @param {*} value
   * @param {function(?Object):boolean} validate
   * @return {boolean}
   * @private
   */
  static isNonEmptyArray_(value, validate) {
    return Array.isArray(value) && value.length > 0 && value.every(validate);
  }
};


/**
 * The HLS attribute, and asset list field, that carries the signaling.
 *
 * @const {string}
 * @noinline
 * @private
 */
shaka.ads.SvtaInterstitialParser.KEY_ = 'X-AD-CREATIVE-SIGNALING';

/**
 * @typedef {{
 *   interstitials: !Array<shaka.ads.Interstitial>,
 *   deferred: !Array<!shaka.ads.DeferredInterstitial>,
 *   pods: !Array<!shaka.ads.SvtaInterstitialParser.StandalonePod>,
 * }}
 *
 * @property {!Array<shaka.ads.Interstitial>} interstitials
 *   Interstitials ready to be scheduled.
 * @property {!Array<!shaka.ads.DeferredInterstitial>} deferred
 *   Pods whose slots must be resolved before they can be scheduled.
 * @property {!Array<!shaka.ads.SvtaInterstitialParser.StandalonePod>} pods
 *   Pods whose slots are carried separately.
 */
shaka.ads.SvtaInterstitialParser.Result;

/**
 * @typedef {{
 *   id: string,
 *   pod: !shaka.extern.AdCreativeSignaling.Pod,
 *   startTime: number,
 *   endTime: number,
 * }}
 *
 * @property {string} id
 *   Identifies the pod across manifest updates.
 * @property {!shaka.extern.AdCreativeSignaling.Pod} pod
 * @property {number} startTime
 *   The pod start in the presentation timeline.
 * @property {number} endTime
 *   The pod end in the presentation timeline.
 */
shaka.ads.SvtaInterstitialParser.StandalonePod;


/**
 * A pod with its slots placed in it.
 *
 * @typedef {{
 *   id: string,
 *   pod: ?shaka.extern.AdCreativeSignaling.Pod,
 *   startTime: number,
 *   slots: !Array<!shaka.ads.SvtaInterstitialParser.ParsedSlot>,
 * }}
 *
 * @property {string} id
 *   Identifies the pod across manifest updates.
 * @property {?shaka.extern.AdCreativeSignaling.Pod} pod
 *   The pod, or null for slots carried without one.
 * @property {number} startTime
 *   The pod start in the presentation timeline.
 * @property {!Array<!shaka.ads.SvtaInterstitialParser.ParsedSlot>} slots
 *   The slots of the pod, in order.
 */
shaka.ads.SvtaInterstitialParser.ParsedPod;

/**
 * A slot placed in its pod.
 *
 * @typedef {{
 *   id: string,
 *   index: number,
 *   slot: !shaka.extern.AdCreativeSignaling.Slot,
 *   podPosition: number,
 * }}
 *
 * @property {string} id
 *   Identifies the slot across manifest updates.
 * @property {number} index
 *   The position of the slot in what carries it: its payload, its pod, or
 *   the ASSETS of an ASSET-LIST.
 * @property {!shaka.extern.AdCreativeSignaling.Slot} slot
 * @property {number} podPosition
 *   The position of the slot among the slots of its pod, starting at 1.
 */
shaka.ads.SvtaInterstitialParser.ParsedSlot;


/**
 * How the slots of a carriage are placed.
 *
 * @typedef {{
 *   concurrent: boolean,
 *   pre: boolean,
 *   post: boolean,
 *   once: boolean,
 * }}
 *
 * @property {boolean} concurrent
 *   Whether the carriage is that of a concurrent presentation (SVTA2053-3,
 *   6.6, 6.7), whose slots without layout options are presented through
 *   their media.
 * @property {boolean} pre
 *   Whether the slots are presented from where playback starts.
 * @property {boolean} post
 *   Whether the slots are presented after the primary content.
 * @property {boolean} once
 *   Whether the slots are presented only the first time.
 * @private
 */
shaka.ads.SvtaInterstitialParser.Placement_;
