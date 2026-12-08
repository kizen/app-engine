import type { RefObject } from 'react';
import type {
  CompleteSetupOptions,
  InternalSessionData,
  SetInternalSessionDataFn,
  ShowToastOptions,
  StateChangePayload,
  WorkerContextArgs,
} from './types/contexts.js';
import type {
  AuthorizeEvent,
  CommonExecutionPlugin,
  ConsoleLogEvent,
  CommonPluginDefinition,
  CommunicateEvent,
  CopyToClipboardEvent,
  CreateFileIdFn,
  DoneEvent,
  DynamicPromptRequestEvent,
  ErrorEvent,
  GetPendingCacheCountFn,
  HideEvent,
  IframeOutputEvent,
  InstallThirdPartyScriptRequestEvent,
  InvalidateCacheFn,
  KizenFile,
  LaunchCodingAssistantRequestEvent,
  MessageEventData,
  OnClearToastsFn,
  OnConsoleLogFn,
  OnLaunchCodingAssistantFn,
  OnNetworkRequestFn,
  OnShowToastFn,
  OpenCreateRecordModalRequestEvent,
  OpenCreateRelatedRecordModalRequestEvent,
  OpenLogActivityModalRequestEvent,
  OpenScheduleActivityModalRequestEvent,
  OpenWindowEvent,
  PostFormDataRequestEvent,
  PromptRequestEvent,
  QueryRequestEvent,
  RecipientConfig,
  RefreshEntityEvent,
  RefreshTimelineEvent,
  RequestableQueryMethods,
  SetStateEvent,
  ShowEvent,
  ShowToastEvent,
  UIOutputEvent,
  UpdateSessionDataEvent,
  PerformKizenFileUploadFn,
  UploadFilePayload,
  UploadFileRequestEvent,
  ShowViewInModalRequestEvent,
  CloseModalRequestEvent,
  OnRunEventScriptFn,
  OnCompleteSetupFn,
  CompleteSetupRequestEvent,
  RunEventScriptEvent,
} from './types/run.js';
import type {
  ModalConfig,
  OnCloseModalFn,
  OnShowCreateRecordModalFn,
  OnShowCreateRelatedRecordModalFn,
  OnShowLogActivityModalFn,
  OnShowScheduleActivityModalFn,
  OnShowModalFn,
  ShowViewInModalOptions,
} from './types/modals.js';
import type { OnNetworkErrorFn } from './types/request.js';
import { ACTIONS, COMMUNICATIONS, IFRAME_PREFIX, RESPONSES } from './communication/constants.js';
import type { UnknownJSON } from './types/common.js';
import {
  getScriptIntegrationType,
  thirdPartyGlobalNames,
  thirdPartyReadyPredicates,
  thirdPartySetupScripts,
  type ALLOWED_INTEGRATIONS,
} from './communication/ThirdPartyScript.js';
import { generateUUIDV4, getPartialLocation } from './util/run.js';
import { deserializeConsoleArg } from './util/console.js';
import { parseCodingAssistantRequest } from './util/codingAssistant.js';
import { KizenRequestError } from './util/errors.js';
import type { WorkerSetup } from './types/workers.js';
import { getPluginSafeHTML } from './util/values.js';
import {
  filterAllowList,
  filterSandboxList,
  getParentFrameAllowParam,
  type BuildIframeURLWithProxyOptions,
} from './util/frames.js';
import { storeNavigationContext, transformNavigationUrl } from './communication/storage.js';

const isRelative = (url: string): boolean => {
  return url.startsWith('/');
};

const isSameOrigin = (url: string): boolean => {
  try {
    return new URL(url, window.location.origin).origin === window.location.origin;
  } catch {
    return false;
  }
};

const refreshTimeout = 30000; // 30 seconds
const refreshInterval = 100;

export class WorkerManager {
  private worker: Worker;
  private scriptUIRef?: RefObject<HTMLDivElement | null> | undefined;
  private onStateChange?: ((state: StateChangePayload) => void) | undefined;
  private done: (preserve: boolean, result?: unknown) => void;
  private onError?: WorkerContextArgs['onError'];
  private waitForFrame = false;
  private plugin?: CommonPluginDefinition | undefined;
  private executionPlugin?: CommonExecutionPlugin | undefined;
  private frameId?: string;
  private onShowToast?: OnShowToastFn | undefined;
  private onClearToasts?: OnClearToastsFn | undefined;
  private onLaunchCodingAssistant?: OnLaunchCodingAssistantFn | undefined;
  private sessionData: InternalSessionData = {};
  private setSessionData: (state: InternalSessionData) => void;
  private pluginComponentId: string;
  private onShowModal?: OnShowModalFn | undefined;
  private onCloseModal?: OnCloseModalFn | undefined;
  private onShowCreateRecordModal?: OnShowCreateRecordModalFn | undefined;
  private onShowCreateRelatedRecordModal?: OnShowCreateRelatedRecordModalFn | undefined;
  private onShowLogActivityModal?: OnShowLogActivityModalFn | undefined;
  private onShowScheduleActivityModal?: OnShowScheduleActivityModalFn | undefined;
  private onReleaseBlockingScript?: WorkerContextArgs['onReleaseBlockingScript'];
  private pluginApiName: string;
  private onNetworkError?: OnNetworkErrorFn | undefined;
  private onNetworkRequest?: OnNetworkRequestFn | undefined;
  private invalidateCache?: InvalidateCacheFn | undefined; // todo
  private getPendingCacheCount?: GetPendingCacheCountFn | undefined; // todo
  private createFileId?: CreateFileIdFn | undefined;
  private performFileUpload?: PerformKizenFileUploadFn | undefined;
  private pushHistory?: ((path: string) => void) | undefined;
  private appPath: string;
  private onConsoleLog?: OnConsoleLogFn | undefined;
  private onRunEventScript?: OnRunEventScriptFn | undefined;
  private onCompleteSetup?: OnCompleteSetupFn | undefined;
  private isDebug: boolean;

