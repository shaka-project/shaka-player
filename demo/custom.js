/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shakaDemo.Custom');


goog.require('ShakaDemoAssetInfo');
goog.require('shakaDemo.AssetCard');
goog.require('shakaDemo.BoolInput');
goog.require('shakaDemo.Icons');
goog.require('shakaDemo.Input');
goog.require('shakaDemo.InputContainer');
goog.require('shakaDemo.SelectInput');
goog.require('shakaDemo.TextInput');

/** @type {?shakaDemo.Custom} */
let shakaDemoCustom;


/**
 * Shaka Player demo, custom asset page layout.
 */
shakaDemo.Custom = class {
  /**
   * Register the page configuration.
   */
  static init() {
    const elements = shakaDemoMain.addNavButton('custom');
    shakaDemoCustom = new shakaDemo.Custom(elements.container);
  }

  /** @param {!Element} container */
  constructor(container) {
    /** @private {!HTMLDialogElement} */
    this.dialog_ =
      /** @type {!HTMLDialogElement} */(document.createElement('dialog'));

    this.dialog_.classList.add('mdl-dialog');
    container.appendChild(this.dialog_);
    if (!this.dialog_.showModal) {
      dialogPolyfill.registerDialog(this.dialog_);
    }

    /** @private {!Set<!ShakaDemoAssetInfo>} */
    this.assets_ = this.loadAssetInfos_();

    /** @private {!HTMLInputElement} */
    this.manifestField_;

    /** @private {!Array<!shakaDemo.AssetCard>} */
    this.assetCards_ = [];
    this.savedList_ = document.createElement('div');
    container.appendChild(this.savedList_);

    // Add the "new" button, which shows the dialog.
    const addButtonContainer = document.createElement('div');
    addButtonContainer.classList.add('add-button-container');
    container.appendChild(addButtonContainer);
    // Style it as an MDL Floating Action Button (FAB).
    const buttonStyle = shakaDemo.Custom.ButtonStyle_.FAB;
    const addButton = this.makeButton_(shakaDemo.Icons.ADD, buttonStyle, () => {
      this.showAssetDialog_(ShakaDemoAssetInfo.makeBlankAsset());
    });
    addButtonContainer.appendChild(addButton);

    document.addEventListener('shaka-main-selected-asset-changed', () => {
      this.updateSelected_();
    });
    document.addEventListener('shaka-main-offline-progress', () => {
      this.updateOfflineProgress_();
    });
    document.addEventListener('shaka-main-page-changed', () => {
      if (!this.savedList_.childNodes.length &&
          !container.classList.contains('hidden')) {
        // Now that the page is showing, create the contents that we deferred
        // until now.
        this.remakeSavedList_();
      }
    });
  }

  /** @return {!Array<!ShakaDemoAssetInfo>} */
  assets() {
    return Array.from(this.assets_);
  }

  /**
   * Updates progress bars on asset cards.
   * @private
   */
  updateOfflineProgress_() {
    for (const card of this.assetCards_) {
      card.updateProgress();
    }
  }

  /**
   * A utility to simplify the creation of fields on the dialog.
   * @param {!shakaDemo.InputContainer} container
   * @param {string} name
   * @param {function(!HTMLInputElement, !Element)} setup
   * @param {function(!Element, !shakaDemo.Input)} onChange
   * @param {boolean=} isTextArea
   * @return {!shakaDemo.TextInput}
   * @private
   */
  makeField_(container, name, setup, onChange, isTextArea) {
    container.addRow(/* labelString= */ null, /* tooltipString= */ null);
    const input =
        new shakaDemo.TextInput(container, name, onChange, isTextArea);
    input.extra().textContent = name;
    setup(input.input(), input.container());
    return input;
  }

  /**
   * A utility to simplify the creation of datalist input on the dialog.
   * @param {!shakaDemo.InputContainer} container
   * @param {string} name
   * @param {function(!HTMLInputElement, !Element)} setup
   * @param {function(!Element, !shakaDemo.Input)} onChange
   * @param {!Array<string>} values
   * @return {!shakaDemo.DatalistInput}
   * @private
   */
  makeDatalistInput_(container, name, setup, onChange, values) {
    container.addRow(/* labelString= */ null, /* tooltipString= */ null);
    const input =
        new shakaDemo.DatalistInput(container, name, onChange, values);
    input.extra().textContent = name;
    setup(input.input(), input.container());
    return input;
  }

  /**
   * A utility to simplify the creation of bool on the dialog.
   * @param {!shakaDemo.InputContainer} container
   * @param {string} name
   * @param {function(!Element, !shakaDemo.Input)} onChange
   * @param {boolean} value
   * @private
   */
  makeBoolInput_(container, name, onChange, value) {
    container.addRow(/* labelString= */ null, /* tooltipString= */ null);
    const input = new shakaDemo.BoolInput(
        container, name, onChange, /* showName= */ true);
    input.input().checked = value;
  }

  /**
   * @param {!ShakaDemoAssetInfo} assetInProgress
   * @param {!Array<!HTMLInputElement>} inputsToCheck
   * @return {!Element} div
   * @private
   */
  makeAssetDialogContentsHeaders_(assetInProgress, inputsToCheck) {
    const headersDiv = document.createElement('div');

    // Because this field can theoretically contain an unlimited number of
    // values, it has to take up an entire section by itself.
    const makeEmptyRow = () => {
      makePreFilledRow(/* headerName= */ null, /* headerValue= */ null);
    };
    /**
     * @type {!Array<{
     *   headerName: ?string,
     *   div: !Element,
     * }>}
     */
    const collisionCheckEntries = [];
    /** @type {function(?string, ?string)} */
    const makePreFilledRow = (headerName, headerValue) => {
      const div = document.createElement('div');
      headersDiv.appendChild(div);
      const containerStyle = shakaDemo.InputContainer.Style.VERTICAL;
      const container = new shakaDemo.InputContainer(
          div, 'License Header', containerStyle,
          /* docLink= */ null);

      const collisionCheckEntry = {
        headerName,
        div,
      };
      collisionCheckEntries.push(collisionCheckEntry);

      // Don't add a new row for a row that was pre-filled.
      let firstTime = !headerName;
      const onChange = (newHeaderName, newHeaderValue) => {
        if (headerName) {
          // In case the header named changed, remove the old header.
          assetInProgress.licenseRequestHeaders.delete(headerName);
        }
        // Set the new values.
        headerName = newHeaderName;
        collisionCheckEntry.headerName = newHeaderName;
        headerValue = newHeaderValue;
        if (!headerName || !headerValue) {
          if (!firstTime) {
            // The user has set a field that used to be filled to empty.
            // This signals that they probably want to remove this header.
            headersDiv.removeChild(div);
          }
          return;
        }
        if (firstTime) {
          firstTime = false;
          // You have filled out this row for the first time; add a new row, in
          // case the user wants to add more headers.
          makeEmptyRow();
          // Update the componentHandler, to account for the new MDL elements.
          componentHandler.upgradeDom();
        }
        assetInProgress.addLicenseRequestHeader(headerName, headerValue);
        // Eliminate any OTHER header with the same name. Assume this newly
        // added/modified one is the "correct" one.
        for (const entry of collisionCheckEntries) {
          if (entry == collisionCheckEntry) {
            // You can't "collide" with yourself.
            continue;
          }
          if (headerName != entry.headerName) {
            // It's not a collision.
            continue;
          }
          // Remove the entry for the old field from the array.
          const idx = collisionCheckEntries.indexOf(entry);
          collisionCheckEntries.splice(idx, 1);
          // Remove the div for the old field from the overall headers div.
          headersDiv.removeChild(entry.div);
          break;
        }
      };

      const nameSetup = (input, container) => {
        if (headerName) {
          input.value = headerName;
        }
      };
      const nameOnChange = (input) => {
        onChange(input.value, headerValue);
      };
      this.makeField_(container, 'Header Name', nameSetup, nameOnChange);

      const valueSetup = (input, container) => {
        if (headerValue) {
          input.value = headerValue;
        }
      };
      const valueOnChange = (input) => {
        onChange(headerName, input.value);
      };
      this.makeField_(container, 'Header Value', valueSetup, valueOnChange);
    };
    if (assetInProgress.licenseRequestHeaders.size == 0) {
      // It starts out with a single empty row, but each time you start filling
      // out one for the first time it adds a new one. Empty rows are ignored in
      // the actual data.
      makeEmptyRow();
    } else {
      // Make a row for each header.
      for (const headerName of assetInProgress.licenseRequestHeaders.keys()) {
        makePreFilledRow(
            headerName, assetInProgress.licenseRequestHeaders.get(headerName));
      }
      // ...and also an empty one at the end.
      makeEmptyRow();
    }

    return headersDiv;
  }


  /**
   * @param {!ShakaDemoAssetInfo} assetInProgress
   * @param {!Array<!HTMLInputElement>} inputsToCheck
   * @return {!Element} div
   * @private
   */
  makeAssetDialogContentsAds_(assetInProgress, inputsToCheck) {
    const adsDiv = document.createElement('div');
    const containerStyle = shakaDemo.InputContainer.Style.VERTICAL;
    const container = new shakaDemo.InputContainer(
        adsDiv, /* headerText= */ null, containerStyle,
        /* docLink= */ null);

    // Make the ad tag URL field.
    const adTagSetup = (input, container) => {
      if (assetInProgress.adTagUri) {
        input.value = assetInProgress.adTagUri;
      }
    };
    const adTagOnChange = (input) => {
      assetInProgress.setAdTagUri(input.value);
    };
    this.makeField_(container, 'Ad Tag URL', adTagSetup, adTagOnChange);

    // Make the content source id field.
    const contentSrcIdSetup = (input, container) => {
      if (assetInProgress.imaContentSrcId) {
        input.value = assetInProgress.imaContentSrcId;
      }

      this.manifestField_.required =
        this.checkManifestRequired_(assetInProgress);
    };
    const contentSrcIdOnChange = (input) => {
      assetInProgress.setIMAContentSourceId(input.value);
      this.manifestField_.required =
        this.checkManifestRequired_(assetInProgress);
    };
    const contentSrcIdName = 'Content source ID (for VOD DAI Content)';
    this.makeField_(
        container, contentSrcIdName, contentSrcIdSetup, contentSrcIdOnChange);

    // Make the video id field.
    const videoIdSetup = (input, container) => {
      if (assetInProgress.imaVideoId) {
        input.value = assetInProgress.imaVideoId;
      }

      this.manifestField_.required =
        this.checkManifestRequired_(assetInProgress);
    };
    const videoIdOnChange = (input) => {
      assetInProgress.setIMAVideoId(input.value);
      this.manifestField_.required =
        this.checkManifestRequired_(assetInProgress);
    };
    const videoIdName = 'Video ID (for VOD DAI Content)';
    this.makeField_(container, videoIdName, videoIdSetup, videoIdOnChange);

    // Make the asset key field.
    const assetKeySetup = (input, container) => {
      if (assetInProgress.imaAssetKey) {
        input.value = assetInProgress.imaAssetKey;
      }

      this.manifestField_.required =
        this.checkManifestRequired_(assetInProgress);
    };
    const assetKeyChange = (input) => {
      assetInProgress.setIMAAssetKey(input.value);
      this.manifestField_.required =
        this.checkManifestRequired_(assetInProgress);
    };
    const assetKeyName = 'Asset key (for LIVE DAI Content)';
    this.makeField_(container, assetKeyName, assetKeySetup, assetKeyChange);

    // Make the manifest type field.
    const manifestTypeSetup = (input, container) => {
      if (assetInProgress.imaManifestType) {
        input.value = assetInProgress.imaManifestType;
      }

      this.manifestField_.required =
        this.checkManifestRequired_(assetInProgress);
    };
    const manifestTypeChange = (input) => {
      assetInProgress.setIMAManifestType(input.value);
      this.manifestField_.required =
        this.checkManifestRequired_(assetInProgress);
    };
    const manifestTypeName = 'Manifest type (for DAI Content)';
    this.makeField_(
        container, manifestTypeName, manifestTypeSetup, manifestTypeChange);

    // Make the MediaTailor URL field.
    const mediaTailorSetup = (input, container) => {
      if (assetInProgress.mediaTailorUrl) {
        input.value = assetInProgress.mediaTailorUrl;
      }
    };
    const mediaTailorOnChange = (input) => {
      assetInProgress.setMediaTailor(input.value);
      this.manifestField_.required =
        this.checkManifestRequired_(assetInProgress);
    };
    const mediaTailorName = 'Media Tailor URL';
    this.makeField_(
        container, mediaTailorName, mediaTailorSetup, mediaTailorOnChange);

    // Make the use IMA checkbox
    const useIMAOnChange = (input) => {
      assetInProgress.useIMA = input.checked;
    };
    const useIMAName = 'Use IMA';
    const useIMA = assetInProgress.useIMA;
    this.makeBoolInput_(container, useIMAName, useIMAOnChange, useIMA);

    return adsDiv;
  }

  /**
   * @param {!ShakaDemoAssetInfo} assetInProgress
   * @param {!Array<!HTMLInputElement>} inputsToCheck
   * @return {!Element} div
   * @private
   */
  makeAssetDialogContentsDrm_(assetInProgress, inputsToCheck) {
    const drmDiv = document.createElement('div');

    /**
     * @typedef {{
     *   licenseServerUri: string,
     *   certificateUri: string,
     *   drmSystem: string,
     * }}
     */
    let DrmInfo;

    /**
     * @typedef {{
     *   blockDiv: !Element,
     *   licenseUrlInput: !HTMLInputElement,
     *   licenseInputWrapper: !shakaDemo.Input,
     *   licenseError: !Element,
     *   certUrlInput: !HTMLInputElement,
     *   certInputWrapper: !shakaDemo.Input,
     *   drmSystemInput: !HTMLInputElement,
     *   drmInputWrapper: !shakaDemo.Input,
     *   drmError: !Element,
     *   addButton: !Element,
     *   removeButton: !Element,
     * }}
     */
    let DrmBlock;

    /** @type {!Array<!DrmBlock>} */
    const blocks = [];

    /** @type {!Array<!DrmInfo>} */
    const initialInfos = [];

    if (assetInProgress.drmInfos && assetInProgress.drmInfos.length > 0) {
      for (const info of assetInProgress.drmInfos) {
        initialInfos.push({
          licenseServerUri: info.licenseServerUri || '',
          certificateUri: info.certificateUri || '',
          drmSystem: info.drmSystem || '',
        });
      }
    } else if (assetInProgress.licenseServers.size == 1) {
      const drmSys = Array.from(assetInProgress.licenseServers.keys())[0];
      const licenseUri = assetInProgress.licenseServers.get(drmSys);
      const certUri = (assetInProgress.certificates &&
          assetInProgress.certificates.get(drmSys)) ||
          assetInProgress.certificateUri || '';
      initialInfos.push({
        licenseServerUri: licenseUri,
        certificateUri: certUri,
        drmSystem: drmSys,
      });
    } else if (assetInProgress.licenseServers.size > 1) {
      const common = shakaDemo.Main.commonDrmSystems;
      const firstCommonSys = common[0];
      const firstUrl = assetInProgress.licenseServers.get(firstCommonSys);
      const isLegacyWildcard = firstUrl &&
          assetInProgress.licenseServers.size === common.length &&
          common.every(
              (sys) => assetInProgress.licenseServers.get(sys) === firstUrl);
      if (isLegacyWildcard) {
        initialInfos.push({
          licenseServerUri: firstUrl,
          certificateUri: assetInProgress.certificateUri || '',
          drmSystem: '',
        });
      } else {
        assetInProgress.licenseServers.forEach((url, key) => {
          const cert = (assetInProgress.certificates &&
              assetInProgress.certificates.get(key)) ||
              assetInProgress.certificateUri || '';
          initialInfos.push({
            licenseServerUri: url,
            certificateUri: cert,
            drmSystem: key,
          });
        });
      }
    }

    if (initialInfos.length == 0) {
      initialInfos.push({
        licenseServerUri: '',
        certificateUri: assetInProgress.certificateUri || '',
        drmSystem: '',
      });
    }

    const validateAndSync_ = () => {
      /** @type {!Map<string, number>} */
      const drmSystemCounts = new Map();
      let wildcardCount = 0;

      for (const block of blocks) {
        const drmSys = block.drmSystemInput.value.trim();
        if (drmSys) {
          drmSystemCounts.set(drmSys, (drmSystemCounts.get(drmSys) || 0) + 1);
        } else {
          wildcardCount++;
        }
      }

      const coveredCommon = shakaDemo.Main.commonDrmSystems.filter((sys) => {
        return (drmSystemCounts.get(sys) || 0) > 0;
      });
      const allCommonCovered =
          coveredCommon.length === shakaDemo.Main.commonDrmSystems.length;

      let allValid = true;

      for (const block of blocks) {
        const drmSys = block.drmSystemInput.value.trim();
        const licenseUrl = block.licenseUrlInput.value.trim();
        const certUrl = block.certUrlInput.value.trim();

        // 1. License Server URL validation
        let licenseErrorMessage = '';
        if ((drmSys || certUrl) && !licenseUrl) {
          licenseErrorMessage = 'License Server URL is required';
        }
        block.licenseError.textContent = licenseErrorMessage;
        block.licenseInputWrapper.setValid(!licenseErrorMessage);
        if (licenseErrorMessage) {
          allValid = false;
        }

        // 2. DRM System validation
        let drmErrorMessage = '';
        if (drmSys) {
          if ((drmSystemCounts.get(drmSys) || 0) > 1) {
            drmErrorMessage = 'Duplicate DRM system';
          }
        } else {
          if (wildcardCount > 1) {
            drmErrorMessage = 'Only one wildcard ("all") DRM system allowed';
          } else if (licenseUrl && allCommonCovered) {
            drmErrorMessage =
                'All common DRM systems are already explicitly configured';
          }
        }
        block.drmError.textContent = drmErrorMessage;
        block.drmInputWrapper.setValid(!drmErrorMessage);
        if (drmErrorMessage) {
          allValid = false;
        }
      }

      // Update button visibility
      for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i];
        if (i === blocks.length - 1) {
          block.addButton.classList.remove('hidden');
        } else {
          block.addButton.classList.add('hidden');
        }
        if (blocks.length > 1) {
          block.removeButton.classList.remove('hidden');
        } else {
          block.removeButton.classList.add('hidden');
        }
      }

      if (allValid) {
        assetInProgress.licenseServers.clear();
        assetInProgress.certificates.clear();

        // 1. Set explicit DRM systems
        /** @type {!Set<string>} */
        const configuredKeys = new Set();
        for (const block of blocks) {
          const drmSys = block.drmSystemInput.value.trim();
          const licenseUrl = block.licenseUrlInput.value.trim();
          const certUrl = block.certUrlInput.value.trim();
          if (drmSys && licenseUrl) {
            assetInProgress.licenseServers.set(drmSys, licenseUrl);
            configuredKeys.add(drmSys);
            if (certUrl) {
              assetInProgress.certificates.set(drmSys, certUrl);
            }
          }
        }

        // 2. Set wildcard (blank) DRM systems for remaining common systems
        for (const block of blocks) {
          const drmSys = block.drmSystemInput.value.trim();
          const licenseUrl = block.licenseUrlInput.value.trim();
          const certUrl = block.certUrlInput.value.trim();
          if (!drmSys && licenseUrl) {
            for (const commonSys of shakaDemo.Main.commonDrmSystems) {
              if (!configuredKeys.has(commonSys)) {
                assetInProgress.licenseServers.set(commonSys, licenseUrl);
                configuredKeys.add(commonSys);
                if (certUrl) {
                  assetInProgress.certificates.set(commonSys, certUrl);
                }
              }
            }
          }
        }

        const firstCert = assetInProgress.certificates.values().next().value;
        assetInProgress.certificateUri = firstCert || null;

        assetInProgress.drmInfos = blocks.map((b) => ({
          licenseServerUri: b.licenseUrlInput.value.trim(),
          certificateUri: b.certUrlInput.value.trim(),
          drmSystem: b.drmSystemInput.value.trim(),
        }));
      }
    };

    /**
     * @param {!DrmInfo} initialInfo
     */
    const addBlock = (initialInfo) => {
      const blockDiv = document.createElement('div');
      blockDiv.classList.add('drm-block');
      drmDiv.appendChild(blockDiv);

      const containerStyle = shakaDemo.InputContainer.Style.VERTICAL;
      const container = new shakaDemo.InputContainer(
          blockDiv, 'DRM Configuration', containerStyle,
          /* docLink= */ null);

      const licenseError = document.createElement('span');
      licenseError.classList.add('mdl-textfield__error');

      const licenseSetup = (input, cont) => {
        input.value = initialInfo.licenseServerUri;
        input.addEventListener('input', () => validateAndSync_());
        inputsToCheck.push(input);
        cont.appendChild(licenseError);
      };
      const licenseOnChange = (input, wrapper) => {
        validateAndSync_();
      };
      const licenseInputWrapper = this.makeField_(
          container, 'Custom License Server URL', licenseSetup,
          licenseOnChange);
      const licenseUrlInput = licenseInputWrapper.input();

      const certSetup = (input, cont) => {
        input.value = initialInfo.certificateUri;
        input.addEventListener('input', () => validateAndSync_());
      };
      const certOnChange = (input, wrapper) => {
        validateAndSync_();
      };
      const certInputWrapper = this.makeField_(
          container, 'Custom License Certificate URL', certSetup,
          certOnChange);
      const certUrlInput = certInputWrapper.input();

      const drmError = document.createElement('span');
      drmError.classList.add('mdl-textfield__error');

      const drmSetup = (input, cont) => {
        input.value = initialInfo.drmSystem;
        input.addEventListener('input', () => validateAndSync_());
        inputsToCheck.push(input);
        cont.appendChild(drmError);
      };
      const drmOnChange = (input, wrapper) => {
        validateAndSync_();
      };
      const drmInputWrapper = this.makeDatalistInput_(
          container, 'Custom DRM System', drmSetup, drmOnChange,
          shakaDemo.Main.commonDrmSystems);
      const drmSystemInput = drmInputWrapper.input();

      const buttonRow = document.createElement('div');
      buttonRow.classList.add('drm-button-row');
      blockDiv.appendChild(buttonRow);

      const buttonStyle = shakaDemo.Custom.ButtonStyle_.RAISED;
      const addButton = this.makeButton_('+ Add DRM', buttonStyle, () => {
        addBlock({licenseServerUri: '', certificateUri: '', drmSystem: ''});
        componentHandler.upgradeDom();
        validateAndSync_();
      });
      const removeButton = this.makeButton_('Remove DRM', buttonStyle, () => {
        removeBlock(blockObj);
      });
      buttonRow.appendChild(addButton);
      buttonRow.appendChild(removeButton);

      /** @type {!DrmBlock} */
      const blockObj = {
        blockDiv,
        licenseUrlInput,
        licenseInputWrapper,
        licenseError,
        certUrlInput,
        certInputWrapper,
        drmSystemInput,
        drmInputWrapper,
        drmError,
        addButton,
        removeButton,
      };
      blocks.push(blockObj);
    };

    /**
     * @param {!DrmBlock} blockToRemove
     */
    const removeBlock = (blockToRemove) => {
      const licIdx = inputsToCheck.indexOf(blockToRemove.licenseUrlInput);
      if (licIdx >= 0) {
        inputsToCheck.splice(licIdx, 1);
      }
      const drmIdx = inputsToCheck.indexOf(blockToRemove.drmSystemInput);
      if (drmIdx >= 0) {
        inputsToCheck.splice(drmIdx, 1);
      }

      drmDiv.removeChild(blockToRemove.blockDiv);

      const blockIdx = blocks.indexOf(blockToRemove);
      if (blockIdx >= 0) {
        blocks.splice(blockIdx, 1);
      }

      validateAndSync_();
    };

    for (const info of initialInfos) {
      addBlock(info);
    }
    validateAndSync_();

    return drmDiv;
  }

  /**
   * @param {!ShakaDemoAssetInfo} assetInProgress
   * @param {!Array<!HTMLInputElement>} inputsToCheck
   * @return {!Element} div
   * @private
   */
  makeAssetDialogContentsExtraTracks_(assetInProgress, inputsToCheck) {
    const extraTracksDiv = document.createElement('div');
    const containerStyle = shakaDemo.InputContainer.Style.FLEX;
    const container = new shakaDemo.InputContainer(
        extraTracksDiv, /* headerText= */ null, containerStyle,
        /* docLink= */ null);
    container.getClassList().add('wide-input');
    container.setDefaultRowClass('wide-input');

    const thumbnailsUrlSetup = (input, container) => {
      if (assetInProgress.extraThumbnail.length) {
        input.value = assetInProgress.extraThumbnail[0];
      }
    };
    const thumbnailsUrlOnChange = (input) => {
      assetInProgress.extraThumbnail = [];
      assetInProgress.addExtraThumbnail(input.value);
    };

    this.makeField_(
        container, 'Thumbnails URL', thumbnailsUrlSetup, thumbnailsUrlOnChange);

    /**
     * @type {!Array<{
     *   uri: ?string,
     *   div: !Element,
     * }>}
     */
    const collisionCheckEntries = [];

    // Because this field can theoretically contain an unlimited number of
    // values, it has to take up an entire section by itself.
    const makeEmptyRowForText = () => {
      makePreFilledRowForText(
          /* textUrl= */ null, /* textLanguage= */ null);
    };
    /** @type {function(?string, ?string)} */
    const makePreFilledRowForText = (textUrl, textLanguage) => {
      const div = document.createElement('div');
      extraTracksDiv.appendChild(div);
      const containerStyle = shakaDemo.InputContainer.Style.VERTICAL;
      const container = new shakaDemo.InputContainer(
          div, 'Subtitle', containerStyle,
          /* docLink= */ null);

      const collisionCheckEntry = {
        uri: textUrl,
        div,
      };
      collisionCheckEntries.push(collisionCheckEntry);

      // Don't add a new row for a row that was pre-filled.
      let firstTime = !textUrl;
      const onChange = (newTextUrl, newTextLanguage) => {
        if (textUrl) {
          // In case the subtitle url changed, remove the old subtitle.
          assetInProgress.removeExtraText(textUrl);
        }
        // Set the new values.
        textUrl = newTextUrl;
        collisionCheckEntry.uri = newTextUrl;
        textLanguage = newTextLanguage;
        if (!textUrl || !textLanguage) {
          if (!firstTime) {
            // The user has set a field that used to be filled to empty.
            // This signals that they probably want to remove this subtitle.
            extraTracksDiv.removeChild(div);
          }
          return;
        }
        if (firstTime) {
          firstTime = false;
          // You have filled out this row for the first time; add a new row, in
          // case the user wants to add more subtitles.
          makeEmptyRowForText();
          // Update the componentHandler, to account for the new MDL elements.
          componentHandler.upgradeDom();
        }
        assetInProgress.extraText.push({
          uri: String(textUrl),
          language: String(textLanguage),
          kind: 'subtitles',
          mime: '',
        });
        // Eliminate any OTHER subtitles with the same name. Assume this newly
        // added/modified one is the "correct" one.
        for (const entry of collisionCheckEntries) {
          if (entry == collisionCheckEntry) {
            // You can't "collide" with yourself.
            continue;
          }
          if (textUrl != entry.uri) {
            // It's not a collision.
            continue;
          }
          // Remove the entry for the old field from the array.
          const idx = collisionCheckEntries.indexOf(entry);
          collisionCheckEntries.splice(idx, 1);
          // Remove the div for the old field from the overall extra tracks div.
          extraTracksDiv.removeChild(entry.div);
          break;
        }
      };

      const nameSetup = (input, container) => {
        if (textUrl) {
          input.value = textUrl;
        }
      };
      const nameOnChange = (input) => {
        onChange(input.value, textLanguage);
      };
      this.makeField_(container, 'Subtitle URL', nameSetup, nameOnChange);

      const valueSetup = (input, container) => {
        if (textLanguage) {
          input.value = textLanguage;
        }
      };
      const valueOnChange = (input) => {
        onChange(textUrl, input.value);
      };
      this.makeField_(
          container, 'Subtitle Language', valueSetup, valueOnChange);
    };
    if (!assetInProgress.extraText.length) {
      // It starts out with a single empty row, but each time you start filling
      // out one for the first time it adds a new one. Empty rows are ignored in
      // the actual data.
      makeEmptyRowForText();
    } else {
      // Make a row for each subtitles.
      for (const extraText of assetInProgress.extraText) {
        makePreFilledRowForText(extraText.uri, extraText.language);
      }
      // ...and also an empty one at the end.
      makeEmptyRowForText();
    }

    // Because this field can theoretically contain an unlimited number of
    // values, it has to take up an entire section by itself.
    const makeEmptyRowForChapter = () => {
      makePreFilledRowForChapter(
          /* chapterUrl= */ null, /* chapterLanguage= */ null);
    };
    /** @type {function(?string, ?string)} */
    const makePreFilledRowForChapter = (chapterUrl, chapterLanguage) => {
      const div = document.createElement('div');
      extraTracksDiv.appendChild(div);
      const containerStyle = shakaDemo.InputContainer.Style.VERTICAL;
      const container = new shakaDemo.InputContainer(
          div, 'Chapter', containerStyle,
          /* docLink= */ null);

      const collisionCheckEntry = {
        url: chapterUrl,
        div,
      };
      collisionCheckEntries.push(collisionCheckEntry);

      // Don't add a new row for a row that was pre-filled.
      let firstTime = !chapterUrl;
      const onChange = (newChapterUrl, newChapterLanguage) => {
        if (chapterUrl) {
          // In case the chapter url changed, remove the old chapter.
          assetInProgress.removeExtraChapter(chapterUrl);
        }
        // Set the new values.
        chapterUrl = newChapterUrl;
        collisionCheckEntry.uri = newChapterUrl;
        chapterLanguage = newChapterLanguage;
        if (!chapterUrl || !chapterLanguage) {
          if (!firstTime) {
            // The user has set a field that used to be filled to empty.
            // This signals that they probably want to remove this chapter.
            extraTracksDiv.removeChild(div);
          }
          return;
        }
        if (firstTime) {
          firstTime = false;
          // You have filled out this row for the first time; add a new row, in
          // case the user wants to add more chapters.
          makeEmptyRowForChapter();
          // Update the componentHandler, to account for the new MDL elements.
          componentHandler.upgradeDom();
        }
        assetInProgress.extraChapter.push({
          uri: String(chapterUrl),
          language: String(chapterLanguage),
          mime: '',
        });
        // Eliminate any OTHER chapters with the same name. Assume this newly
        // added/modified one is the "correct" one.
        for (const entry of collisionCheckEntries) {
          if (entry == collisionCheckEntry) {
            // You can't "collide" with yourself.
            continue;
          }
          if (chapterUrl != entry.uri) {
            // It's not a collision.
            continue;
          }
          // Remove the entry for the old field from the array.
          const idx = collisionCheckEntries.indexOf(entry);
          collisionCheckEntries.splice(idx, 1);
          // Remove the div for the old field from the overall extra tracks div.
          extraTracksDiv.removeChild(entry.div);
          break;
        }
      };

      const nameSetup = (input, container) => {
        if (chapterUrl) {
          input.value = chapterUrl;
        }
      };
      const nameOnChange = (input) => {
        onChange(input.value, chapterLanguage);
      };
      this.makeField_(container, 'Chapter URL', nameSetup, nameOnChange);

      const valueSetup = (input, container) => {
        if (chapterLanguage) {
          input.value = chapterLanguage;
        }
      };
      const valueOnChange = (input) => {
        onChange(chapterUrl, input.value);
      };
      this.makeField_(container, 'Chapter Language', valueSetup, valueOnChange);
    };
    if (!assetInProgress.extraChapter.length) {
      // It starts out with a single empty row, but each time you start filling
      // out one for the first time it adds a new one. Empty rows are ignored in
      // the actual data.
      makeEmptyRowForChapter();
    } else {
      // Make a row for each chapter.
      for (const extraChapter of assetInProgress.extraChapter) {
        makePreFilledRowForChapter(extraChapter.uri, extraChapter.language);
      }
      // ...and also an empty one at the end.
      makeEmptyRowForChapter();
    }

    return extraTracksDiv;
  }

  /**
   * @param {!ShakaDemoAssetInfo} assetInProgress
   * @param {!Array<!HTMLInputElement>} inputsToCheck
   * @return {!Element} div
   * @private
   */
  makeAssetDialogContentsExtra_(assetInProgress, inputsToCheck) {
    const extraConfigDiv = document.createElement('div');
    const containerStyle = shakaDemo.InputContainer.Style.FLEX;
    const container = new shakaDemo.InputContainer(
        extraConfigDiv, /* headerText= */ null, containerStyle,
        /* docLink= */ null);
    container.getClassList().add('wide-input');
    container.setDefaultRowClass('wide-input');

    const extraSetup = (input, container) => {
      input.classList.add('extra-config-textarea');
      input.setAttribute('rows', 10);

      if (assetInProgress.extraConfig) {
        // Pretty-print the extra config.
        input.value = JSON.stringify(
            assetInProgress.extraConfig,
            /* replacer= */ null, /* spacing= */ 2);
      }

      inputsToCheck.push(input);

      // Make an error that shows up if you did not provide valid JSON.
      const error = document.createElement('span');
      error.classList.add('mdl-textfield__error');
      error.textContent = 'Invalid JSON configuration';

      container.appendChild(error);
    };
    const extraOnChange = (inputElement, inputWrapper) => {
      try {
        if (!inputElement.value) {
          assetInProgress.extraConfig = null;
        } else {
          const config = /** @type {!Object} */(JSON.parse(inputElement.value));
          assetInProgress.extraConfig = config;
        }
        inputWrapper.setValid(true);
      } catch (exception) {
        inputWrapper.setValid(false);
      }
    };
    const extraConfigLabel = 'Extra Shaka Player configuration (JSON)';
    this.makeField_(
        container, extraConfigLabel, extraSetup, extraOnChange,
        /* isTextArea= */ true);

    return extraConfigDiv;
  }

  /**
   * @param {!ShakaDemoAssetInfo} assetInProgress
   * @param {!Array<!HTMLInputElement>} inputsToCheck
   * @return {!Element} div
   * @private
   */
  makeAssetDialogContentsUIExtra_(assetInProgress, inputsToCheck) {
    const extraUIConfigDiv = document.createElement('div');
    const containerStyle = shakaDemo.InputContainer.Style.FLEX;
    const container = new shakaDemo.InputContainer(
        extraUIConfigDiv, /* headerText= */ null, containerStyle,
        /* docLink= */ null);
    container.getClassList().add('wide-input');
    container.setDefaultRowClass('wide-input');

    const extraSetup = (input, container) => {
      input.classList.add('extra-config-textarea');
      input.setAttribute('rows', 10);

      if (assetInProgress.extraUiConfig) {
        // Pretty-print the extra config.
        input.value = JSON.stringify(
            assetInProgress.extraUiConfig,
            /* replacer= */ null, /* spacing= */ 2);
      }

      inputsToCheck.push(input);

      // Make an error that shows up if you did not provide valid JSON.
      const error = document.createElement('span');
      error.classList.add('mdl-textfield__error');
      error.textContent = 'Invalid JSON configuration';

      container.appendChild(error);
    };
    const extraOnChange = (inputElement, inputWrapper) => {
      try {
        if (!inputElement.value) {
          assetInProgress.extraUiConfig = null;
        } else {
          const config = /** @type {!Object} */(JSON.parse(inputElement.value));
          assetInProgress.extraUiConfig = config;
        }
        inputWrapper.setValid(true);
      } catch (exception) {
        inputWrapper.setValid(false);
      }
    };
    const extraUIConfigLabel = 'Extra Shaka Player UI configuration (JSON)';
    this.makeField_(
        container, extraUIConfigLabel, extraSetup, extraOnChange,
        /* isTextArea= */ true);

    return extraUIConfigDiv;
  }

  /**
   * @param {!ShakaDemoAssetInfo} assetInProgress
   * @param {!Array<!HTMLInputElement>} inputsToCheck
   * @param {!Element} iconDiv
   * @param {function(boolean)} onMsfSelectedChange Called with whether the MSF
   *   content type is selected, on creation and whenever the type changes.
   * @return {!Element} div
   * @private
   */
  makeAssetDialogContentsMain_(
      assetInProgress, inputsToCheck, iconDiv, onMsfSelectedChange) {
    const mainDiv = document.createElement('div');
    const containerStyle = shakaDemo.InputContainer.Style.VERTICAL;
    const container = new shakaDemo.InputContainer(
        mainDiv, /* headerText= */ null, containerStyle,
        /* docLink= */ null);

    // Make the manifest URL field.
    const manifestSetup = (input, container) => {
      input.value = assetInProgress.manifestUri;
      inputsToCheck.push(input);

      // Make an error that shows up if you did not provide an URL.
      const error = document.createElement('span');
      error.classList.add('mdl-textfield__error');
      error.textContent = 'Must have a manifest URL, or IMA DAI id fields';
      container.appendChild(error);

      // Add a regex that will detect empty strings.
      input.required = this.checkManifestRequired_(assetInProgress);
      input.pattern = '^(?!([\r\n\t\f\v ]+)$).*$';
      this.manifestField_ = input;
    };
    const manifestOnChange = (input) => {
      assetInProgress.manifestUri = input.value.trim();
    };
    this.makeField_(container, 'Manifest URL', manifestSetup, manifestOnChange);

    // Make the name field.
    const nameSetup = (input, container) => {
      input.value = assetInProgress.name;
      inputsToCheck.push(input);

      // Make an error that shows up if you have an empty/duplicate name.
      const error = document.createElement('span');
      error.classList.add('mdl-textfield__error');
      error.textContent = 'Must be a unique name.';
      container.appendChild(error);

      // Make a regex that will detect duplicates.
      input.required = true;
      let pattern = '^(?!( *';
      for (const asset of this.assets_) {
        if (asset == assetInProgress) {
          // If editing an existing asset, it's okay if the name doesn't change.
          continue;
        }
        const escape = (input) => {
          return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        };
        pattern += '|' + escape(asset.name);
      }
      pattern += ')$).*$';
      input.pattern = pattern;
    };
    const nameOnChange = (input) => {
      assetInProgress.name = input.value;
    };
    this.makeField_(container, 'Name', nameSetup, nameOnChange);

    // Make the icon field.
    const iconSetup = (input, container) => {
      if (assetInProgress.iconUri) {
        input.value = assetInProgress.iconUri;

        const img =
          /** @type {!HTMLImageElement} */(document.createElement('img'));
        img.src = input.value;
        img.alt = '';  // Not necessary to understand the page
        iconDiv.appendChild(img);
      }
    };

    const iconOnChange = (input) => {
      shaka.util.Dom.removeAllChildren(iconDiv);
      assetInProgress.iconUri = input.value;

      if (input.value) {
        const img =
          /** @type {!HTMLImageElement} */(document.createElement('img'));
        img.src = input.value;
        img.alt = '';  // Not necessary to understand the page
        iconDiv.appendChild(img);
      }
    };
    this.makeField_(container, 'Icon URL', iconSetup, iconOnChange);

    this.makeContentTypeFields_(
        container, assetInProgress, onMsfSelectedChange);

    return mainDiv;
  }

  /**
   * Makes the MSF tab, with the most common MSF settings, so that they don't
   * have to be written by hand as extra config JSON.  The values are only
   * applied to the asset while the MSF content type is selected.
   * @param {!ShakaDemoAssetInfo} assetInProgress
   * @return {{div: !Element, setEnabled: function(boolean)}}
   * @private
   */
  makeAssetDialogContentsMsf_(assetInProgress) {
    const msfDiv = document.createElement('div');
    const containerStyle = shakaDemo.InputContainer.Style.VERTICAL;
    const container = new shakaDemo.InputContainer(
        msfDiv, /* headerText= */ null, containerStyle,
        /* docLink= */ null);

    let enabled = false;
    let namespaces = assetInProgress.msfNamespaces || [];
    let catalogTrackName = assetInProgress.msfCatalogTrackName || '';

    const apply = () => {
      assetInProgress.msfNamespaces =
          enabled && namespaces.length ? namespaces : null;
      assetInProgress.msfCatalogTrackName =
          enabled && catalogTrackName ? catalogTrackName : null;
    };

    const namespacesSetup = (input, container) => {
      input.value = namespaces.join(', ');
    };
    const namespacesOnChange = (input) => {
      namespaces = input.value.split(',')
          .map((namespace) => namespace.trim())
          .filter((namespace) => namespace);
      apply();
    };
    const namespacesLabel = 'Namespaces (comma-separated)';
    this.makeField_(
        container, namespacesLabel, namespacesSetup, namespacesOnChange);

    const catalogSetup = (input, container) => {
      input.value = catalogTrackName;
    };
    const catalogOnChange = (input) => {
      catalogTrackName = input.value.trim();
      apply();
    };
    this.makeField_(
        container, 'Catalog track name (default: catalog)', catalogSetup,
        catalogOnChange);

    return {
      div: msfDiv,
      setEnabled: (value) => {
        enabled = value;
        apply();
      },
    };
  }

  /**
   * Makes the content type selector, plus the MIME type field that is only
   * shown for the "Other" type.  The selected type is translated internally
   * to the MIME type (or to the M3U playlist flag) of the asset.
   * @param {!shakaDemo.InputContainer} container
   * @param {!ShakaDemoAssetInfo} assetInProgress
   * @param {function(boolean)} onMsfSelectedChange
   * @private
   */
  makeContentTypeFields_(container, assetInProgress, onMsfSelectedChange) {
    const Type = shakaDemo.Custom.ContentType_;
    const mimeTypes = shakaDemo.Custom.CONTENT_TYPE_MIME_TYPES_;

    // Work out the type from the saved asset.
    let initialType = Type.AUTO;
    if (assetInProgress.isPlaylist) {
      initialType = Type.M3U;
    } else if (assetInProgress.mimeType) {
      initialType = Type.OTHER;
      for (const type in mimeTypes) {
        if (mimeTypes[type] == assetInProgress.mimeType.toLowerCase()) {
          initialType = type;
          break;
        }
      }
    }

    /** @type {?shakaDemo.TextInput} */
    let mimeTypeField = null;
    let otherMimeType = initialType == Type.OTHER ?
        assetInProgress.mimeType : null;

    const applyType = (type) => {
      assetInProgress.isPlaylist = type == Type.M3U;
      if (type == Type.OTHER) {
        assetInProgress.mimeType = otherMimeType;
      } else {
        assetInProgress.mimeType = mimeTypes[type] || null;
      }
      if (mimeTypeField) {
        const row = mimeTypeField.container().parentElement.parentElement;
        row.style.display = type == Type.OTHER ? '' : 'none';
      }
      onMsfSelectedChange(type == Type.MSF);
    };

    container.addRow(/* labelString= */ null, /* tooltipString= */ null);
    const typeNames = {
      [Type.AUTO]: 'Not set (auto-detect)',
      [Type.HLS]: 'HLS',
      [Type.DASH]: 'DASH',
      [Type.MSF]: 'MSF',
      [Type.MKV]: 'MKV',
      [Type.M3U]: 'M3U playlist',
      [Type.OTHER]: 'Other',
    };
    const typeInput = new shakaDemo.SelectInput(
        container, 'Content type', (input) => applyType(input.value),
        typeNames);
    typeInput.input().value = initialType;

    const mimeTypeSetup = (input, container) => {
      if (otherMimeType) {
        input.value = otherMimeType;
      }
    };
    const mimeTypeOnChange = (input) => {
      otherMimeType = input.value || null;
      assetInProgress.mimeType = otherMimeType;
    };
    mimeTypeField = this.makeField_(
        container, 'MIME Type', mimeTypeSetup, mimeTypeOnChange);
    applyType(initialType);
  }

  /**
   * @param {!ShakaDemoAssetInfo} assetInProgress
   * @return {boolean}
   * @private
   */
  checkManifestRequired_(assetInProgress) {
    // The manifest field is required unless we're getting the manifest
    // from the Google Ad Manager using IMA ids.
    const isDaiAdManifest = (assetInProgress.imaContentSrcId &&
        assetInProgress.imaVideoId) || assetInProgress.imaAssetKey != null;
    // Or if we are getting it from AWS Elemental MediaTailor.
    const isMediaTailor = !!assetInProgress.mediaTailorUrl;
    return !isDaiAdManifest && !isMediaTailor;
  }

  /**
   * @param {!ShakaDemoAssetInfo} assetInProgress
   * @param {!Array<!HTMLInputElement>} inputsToCheck
   * @return {!Element} div
   * @private
   */
  makeAssetDialogContentsFinish_(assetInProgress, inputsToCheck) {
    const finishDiv = document.createElement('tr');

    const buttonStyle = shakaDemo.Custom.ButtonStyle_.RAISED;
    finishDiv.appendChild(this.makeButton_('Save', buttonStyle, () => {
      for (const input of inputsToCheck) {
        if (!input.validity.valid) {
          return;
        }
      }
      shakaDemoMain.setupOfflineSupport(assetInProgress);
      this.assets_.add(assetInProgress);
      this.saveAssetInfos_(this.assets_);
      this.remakeSavedList_();
      this.dialog_.close();
    }));
    finishDiv.appendChild(this.makeButton_('Cancel', buttonStyle, () => {
      this.dialog_.close();
    }));

    return finishDiv;
  }

  /**
   * @param {!ShakaDemoAssetInfo} assetInProgress
   * @private
   */
  showAssetDialog_(assetInProgress) {
    // Remove buttons for any previous assets.
    shaka.util.Dom.removeAllChildren(this.dialog_);

    // An array of inputs which have validity checks which we care about.
    /** @type {!Array<!HTMLInputElement>} */
    const inputsToCheck = [];

    // Make the contents divs.
    const iconDiv = document.createElement('div');
    // The MSF tab is created after the main tab, so the main tab reports the
    // selected type through this function.
    let isMsfSelected = false;
    /** @type {function()} */
    let updateMsfTab = () => {};
    const mainDiv = this.makeAssetDialogContentsMain_(
        assetInProgress, inputsToCheck, iconDiv, (isMsf) => {
          isMsfSelected = isMsf;
          updateMsfTab();
        });
    const msf = this.makeAssetDialogContentsMsf_(assetInProgress);
    const drmDiv = this.makeAssetDialogContentsDrm_(
        assetInProgress, inputsToCheck);
    const headersDiv = this.makeAssetDialogContentsHeaders_(
        assetInProgress, inputsToCheck);
    const adsDiv = this.makeAssetDialogContentsAds_(
        assetInProgress, inputsToCheck);
    const extraTracksDiv = this.makeAssetDialogContentsExtraTracks_(
        assetInProgress, inputsToCheck);
    const extraConfigDiv = this.makeAssetDialogContentsExtra_(
        assetInProgress, inputsToCheck);
    const extraUIConfigDiv = this.makeAssetDialogContentsUIExtra_(
        assetInProgress, inputsToCheck);
    const finishDiv = this.makeAssetDialogContentsFinish_(
        assetInProgress, inputsToCheck);

    // Make the buttons that control which tab is visible.
    const tabDiv = document.createElement('tr');
    const tabsToHide = [];
    const buttonsToSwitch = [];
    const addTabButton = (name, tabToShow, startOn) => {
      const buttonStyle = shakaDemo.Custom.ButtonStyle_.PLAIN;
      const button = this.makeButton_(name, buttonStyle, () => {
        for (const tab of tabsToHide) {
          tab.classList.add('hidden');
        }
        tabToShow.classList.remove('hidden');
        for (const button of buttonsToSwitch) {
          button.classList.remove('mdl-button--accent');
        }
        button.classList.add('mdl-button--accent');
      });
      tabDiv.appendChild(button);
      tabsToHide.push(tabToShow);
      buttonsToSwitch.push(button);
      if (startOn) {
        button.classList.add('mdl-button--accent');
      } else {
        tabToShow.classList.add('hidden');
      }
      return button;
    };
    const mainButton = addTabButton('Main', mainDiv, /* startOn= */ true);
    const msfButton = addTabButton('MSF', msf.div, /* startOn= */ false);
    updateMsfTab = () => {
      msf.setEnabled(isMsfSelected);
      msfButton.classList.toggle('hidden', !isMsfSelected);
      if (!isMsfSelected && !msf.div.classList.contains('hidden')) {
        mainButton.click();
      }
    };
    updateMsfTab();
    addTabButton('Drm', drmDiv, /* startOn= */ false);
    addTabButton('Headers', headersDiv, /* startOn= */ false);
    addTabButton('Ads', adsDiv, /* startOn= */ false);
    addTabButton('Extra Tracks', extraTracksDiv, /* startOn= */ false);
    addTabButton('Extra Config', extraConfigDiv, /* startOn= */ false);
    addTabButton('Extra UI Config', extraUIConfigDiv, /* startOn= */ false);

    // Append the divs in the desired order.
    this.dialog_.appendChild(tabDiv);
    this.dialog_.appendChild(mainDiv);
    this.dialog_.appendChild(msf.div);
    this.dialog_.appendChild(drmDiv);
    this.dialog_.appendChild(headersDiv);
    this.dialog_.appendChild(adsDiv);
    this.dialog_.appendChild(extraTracksDiv);
    this.dialog_.appendChild(extraConfigDiv);
    this.dialog_.appendChild(extraUIConfigDiv);
    this.dialog_.appendChild(finishDiv);
    this.dialog_.appendChild(iconDiv);

    // Update the componentHandler, to account for the new MDL elements.
    componentHandler.upgradeDom();

    // Show the dialog last, so that it knows where to place it.
    this.dialog_.showModal();
  }

  /**
   * @return {!Set<!ShakaDemoAssetInfo>}
   * @private
   */
  loadAssetInfos_() {
    const savedString = window.localStorage.getItem(shakaDemo.Custom.saveId_);
    if (savedString) {
      const assets =
        /** @type {!Array<!ShakaDemoAssetInfo>} */(JSON.parse(savedString));
      return new Set(assets.map((json) => {
        const asset = ShakaDemoAssetInfo.fromJSON(json);
        shakaDemoMain.setupOfflineSupport(asset);
        return asset;
      }));
    }
    return new Set();
  }

  /**
   * @param {!Set<!ShakaDemoAssetInfo>} assetInfos
   * @private
   */
  saveAssetInfos_(assetInfos) {
    const saveId = shakaDemo.Custom.saveId_;
    const assets = Array.from(assetInfos);
    window.localStorage.setItem(saveId, JSON.stringify(assets));
  }

  /**
   * @param {string} name
   *   For RAISED and PLAIN buttons, the text to display.  For FAB buttons, the
   *   SVG path data of the icon to display (see shakaDemo.Icons).
   * @param {shakaDemo.Custom.ButtonStyle_} buttonStyle
   *   What style should this button be in?
   * @param {function()} callback
   * @return {!Element}
   * @private
   */
  makeButton_(name, buttonStyle, callback) {
    const button = document.createElement('button');
    switch (buttonStyle) {
      case shakaDemo.Custom.ButtonStyle_.FAB:
        button.classList.add('mdl-button--fab');
        button.classList.add('mdl-button--colored');
        button.appendChild(shakaDemo.Icons.makeSvgIcon(name));
        break;
      case shakaDemo.Custom.ButtonStyle_.RAISED:
        button.textContent = name;
        button.classList.add('mdl-button--raised');
        break;
      case shakaDemo.Custom.ButtonStyle_.PLAIN:
        button.textContent = name;
        break;
    }
    button.addEventListener('click', callback);
    button.classList.add('mdl-button');
    button.classList.add('mdl-js-button');
    button.classList.add('mdl-js-ripple-effect');
    return button;
  }

  /**
   * @param {!ShakaDemoAssetInfo} asset
   * @return {!shakaDemo.AssetCard}
   * @private
   */
  createAssetCardFor_(asset) {
    const savedList = this.savedList_;
    const isFeatured = false;
    return new shakaDemo.AssetCard(savedList, asset, isFeatured, (c) => {
      if (asset.isPlaylist) {
        // Playlist assets only support Play, Edit, and Delete.
        // "Add to queue" and "Start Preload" are shown but disabled;
        // the Store button is omitted entirely.
        c.addBaseButtonsPlaylist();
      } else {
        c.addBaseButtons();
      }
      c.addButton('Edit', async () => {
        if (asset.unstoreCallback) {
          await asset.unstoreCallback();
          this.saveAssetInfos_(this.assets_);
          this.remakeSavedList_();
        }
        this.showAssetDialog_(asset);
      });
      c.addButton('Delete', async () => {
        this.assets_.delete(asset);
        if (asset.unstoreCallback) {
          await asset.unstoreCallback();
        }
        this.saveAssetInfos_(this.assets_);
        this.remakeSavedList_();
      }, 'Delete this custom asset?');
      if (!asset.isPlaylist) {
        // The Store button is only relevant for regular stream assets.
        c.addStoreButton();
      }
    });
  }

  /**
   * Updates which asset card is selected.
   * @private
   */
  updateSelected_() {
    for (const card of this.assetCards_) {
      card.selectByAsset(shakaDemoMain.selectedAsset);
    }
  }

  /** @private */
  remakeSavedList_() {
    shaka.util.Dom.removeAllChildren(this.savedList_);

    if (this.assets_.size == 0) {
      // Add in a message telling you what to do.
      const makeMessage = (textClass, text) => {
        const textElement = document.createElement('h2');
        textElement.classList.add('mdl-typography--' + textClass);
        textElement.textContent = text;
        this.savedList_.appendChild(textElement);
      };
      makeMessage('title', 'Try Shaka Player with your own content!');
      makeMessage('body-2', 'Press the button below to add a custom asset.');
      makeMessage('body-1',
          'Custom assets will remain even after reloading the page.');
    } else {
      // Make asset cards for the assets.
      this.assetCards_ = Array.from(this.assets_).map((asset) => {
        return this.createAssetCardFor_(asset);
      });
      this.updateSelected_();
    }
  }
};


