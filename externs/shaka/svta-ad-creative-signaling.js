/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @fileoverview Externs for SVTA Ad Creative Signaling
 *
 * @externs
 */

/* eslint-disable @stylistic/max-len */

shaka.extern.AdCreativeSignaling = {};

/**
 * @typedef {{
 *   version: (number|undefined),
 *   type: (string|undefined),
 *   payload: !Array<!(shaka.extern.AdCreativeSignaling.Slot|shaka.extern.AdCreativeSignaling.Pod|shaka.extern.AdCreativeSignaling.TrackingEvent|shaka.extern.AdCreativeSignaling.Verification)>,
 *   features: (!{
 *     remoteFields: (boolean|undefined),
 *     concurrentPresentation: (boolean|undefined),
 *   }|undefined)
 * }}
 */
shaka.extern.AdCreativeSignaling.CarriageEnvelope;

/**
 * @typedef {{
 *   id: (string|undefined),
 *   type: (string|undefined),
 *   start: number,
 *   duration: number,
 *   media: (!Array<!shaka.extern.AdCreativeSignaling.MediaReference>|undefined),
 *   identifiers: !Array<!shaka.extern.AdCreativeSignaling.AdIdentifier>,
 *   tracking: (!Array<!shaka.extern.AdCreativeSignaling.TrackingEvent>|undefined),
 *   verifications: (!Array<!shaka.extern.AdCreativeSignaling.Verification>|undefined),
 *   skipOffset: (number|undefined),
 *   clickThrough: (string|undefined),
 *   layoutOptions: (!Array<!shaka.extern.AdCreativeSignaling.LayoutOption>|undefined),
 *   $remote: (!shaka.extern.AdCreativeSignaling.RemoteFields|undefined)
 * }}
 */
shaka.extern.AdCreativeSignaling.Slot;

/**
 * @typedef {{
 *   id: (string|undefined),
 *   start: (number|undefined),
 *   duration: number,
 *   slots: !Array<!shaka.extern.AdCreativeSignaling.Slot>,
 *   tracking: (!Array<!shaka.extern.AdCreativeSignaling.TrackingEvent>|undefined),
 *   $remote: (!shaka.extern.AdCreativeSignaling.RemoteFields|undefined)
 * }}
 */
shaka.extern.AdCreativeSignaling.Pod;

/**
 * @typedef {{
 *   scheme: string,
 *   value: string
 * }}
 */
shaka.extern.AdCreativeSignaling.AdIdentifier;

/**
 * @typedef {{
 *   type: string,
 *   offset: (number|undefined),
 *   urls: !Array<string>
 * }}
 */
shaka.extern.AdCreativeSignaling.TrackingEvent;

/**
 * @typedef {{
 *   vendor: string,
 *   resource: (string|undefined),
 *   parameters: (string|undefined)
 * }}
 */
shaka.extern.AdCreativeSignaling.Verification;

/**
 * @typedef {{
 *   tracking: (string|undefined),
 *   slots: (string|undefined),
 *   verifications: (string|undefined)
 * }}
 */
shaka.extern.AdCreativeSignaling.RemoteFields;

/**
 * @typedef {{
 *   type: string,
 *   id: (string|undefined),
 *   uri: string,
 * }}
 */
shaka.extern.AdCreativeSignaling.MediaReference;

/**
 * @typedef {{
 *   type: string,
 *   layout: !shaka.extern.AdCreativeSignaling.LayoutControl,
 * }}
 */
shaka.extern.AdCreativeSignaling.LayoutOption;

/**
 * @typedef {{
 *   primaryContent: (!shaka.extern.AdCreativeSignaling.AssetLayout|undefined),
 *   assets: !Array<!shaka.extern.AdCreativeSignaling.AssetLayout>,
 * }}
 */
shaka.extern.AdCreativeSignaling.LayoutControl;

/**
 * @typedef {{
 *   id: (string|undefined),
 *   type: (string|undefined),
 *   uri: (string|undefined),
 *   viewport: (string|undefined),
 *   fit: (string|undefined),
 *   zDepth: (number|undefined),
 *   volume: (number|undefined),
 * }}
 */
shaka.extern.AdCreativeSignaling.AssetLayout;