  constructor(args: {
    worker: Worker;
    done: (preserve: boolean, result?: unknown) => void;
    scriptUIRef?: RefObject<HTMLDivElement | null> | undefined;
    onStateChange?: ((state: StateChangePayload) => void) | undefined;
    onError?: WorkerContextArgs['onError'] | undefined;
    onReleaseBlockingScript?: WorkerContextArgs['onReleaseBlockingScript'] | undefined;
    plugin?: CommonPluginDefinition | undefined;
    executionPlugin?: CommonExecutionPlugin | undefined;
    onShowToast?: OnShowToastFn | undefined;
    onClearToasts?: OnClearToastsFn | undefined;
    onLaunchCodingAssistant?: OnLaunchCodingAssistantFn | undefined;
    sessionData: InternalSessionData;
    setSessionData?: SetInternalSessionDataFn | undefined;
    pluginComponentId: string;
    onShowModal?: OnShowModalFn | undefined;
    onCloseModal?: OnCloseModalFn | undefined;
    onShowCreateRecordModal: OnShowCreateRecordModalFn | undefined;
    onShowCreateRelatedRecordModal: OnShowCreateRelatedRecordModalFn | undefined;
    onShowLogActivityModal?: OnShowLogActivityModalFn | undefined;
    onShowScheduleActivityModal?: OnShowScheduleActivityModalFn | undefined;
    onNetworkError?: OnNetworkErrorFn | undefined;
    onNetworkRequest?: OnNetworkRequestFn | undefined;
    invalidateCache?: InvalidateCacheFn | undefined;
    getPendingCacheCount?: GetPendingCacheCountFn | undefined;
    createFileId?: CreateFileIdFn | undefined;
    performFileUpload?: PerformKizenFileUploadFn | undefined;
    pushHistory?: ((path: string) => void) | undefined;
    appPath: string;
    onConsoleLog?: OnConsoleLogFn | undefined;
    onRunEventScript?: OnRunEventScriptFn | undefined;
    onCompleteSetup?: OnCompleteSetupFn | undefined;
    isDebug?: boolean;
  }) {
    this.scriptUIRef = args.scriptUIRef;
    this.onStateChange = args.onStateChange;
    this.done = args.done;
    this.onError = args.onError;
    this.onReleaseBlockingScript = args.onReleaseBlockingScript;
    this.worker = args.worker;
    this.worker.onmessage = this.handleMessage;
    this.plugin = args.plugin;
    this.executionPlugin = args.executionPlugin;
    this.onShowToast = args.onShowToast;
    this.onClearToasts = args.onClearToasts;
    this.onLaunchCodingAssistant = args.onLaunchCodingAssistant;
    this.pluginComponentId = args.pluginComponentId;
    this.onShowModal = args.onShowModal;
    this.onCloseModal = args.onCloseModal;
    this.onShowCreateRecordModal = args.onShowCreateRecordModal;
    this.onShowCreateRelatedRecordModal = args.onShowCreateRelatedRecordModal;
    this.onShowLogActivityModal = args.onShowLogActivityModal;
    this.onShowScheduleActivityModal = args.onShowScheduleActivityModal;
    this.onNetworkError = args.onNetworkError;
    this.onNetworkRequest = args.onNetworkRequest;
    this.invalidateCache = args.invalidateCache;
    this.getPendingCacheCount = args.getPendingCacheCount;
    this.createFileId = args.createFileId;
    this.performFileUpload = args.performFileUpload;
    this.pushHistory = args.pushHistory;
    this.appPath = args.appPath;
    this.onConsoleLog = args.onConsoleLog;
    this.onRunEventScript = args.onRunEventScript;
    this.onCompleteSetup = args.onCompleteSetup;
    this.isDebug = args.isDebug ?? false;

    if (this.plugin) {
      this.frameId = `${IFRAME_PREFIX}-${this.plugin.plugin_api_name}-${this.plugin.api_name}`;
    }

    this.pluginApiName =
      this.executionPlugin?.plugin_api_name ?? this.plugin?.plugin_api_name ?? '';

    if (this.pluginApiName) {
      this.sessionData = args.sessionData[this.pluginApiName] as InternalSessionData;
      this.setSessionData = (state: InternalSessionData) => {
        args.setSessionData?.(this.pluginApiName, state);
      };
    } else {
      this.setSessionData = () => {
        this.onError?.({
          message: 'Script must be associated with a plugin to use session data',
        });
      };
    }
  }