/**
 * The content types offered in the custom asset dialog.
 * @enum {string}
 * @private
 */
shakaDemo.Custom.ContentType_ = {
  AUTO: 'auto',
  HLS: 'hls',
  DASH: 'dash',
  MSF: 'msf',
  MKV: 'mkv',
  M3U: 'm3u',
  OTHER: 'other',
};


/**
 * The MIME type each content type is translated to.  M3U playlists use the
 * playlist flag instead, and "Other" uses the user-provided MIME type.
 * @private {!Object<string, string>}
 */
shakaDemo.Custom.CONTENT_TYPE_MIME_TYPES_ = {
  [shakaDemo.Custom.ContentType_.HLS]: 'application/x-mpegurl',
  [shakaDemo.Custom.ContentType_.DASH]: 'application/dash+xml',
  [shakaDemo.Custom.ContentType_.MSF]: 'application/msf',
  [shakaDemo.Custom.ContentType_.MKV]: 'video/x-matroska',
};


/**
 * @enum {number}
 * @private
 */
shakaDemo.Custom.ButtonStyle_ = {
  RAISED: 0,
  FAB: 1,
  PLAIN: 2,
};


/**
 * The name of the field in window.localStorage that is used to store a user's
 * custom assets.
 * @const {string}
 * @private
 */
shakaDemo.Custom.saveId_ = 'shakaPlayerDemoSavedAssets';


document.addEventListener('shaka-main-loaded', shakaDemo.Custom.init);
document.addEventListener('shaka-main-cleanup', () => {
  shakaDemoCustom = null;
});
