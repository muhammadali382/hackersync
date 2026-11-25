import type {
  BeforeRequestListener,
  BeforeSendHeadersListener,
  StreamFilterDataEvent,
  StreamFilterPort,
  WebRequestPort,
} from '../shared/ports.ts';

function wrapStreamFilter(rawFilter: browser.webRequest.StreamFilter): StreamFilterPort {
  let ondataHandler: ((event: StreamFilterDataEvent) => void) | null = null;
  let onstopHandler: (() => void) | null = null;
  let onerrorHandler: ((event?: unknown) => void) | null = null;

  return {
    get ondata() {
      return ondataHandler;
    },
    set ondata(handler: ((event: StreamFilterDataEvent) => void) | null) {
      ondataHandler = handler;
      rawFilter.ondata = handler ? (ev) => handler({ data: ev.data }) : null;
    },
    get onstop() {
      return onstopHandler;
    },
    set onstop(handler: (() => void) | null) {
      onstopHandler = handler;
      rawFilter.onstop = handler ? () => handler() : null;
    },
    get onerror() {
      return onerrorHandler;
    },
    set onerror(handler: ((event?: unknown) => void) | null) {
      onerrorHandler = handler;
      rawFilter.onerror = handler ? (ev) => handler(ev) : null;
    },
    write(data: ArrayBuffer | Uint8Array): void {
      rawFilter.write(data);
    },
    close(): void {
      rawFilter.close();
    },
    disconnect(): void {
      rawFilter.disconnect();
    },
  };
}

export class WebExtWebRequest implements WebRequestPort {
  onBeforeRequest(urls: string[], listener: BeforeRequestListener, blocking = true): () => void {
    const wrappedListener = (details: browser.webRequest._OnBeforeRequestDetails) => {
      listener({
        requestId: details.requestId,
        url: details.url,
        method: details.method,
        timeStamp: details.timeStamp,
      });
      return {};
    };

    const extraSpec: browser.webRequest.OnBeforeRequestOptions[] = blocking ? ['blocking'] : [];
    browser.webRequest.onBeforeRequest.addListener(wrappedListener, { urls }, extraSpec);
    return () => {
      browser.webRequest.onBeforeRequest.removeListener(wrappedListener);
    };
  }

  onBeforeSendHeaders(
    urls: string[],
    listener: BeforeSendHeadersListener,
    extraInfoSpec: string[] = ['requestHeaders']
  ): () => void {
    const wrappedListener = (details: browser.webRequest._OnBeforeSendHeadersDetails) => {
      listener({
        requestId: details.requestId,
        url: details.url,
        method: details.method,
        timeStamp: details.timeStamp,
        requestHeaders: details.requestHeaders?.map((h) => ({
          name: h.name,
          value: h.value,
        })),
      });
      return {};
    };

    const validSpecs = extraInfoSpec.filter(
      (s): s is browser.webRequest.OnBeforeSendHeadersOptions =>
        s === 'requestHeaders' || s === 'blocking'
    );
    browser.webRequest.onBeforeSendHeaders.addListener(
      wrappedListener,
      { urls },
      validSpecs.length > 0 ? validSpecs : ['requestHeaders']
    );
    return () => {
      browser.webRequest.onBeforeSendHeaders.removeListener(wrappedListener);
    };
  }

  filterResponseData(requestId: string): StreamFilterPort | null {
    if (typeof browser.webRequest.filterResponseData !== 'function') {
      return null;
    }
    const rawFilter = browser.webRequest.filterResponseData(requestId);
    if (!rawFilter) {
      return null;
    }
    return wrapStreamFilter(rawFilter);
  }
}

export const webRequestPort: WebRequestPort = new WebExtWebRequest();