  private handleMessage = async (rawEvent: MessageEvent): Promise<void> => {
    const event = JSON.parse(rawEvent.data as string) as MessageEventData;

    const { action } = event;

    switch (action) {
      case ACTIONS.QUERY_REQUEST: {
        const consideredEvent = event as QueryRequestEvent;
        await this.handleQueryRequest(
          consideredEvent.id,
          consideredEvent.method,
          consideredEvent.url,
          consideredEvent.payload,
          consideredEvent.options,
        );

        return;
      }
      case ACTIONS.UI_OUTPUT: {
        const consideredEvent = event as UIOutputEvent;

        this.handleUIOutput(consideredEvent.markup, consideredEvent.options);

        return;
      }
      case ACTIONS.COMPLETE_SETUP_REQUEST: {
        const consideredEvent = event as CompleteSetupRequestEvent;

        await this.handleCompleteSetupRequest(
          consideredEvent.id,
          consideredEvent.payload,
          consideredEvent.options,
        );

        return;
      }
      case ACTIONS.IFRAME_OUTPUT: {
        const consideredEvent = event as IframeOutputEvent;

        this.handleIframeOutput(
          consideredEvent.url,
          consideredEvent.allow,
          consideredEvent.sandbox,
          consideredEvent.preserve,
          consideredEvent.name,
          consideredEvent.isUsingProxy,
        );

        return;
      }
      case ACTIONS.POSTFORMDATA_REQUEST: {
        const consideredEvent = event as PostFormDataRequestEvent;

        this.handleFormPostRequest(
          consideredEvent.id,
          consideredEvent.url,
          consideredEvent.payload,
          consideredEvent.createNewTab,
        );

        return;
      }
      case ACTIONS.UPLOADFILE_REQUEST: {
        const consideredEvent = event as UploadFileRequestEvent;

        await this.handleUploadFileRequest(consideredEvent.id, consideredEvent.payload);

        return;
      }
      case ACTIONS.SETSTATE: {
        const consideredEvent = event as SetStateEvent;

        this.onStateChange?.(consideredEvent.state);

        return;
      }
      case ACTIONS.DONE: {
        const consideredEvent = event as DoneEvent;

        this.handleDone(consideredEvent.preserve, consideredEvent.result);

        return;
      }
      case RESPONSES.ERROR: {
        const consideredEvent = event as ErrorEvent;

        this.onError?.({ message: consideredEvent.error });

        return;
      }
      case ACTIONS.OPEN_WINDOW: {
        const consideredEvent = event as OpenWindowEvent;

        this.handleOpenWindow(
          consideredEvent.url,
          consideredEvent.target,
          consideredEvent.features,
          consideredEvent.context,
        );

        return;
      }
      case ACTIONS.COMMUNICATE: {
        const consideredEvent = event as CommunicateEvent;

        this.handleCommunication(
          consideredEvent.type,
          consideredEvent.recipient,
          consideredEvent.args,
          consideredEvent.params,
        );

        return;
      }
      case ACTIONS.HIDE: {
        const consideredEvent = event as HideEvent;
        const { config } = consideredEvent;

        let triggerHidden = false;

        if (config.hideTrigger) {
          triggerHidden = true;
        }

        this.onStateChange?.({ hidden: true, triggerHidden });

        return;
      }
      case ACTIONS.SHOW: {
        const consideredEvent = event as ShowEvent;
        const { config } = consideredEvent;

        let triggerHidden = false;

        if (config.showTrigger === false) {
          triggerHidden = true;
        }

        this.onStateChange?.({ hidden: false, triggerHidden });

        return;
      }
      case ACTIONS.EXPAND: {
        this.onStateChange?.({ minimized: false });

        return;
      }
      case ACTIONS.COLLAPSE: {
        this.onStateChange?.({ minimized: true });

        return;
      }
      case ACTIONS.HIDE_HEADER: {
        this.onStateChange?.({ hideHeader: true });

        return;
      }
      case ACTIONS.SHOW_HEADER: {
        this.onStateChange?.({ hideHeader: false });

        return;
      }
      case ACTIONS.COPY_TO_CLIPBOARD: {
        const consideredEvent = event as CopyToClipboardEvent;

        await this.copyToClipboard(consideredEvent.text);

        return;
      }
      case ACTIONS.OPEN_CREATE_RECORD_MODAL_REQUEST: {
        const consideredEvent = event as OpenCreateRecordModalRequestEvent;

        this.handleCreateRecordRequest(consideredEvent.id, consideredEvent.entityId);

        return;
      }
      case ACTIONS.OPEN_CREATE_RELATED_RECORD_MODAL_REQUEST: {
        const consideredEvent = event as OpenCreateRelatedRecordModalRequestEvent;

        this.handleCreateRelatedRecordRequest(
          consideredEvent.id,
          consideredEvent.objectId,
          consideredEvent.relatedEntityId,
        );

        return;
      }
      case ACTIONS.OPEN_LOG_ACTIVITY_MODAL_REQUEST: {
        const consideredEvent = event as OpenLogActivityModalRequestEvent;

        this.handleLogActivityRequest(
          consideredEvent.id,
          consideredEvent.activityId,
          consideredEvent.record,
        );

        return;
      }
      case ACTIONS.OPEN_SCHEDULE_ACTIVITY_MODAL_REQUEST: {
        const consideredEvent = event as OpenScheduleActivityModalRequestEvent;

        this.handleScheduleActivityRequest(
          consideredEvent.id,
          consideredEvent.activityId,
          consideredEvent.record,
        );

        return;
      }
      case ACTIONS.SHOW_TOAST: {
        const consideredEvent = event as ShowToastEvent;

        this.showToast(consideredEvent.message, consideredEvent.toastOptions);

        return;
      }
      case ACTIONS.CLEAR_TOASTS: {
        this.clearToasts();

        return;
      }
      case ACTIONS.LAUNCH_CODING_ASSISTANT_REQUEST: {
        const consideredEvent = event as LaunchCodingAssistantRequestEvent;

        await this.handleLaunchCodingAssistantRequest(
          consideredEvent.id,
          consideredEvent.profile,
          consideredEvent.initialPrompt,
        );

        return;
      }
      case ACTIONS.REFRESH_TIMELINE: {
        const consideredEvent = event as RefreshTimelineEvent;

        this.handleRefreshTimeline(consideredEvent.entityId);

        return;
      }
      case ACTIONS.REFRESH_ENTITY: {
        const consideredEvent = event as RefreshEntityEvent;

        await this.handleRefreshEntity(consideredEvent.entityId, consideredEvent.id);

        return;
      }
      case ACTIONS.UPDATE_SESSION_DATA: {
        const consideredEvent = event as UpdateSessionDataEvent;

        this.handleSetSessionData(consideredEvent.update);

        return;
      }
      case ACTIONS.INSTALL_THIRD_PARTY_SCRIPT_REQUEST: {
        const consideredEvent = event as InstallThirdPartyScriptRequestEvent;

        this.handleInstallThirdPartyScriptRequest(
          consideredEvent.id,
          consideredEvent.url,
          consideredEvent.args,
        );

        return;
      }
      case ACTIONS.PROMPT_REQUEST: {
        const consideredEvent = event as PromptRequestEvent;

        this.handlePromptRequest(consideredEvent.id, consideredEvent.config, false);

        return;
      }
      case ACTIONS.DYNAMIC_PROMPT_REQUEST: {
        const consideredEvent = event as DynamicPromptRequestEvent;

        this.handlePromptRequest(consideredEvent.id, consideredEvent.config, true);

        return;
      }
      case ACTIONS.SHOW_VIEW_IN_MODAL_REQUEST: {
        const consideredEvent = event as ShowViewInModalRequestEvent;

        this.handleShowViewInModalRequest(
          consideredEvent.id,
          consideredEvent.viewId,
          consideredEvent.args,
          consideredEvent.options,
        );

        return;
      }
      case ACTIONS.CLOSE_MODAL_REQUEST: {
        const consideredEvent = event as CloseModalRequestEvent;

        this.onCloseModal?.(consideredEvent.values, consideredEvent.canceled);

        return;
      }
      case ACTIONS.RELEASE_BLOCKING_SCRIPT: {
        this.handleReleaseBlockingScript();

        return;
      }
      case ACTIONS.AUTHORIZE: {
        const consideredEvent = event as AuthorizeEvent;

        this.handleAuthorize(consideredEvent.serviceName, consideredEvent.config);

        return;
      }
      case ACTIONS.CONSOLE_LOG: {
        const consideredEvent = event as ConsoleLogEvent;
        let deserializedArgs: unknown[] = [];
        try {
          deserializedArgs = consideredEvent.args.map(deserializeConsoleArg);
        } catch {
          deserializedArgs = ['[unparseable plugin log]'];
        }
        try {
          console[consideredEvent.level](...deserializedArgs);
        } catch {
          /* swallow */
        }
        try {
          this.onConsoleLog?.(consideredEvent.level, deserializedArgs);
        } catch {
          /* swallow */
        }

        return;
      }
      case ACTIONS.RUN_EVENT_SCRIPT: {
        const consideredEvent = event as RunEventScriptEvent;

        this.onRunEventScript?.(consideredEvent.scriptName, consideredEvent.args);

        if (!this.onRunEventScript && this.isDebug) {
          console.warn(`No handler for RUN_EVENT_SCRIPT: ${consideredEvent.scriptName}`);
        }

        return;
      }
      default:
        return;
    }
  };

  private handleCommunication = (
    type: string,
    recipient: RecipientConfig,
    args?: Record<string, unknown>,
    params?: unknown[],
  ): void => {
    if (type === COMMUNICATIONS.SEND_MESSAGE_TO_FRAME) {
      if (this.frameId) {
        const target = document.getElementById(this.frameId) as HTMLIFrameElement | undefined;

        if (target) {
          target.contentWindow?.postMessage(
            {
              ...(args?.payload ?? {}),
              __kizen: {
                recipient,
                frameId: this.frameId,
              },
            },
            args?.path ?? '*',
          );
        }
      }
    } else if (type === COMMUNICATIONS.CALL_THIRD_PARTY_SCRIPT) {
      this.handleCallThirdPartyScript(recipient.type, params);
    } else {
      const event = new CustomEvent(`integration:${type}`, {
        detail: {
          recipient: {
            ...recipient,
            plugin: this.pluginApiName,
          },
          args,
        },
      });
      window.dispatchEvent(event);
    }
  };

  private handleDone = (preserve: boolean, result?: unknown): void => {
    if (!this.waitForFrame) {
      this.done(preserve, result);
    }
  };

  private postMessage = (action: string, data: Record<string, unknown>): void => {
    this.worker.postMessage(
      JSON.stringify({
        action,
        ...data,
      }),
    );
  };

  private handleSetSessionData = (state: InternalSessionData): void => {
    this.setSessionData(state);
  };

  private handleQueryRequest = async (
    id: string,
    method: RequestableQueryMethods,
    url: string,
    payload?: UnknownJSON,
    options?: UnknownJSON,
  ): Promise<void> => {
    try {
      const data = await this.onNetworkRequest?.(method, url, payload, options);

      this.postMessage(RESPONSES.QUERY_RESPONSE, { data, id });
    } catch (ex) {
      this.onNetworkError?.(ex);

      const error =
        ex instanceof KizenRequestError
          ? {
              __kizenError: true as const,
              proxyStatus: ex.proxyStatus,
              upstreamStatus: ex.upstreamStatus,
              upstreamResponse: ex.upstreamResponse,
              message: ex.message,
            }
          : (() => {
              if (ex instanceof Error) {
                return { message: ex.message, name: ex.name };
              }

              try {
                const serialized = JSON.parse(JSON.stringify(ex)) as UnknownJSON | null;

                if (
                  typeof serialized === 'object' &&
                  serialized !== null &&
                  !Array.isArray(serialized)
                ) {
                  return serialized;
                }
              } catch {
                // if we can't serialize the error, just return its string representation
              }

              return { message: String(ex) };
            })();

      this.postMessage(RESPONSES.QUERY_RESPONSE, { error, id });
    }
  };

  private handleUIOutput = (markup: string, options?: BuildIframeURLWithProxyOptions): void => {
    if (this.scriptUIRef?.current) {
      const sanitizedMarkup = getPluginSafeHTML(markup, this.pluginApiName, options).html;

      this.scriptUIRef.current.innerHTML = sanitizedMarkup;
    }
  };

  private handleCompleteSetupRequest = async (
    id: string,
    payload: UnknownJSON,
    options?: CompleteSetupOptions,
  ): Promise<void> => {
    if (!this.onCompleteSetup) {
      this.postMessage(RESPONSES.COMPLETE_SETUP_RESPONSE, {
        id,
        success: false,
        error: 'Completing setup is not supported by this host',
      });

      return;
    }

    try {
      await this.onCompleteSetup(payload, options);

      this.postMessage(RESPONSES.COMPLETE_SETUP_RESPONSE, { id, success: true });
    } catch (err) {
      this.postMessage(RESPONSES.COMPLETE_SETUP_RESPONSE, {
        id,
        success: false,
        error: err instanceof Error ? err.message : 'Setup configuration could not be saved',
      });
    }
  };

  private onLoad = (payload: { iframe?: HTMLIFrameElement; preserve: boolean }): void => {
    if (payload.iframe) {
      this.waitForFrame = false;
      this.handleDone(payload.preserve);
    }
  };

  private handleIframeOutput = (
    url: string,
    allow: string[] = [],
    sandbox: string[] = [],
    preserve = false,
    name = '',
    isUsingProxy = true,
  ): void => {
    if (this.scriptUIRef?.current) {
      const defaultAllowString = getParentFrameAllowParam();
      const parsedSandboxList = filterSandboxList(sandbox);

      this.waitForFrame = true;

      const element = document.createElement('iframe');

      // When we skip the proxy, we should keep the allow attribute alone.
      // Otherwise, we should set it to the default allow string which
      // allows all permissions to be passed from the parent frame to the iframe
      if (isUsingProxy) {
        element.allow = defaultAllowString;
      } else {
        const filteredAllowList = filterAllowList(allow);
        element.allow = filteredAllowList.join('; ');
      }

      element.name = name;
      element.src = url;
      parsedSandboxList.forEach((s) => {
        element.sandbox.add(s);
      });
      element.style.border = 'none';
      element.style.width = '100%';
      element.style.height = '100%';
      element.onload = this.onLoad.bind(this, { iframe: element, preserve });

      if (this.frameId) {
        element.id = this.frameId;
      }

      this.scriptUIRef.current.replaceChildren(element);
    }
  };

  private handleCreateRecordRequest = (promiseId: string, objectId: string): void => {
    this.onShowCreateRecordModal?.(objectId, (result: UnknownJSON) => {
      this.postMessage(RESPONSES.CREATE_RECORD_RESPONSE, {
        id: promiseId,
        data: result,
      });
    });
  };

  private handleCreateRelatedRecordRequest = (
    promiseId: string,
    objectId: string,
    relatedEntityId: string,
  ): void => {
    if (!this.onShowCreateRelatedRecordModal) {
      this.postMessage(RESPONSES.CREATE_RELATED_RECORD_RESPONSE, {
        id: promiseId,
        error:
          'openCreateRelatedRecordModal needs a record. It is only available on record detail surfaces.',
      });

      return;
    }

    this.onShowCreateRelatedRecordModal(objectId, relatedEntityId, (result) => {
      this.postMessage(RESPONSES.CREATE_RELATED_RECORD_RESPONSE, {
        id: promiseId,
        data: result,
      });
    });
  };

  private handleLogActivityRequest = (
    promiseId: string,
    activityId: string,
    record: OpenLogActivityModalRequestEvent['record'],
  ): void => {
    if (!this.onShowLogActivityModal) {
      this.postMessage(RESPONSES.LOG_ACTIVITY_RESPONSE, {
        id: promiseId,
        error: 'openLogActivityModal is not supported on this surface',
      });

      return;
    }

    this.onShowLogActivityModal(activityId, record, (result) => {
      this.postMessage(RESPONSES.LOG_ACTIVITY_RESPONSE, {
        id: promiseId,
        data: result,
      });
    });
  };

  private handleScheduleActivityRequest = (
    promiseId: string,
    activityId: string | undefined,
    record: OpenScheduleActivityModalRequestEvent['record'],
  ): void => {
    if (!this.onShowScheduleActivityModal) {
      this.postMessage(RESPONSES.SCHEDULE_ACTIVITY_RESPONSE, {
        id: promiseId,
        error: 'openScheduleActivityModal is not supported on this surface',
      });

      return;
    }

    this.onShowScheduleActivityModal(activityId, record, (result) => {
      this.postMessage(RESPONSES.SCHEDULE_ACTIVITY_RESPONSE, {
        id: promiseId,
        data: result,
      });
    });
  };

  private showToast = (message: string, options?: ShowToastOptions): void => {
    this.onShowToast?.({
      message,
      variant: options?.variant ?? 'success',
      autohide: options?.autohide ?? true,
    });
  };

  private clearToasts = (): void => {
    this.onClearToasts?.();
  };

  // Always answers the worker with a boolean: a missing handler, invalid arguments,
  // or a handler that throws or rejects all resolve the plugin's call to `false`.
  // The arguments are re-validated and the prompt normalized here (a blank prompt is
  // omitted from the handler's args) because the worker runs plugin code and could
  // post this request directly.
  private handleLaunchCodingAssistantRequest = async (
    id: string,
    profile: unknown,
    initialPrompt: unknown,
  ): Promise<void> => {
    let opened = false;
    const args = parseCodingAssistantRequest(profile, initialPrompt);

    if (this.onLaunchCodingAssistant && args) {
      try {
        // The host handler is external code, so only a literal `true` counts as opened.
        const result: unknown = await this.onLaunchCodingAssistant(args);
        opened = result === true;
      } catch {
        opened = false;
      }
    }

    this.postMessage(RESPONSES.LAUNCH_CODING_ASSISTANT_RESPONSE, { id, data: opened });
  };

  private copyToClipboard = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      this.onError?.({
        message: (err as Error).message,
      });
    }
  };

  private handleRefreshTimeline = (entityId: string): void => {
    this.invalidateCache?.('timeline', entityId);
  };

  // When we refresh a set of react-query keys, we need to wait for the queries to settle and finish refetching
  private waitForIdleState = (search: string): Promise<boolean> => {
    return new Promise((resolve) => {
      let count = 0;
      const interval = setInterval(() => {
        const fetchCount = this.getPendingCacheCount?.(search) ?? 0;

        if (fetchCount === 0) {
          clearInterval(interval);
          resolve(true);
        } else {
          count += 1;
          if (count > Math.floor(refreshTimeout / refreshInterval)) {
            clearInterval(interval);
            resolve(false);
          }
        }
      }, refreshInterval);
    });
  };

  private handleRefreshEntity = async (entityId: string, promiseId: string): Promise<void> => {
    this.invalidateCache?.('entity', entityId);

    const result = await this.waitForIdleState(entityId);

    this.postMessage(RESPONSES.REFRESH_ENTITY_RESPONSE, {
      id: promiseId,
      data: {
        success: result,
      },
    });
  };

  private handleFormPostRequest = (
    id: string,
    url: string,
    payload: UnknownJSON,
    createNewTab?: boolean,
  ): void => {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = url;
    if (createNewTab) {
      form.target = '_blank';
    }

    for (const key in payload) {
      const field = document.createElement('input');
      field.type = 'hidden';
      field.name = key;
      field.value = payload[key] as string;
      form.appendChild(field);
    }

    document.body.appendChild(form);

    form.submit();

    if (createNewTab) {
      document.body.removeChild(form);
    }

    this.postMessage(RESPONSES.POSTFORMDATA_RESPONSE, { success: true, id });
  };

  private handleUploadFileRequest = async (
    id: string,
    payload: UploadFilePayload,
  ): Promise<void> => {
    if (!this.performFileUpload) {
      this.postMessage(RESPONSES.UPLOADFILE_RESPONSE, { error: 'File upload not supported', id });

      return;
    }

    const { file: encodedFile, isPublic = false, fileName } = payload;

    const decodedFile = await fetch(encodedFile);
    const fileBlob = await decodedFile.blob();

    const file = new File([fileBlob], fileName ?? `upload-${new Date().toISOString()}`, {
      type: fileBlob.type,
    }) as KizenFile;

    file.$id = this.createFileId?.() ?? generateUUIDV4();

    const result = await this.performFileUpload({
      file,
      id: file.$id,
      publicFile: isPublic,
      source: 'field_value',
      handleProgress: (p) => {
        this.postMessage(RESPONSES.UPLOADFILE_PROGRESS, {
          fileId: p.id,
          progress: p.progress,
        });
      },
      businessId: undefined,
    });

    this.postMessage(RESPONSES.UPLOADFILE_RESPONSE, { data: result, id });
  };

  private waitForReadyState = (
    predicate?: () => boolean,
    cb?: (matched: boolean) => void,
    iterations = 0,
  ): void => {
    if (!predicate) {
      cb?.(true);
    }

    if (predicate?.()) {
      cb?.(true);
    } else if (iterations < 20) {
      setTimeout(() => {
        this.waitForReadyState(predicate, cb, iterations + 1);
      }, iterations * 50);
    } else {
      cb?.(false);
    }
  };

  private handleCallThirdPartyScript = (
    scriptType?: (typeof ALLOWED_INTEGRATIONS)[keyof typeof ALLOWED_INTEGRATIONS],
    args: unknown[] = [],
  ): void => {
    if (scriptType && thirdPartyGlobalNames[scriptType]) {
      const globalName = thirdPartyGlobalNames[scriptType];
      const fn = (window as unknown as Record<string, unknown>)[globalName] as
        | ((...args: unknown[]) => void)
        | undefined;

      fn?.(...args);
    }
  };

  private handleReleaseBlockingScript = (): void => {
    return this.onReleaseBlockingScript?.(this.executionPlugin);
  };

  private handlePromptRequest = (id: string, config: ModalConfig, dynamic = false): void => {
    if (this.onShowModal) {
      this.onShowModal(
        {
          ...config,
          pluginApiName: this.pluginApiName,
          dynamic,
        },
        (result = {}) => {
          this.postMessage(RESPONSES.PROMPT_RESPONSE, {
            id,
            data: result,
          });
        },
      );
    } else {
      this.postMessage(RESPONSES.PROMPT_RESPONSE, {
        id,
        data: { canceled: true },
      });
    }
  };

  private handleShowViewInModalRequest = (
    id: string,
    viewId: string,
    args?: UnknownJSON,
    options?: ShowViewInModalOptions,
  ): void => {
    if (this.onShowModal) {
      this.onShowModal(
        {
          viewId,
          ...(args !== undefined && { args }),
          pluginApiName: this.pluginApiName,
          ...(options?.size !== undefined && { size: options.size }),
          ...(options?.frameless
            ? { frameless: true }
            : {
                ...(options?.title !== undefined && { title: options.title }),
                ...(options?.confirmButton !== undefined && {
                  confirmButton: options.confirmButton,
                }),
                ...(options?.cancelButton !== undefined && { cancelButton: options.cancelButton }),
              }),
        },
        (result = {}) => {
          this.postMessage(RESPONSES.PROMPT_RESPONSE, {
            id,
            data: result,
          });
        },
      );
    } else {
      this.postMessage(RESPONSES.PROMPT_RESPONSE, {
        id,
        data: { canceled: true },
      });
    }
  };

  private handleInstallThirdPartyScriptRequest = (
    id: string,
    url: string,
    args: UnknownJSON = {},
  ): void => {
    const type = getScriptIntegrationType(url);

    if (!type) {
      this.postMessage(RESPONSES.INSTALL_THIRD_PARTY_SCRIPT_RESPONSE, {
        data: { success: false, url },
        id,
      });
      return;
    }

    const setupFn = thirdPartySetupScripts[type];

    setupFn(args);

    const script = document.createElement('script');
    script.onload = () => {
      this.waitForReadyState(thirdPartyReadyPredicates[type], (matched: boolean) => {
        this.postMessage(RESPONSES.INSTALL_THIRD_PARTY_SCRIPT_RESPONSE, {
          data: { success: true, url, matched },
          id,
        });
      });
    };
    script.onerror = () => {
      this.postMessage(RESPONSES.INSTALL_THIRD_PARTY_SCRIPT_RESPONSE, {
        data: { success: false, url },
        id,
      });
    };

    script.src = url;
    script.setAttribute('data-script-url', url);

    const exists = document.querySelectorAll('[data-script-url="' + url + '"]').length > 0;

    if (!exists) {
      document.documentElement.firstChild?.appendChild(script);
    } else {
      this.waitForReadyState(thirdPartyReadyPredicates[type], (matched: boolean) => {
        this.postMessage(RESPONSES.INSTALL_THIRD_PARTY_SCRIPT_RESPONSE, {
          data: { success: true, url, reused: true, matched },
          id,
        });
      });
    }
  };

  private applyNavigationContext = (url: string, context: Record<string, unknown>): string => {
    let storageKey: string;

    try {
      storageKey = storeNavigationContext(context);
    } catch {
      this.onError?.({
        message: 'Failed to store context in sessionStorage.',
      });

      return url;
    }

    try {
      return transformNavigationUrl(url, storageKey);
    } catch {
      try {
        // The navigation will never consume the entry, so don't orphan it.
        sessionStorage.removeItem(storageKey);
      } catch {
        // Best-effort cleanup. It's not critical if this fails since session storage isn't long-lived
      }

      this.onError?.({
        message: 'Failed to append the context key to the navigation URL.',
      });

      return url;
    }
  };

  private handleOpenWindow = (
    url: string,
    target: string,
    features: string,
    context?: Record<string, unknown>,
  ): void => {
    const { pushHistory } = this;

    // In-app same-tab navigation (relative, non-_blank). Context is in this tab's
    // sessionStorage, which survives the navigation. Prefer the passed router when it's available,
    // otherwise fall back to a same-tab window.open.
    if (isRelative(url) && target !== '_blank') {
      const finalUrl = context ? this.applyNavigationContext(url, context) : url;

      if (pushHistory) {
        pushHistory(finalUrl);
      } else {
        window.open(finalUrl, target, features);
      }

      return;
    }

    // In-app new-tab navigation with context (relative, _blank, same-origin). Opening without
    // noopener/noreferrer lets the browser copy this tab's sessionStorage into the new tab at
    // creation time.
    if (isRelative(url) && target === '_blank' && context && isSameOrigin(url)) {
      let storageKey: string;

      try {
        storageKey = storeNavigationContext(context);
      } catch {
        // Storage failed, so no context was transmitted: fall back to a secure open.
        this.onError?.({
          message: 'Failed to store context in sessionStorage.',
        });

        window.open(url, target, features);

        return;
      }

      window.open(transformNavigationUrl(url, storageKey), '_blank');

      // The new tab already holds its own copy, so drop this tab's copy
      sessionStorage.removeItem(storageKey);

      return;
    }

    // External / cross-origin navigations, or _blank without context
    window.open(url, target, features);
  };

  private handleAuthorize = (
    serviceName: string,
    config: { successRedirectPath?: string; errorRedirectPath?: string } = {},
  ): void => {
    const params = new URLSearchParams();
    if (config.successRedirectPath) {
      params.append('success_redirect_path', config.successRedirectPath);
    }
    if (config.errorRedirectPath) {
      params.append('error_redirect_path', config.errorRedirectPath);
    }

    if (!this.appPath) {
      this.onError?.({
        message: 'App path is not defined.',
      });
      return;
    }

    if (!this.pluginApiName) {
      this.onError?.({
        message: 'Plugin API name is not defined.',
      });
      return;
    }

    const paramString = params.toString();

    this.handleOpenWindow(
      `${this.appPath}/external-integrations/business-plugin-apps/${this.pluginApiName}/services/${encodeURIComponent(
        serviceName,
      )}/authorize${paramString ? `?${paramString}` : ''}`,
      '_blank',
      '',
    );
  };

  public run = (scriptBody: string, setup: WorkerSetup, args?: string): void => {
    const location = getPartialLocation();

    this.postMessage(ACTIONS.RUN, {
      script: scriptBody,
      setup,
      args,
      sessionData: this.sessionData,
      pluginComponentId: this.pluginComponentId,
      pluginApiName: this.pluginApiName,
      location,
    });
  };
}
